// Proximity voice. There is no all-talk.
// Teammates hear a band-limited radio anywhere on the map. Enemies hear the
// raw microphone only while they are close, from the speaker's position.
// A nearby teammate gets the radio, not a second copy in the world.
// Free-for-all has no teammates, so it is positional only.
// The microphone is requested only after the player holds +voicerecord.
import { voiceSignal, voiceRoute } from './voice-protocol.mjs';
import { ensureMuteStyle, personalMutes } from './personal-mute.mjs';

const HEAD = 60;

function finite3(value) {
  return Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(Number.isFinite) ? value.slice(0, 3) : null;
}
function headOf(value) {
  const pos = finite3(value);
  return pos ? [pos[0], pos[1], pos[2] + HEAD] : null;
}
function distance(a, b) {
  if (!a || !b) return null;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
// Game space is Z-up. Web Audio is Y-up and looks down -Z.
function gameToAudio(v) {
  return [v[0], v[2], -v[1]];
}
function gramUp(forward) {
  const world = [0, 0, 1];
  const dot = forward[0] * world[0] + forward[1] * world[1] + forward[2] * world[2];
  const up = [world[0] - forward[0] * dot, world[1] - forward[1] * dot, world[2] - forward[2] * dot];
  const length = Math.hypot(up[0], up[1], up[2]);
  return length < 0.2 ? [0, 1, 0] : [up[0] / length, up[1] / length, up[2] / length];
}
function distortionCurve() {
  const curve = new Float32Array(256);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 4) / Math.tanh(4);
  }
  return curve;
}
function noiseBuffer(context, seconds, decay) {
  const length = Math.max(1, Math.floor(context.sampleRate * seconds));
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    const env = decay ? Math.exp(-i / (context.sampleRate * decay)) : 1;
    data[i] = (Math.random() * 2 - 1) * env;
  }
  return buffer;
}
function setParam(param, value) {
  if (!param) return;
  if (typeof param.setTargetAtTime === 'function' && param.context) param.setTargetAtTime(value, param.context.currentTime || 0, 0.04);
  else param.value = value;
}
function place(node, pos) {
  const [x, y, z] = gameToAudio(pos);
  if (node.positionX) { node.positionX.value = x; node.positionY.value = y; node.positionZ.value = z; }
  else node.setPosition?.(x, y, z);
}
function aimListener(context, pos, forward) {
  const listener = context.listener;
  const p = gameToAudio(pos), f = gameToAudio(forward), u = gameToAudio(gramUp(forward));
  if (listener.positionX) {
    listener.positionX.value = p[0]; listener.positionY.value = p[1]; listener.positionZ.value = p[2];
    listener.forwardX.value = f[0]; listener.forwardY.value = f[1]; listener.forwardZ.value = f[2];
    listener.upX.value = u[0]; listener.upY.value = u[1]; listener.upZ.value = u[2];
  } else {
    listener.setPosition?.(p[0], p[1], p[2]);
    listener.setOrientation?.(f[0], f[1], f[2], u[0], u[1], u[2]);
  }
}

const COOP = new Set(['zombies', 'survival', 'survival_coop', 'coop']);
function playlistOf(snapshot, net) {
  const id = snapshot?.playlist || net?.playlist || 'tdm';
  if (snapshot?.ffa && !COOP.has(id)) return 'ffa';
  return id;
}
function human(player) {
  return player && player.id != null && !player.you && !player.bot && !/^bot/i.test(String(player.id));
}

export function createProximityVoice({ parent, onStatus = () => {} } = {}) {
  const doc = parent?.ownerDocument;
  const status = doc?.createElement?.('p');
  if (status && parent) {
    ensureMuteStyle(doc);
    status.className = 'voice-live';
    status.hidden = true;
    status.setAttribute('role', 'status');
    parent.append(status);
  }
  const peers = new Map(), incoming = new Map(), heardWorld = new Map(), pendingTalk = new Map();
  let ice = [], icePromise = null, stream = null, context = null, disposed = false, generation = 0;
  let sequence = 0, wantTalk = false, micFailed = '', noteUntil = 0, squelchAt = new Map();
  let crackle = null, click = null, curve = null;

  const say = (text, ms = 4000) => {
    micFailed = text || '';
    noteUntil = performance.now() + ms;
    onStatus(text || '');
  };
  const iceReady = () => icePromise ??= (async () => {
    try {
      const response = await fetch('/api/voice-config', { credentials: 'same-origin', cache: 'no-store' });
      if (response.ok) {
        const body = await response.json();
        if (Array.isArray(body?.iceServers)) ice = body.iceServers.filter(item => item && typeof item === 'object').slice(0, 8);
      }
    } catch { /* direct or LAN peers still connect with an empty ICE list */ }
  })();

  function signal(to, type, extra = {}) {
    const net = currentNet;
    if (!net?.relay || disposed) return;
    if (type !== 'offer' && type !== 'answer') { net.relay('voice', { to: String(to), type, ...extra }); return; }
    const sdp = String(extra.sdp || '');
    if (!sdp || sdp.length > 22400) return;
    const parts = Math.max(1, Math.ceil(sdp.length / 2800)), seq = ++sequence;
    for (let part = 0; part < parts; part++) net.relay('voice', { to: String(to), type, seq, part, parts, chunk: sdp.slice(part * 2800, (part + 1) * 2800) });
  }
  const gather = pc => new Promise(resolve => {
    if (pc.iceGatheringState === 'complete') { resolve(); return; }
    const finish = () => { clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', check); resolve(); };
    const check = () => { if (pc.iceGatheringState === 'complete') finish(); };
    const timer = setTimeout(finish, 4000);
    pc.addEventListener('icegatheringstatechange', check);
  });
  function drop(id) {
    const entry = peers.get(id);
    if (!entry) return;
    try { entry.nodes?.crackle?.stop?.(); } catch { /* already stopped */ }
    try { entry.nodes?.source?.disconnect(); entry.nodes?.radioGain?.disconnect(); entry.nodes?.worldGain?.disconnect(); } catch { /* closed */ }
    try { entry.pc.close(); } catch { /* already closed */ }
    peers.delete(id);
  }
  function ensureContext() {
    if (context || disposed || typeof AudioContext !== 'function') return context;
    try { context = new AudioContext(); } catch { return null; }
    curve = distortionCurve();
    crackle = noiseBuffer(context, 1, 0);
    click = noiseBuffer(context, 0.045, 0.008);
    return context;
  }
  function squelch(id) {
    if (!settings.squelch || !context || !click) return;
    const now = performance.now();
    if (now - (squelchAt.get(id) || 0) < 120) return;
    squelchAt.set(id, now);
    const source = context.createBufferSource();
    source.buffer = click;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass'; filter.frequency.value = 1400; filter.Q.value = 0.8;
    const gain = context.createGain();
    gain.gain.value = 0.045 * (Number(settings.scale) || 0);
    source.connect(filter).connect(gain).connect(context.destination);
    source.start();
  }
  function graph(entry, media) {
    const ctx = ensureContext();
    if (!ctx) return;
    try { entry.nodes?.crackle?.stop?.(); entry.nodes?.source?.disconnect(); } catch { /* rebuild */ }
    const source = ctx.createMediaStreamSource(media);
    const high = ctx.createBiquadFilter(); high.type = 'highpass'; high.frequency.value = 300; high.Q.value = 0.7;
    const low = ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 2800; low.Q.value = 0.7;
    const shape = ctx.createWaveShaper(); shape.curve = curve; shape.oversample = '2x';
    const radioGain = ctx.createGain(); radioGain.gain.value = 0;
    const worldGain = ctx.createGain(); worldGain.gain.value = 0;
    const panner = ctx.createPanner();
    try { panner.panningModel = 'HRTF'; } catch { panner.panningModel = 'equalpower'; }
    panner.distanceModel = 'linear';
    panner.refDistance = 96; panner.maxDistance = Math.max(64, Number(settings.range) || 900); panner.rolloffFactor = 1;
    const dust = ctx.createBufferSource(); dust.buffer = crackle; dust.loop = true;
    const dustGain = ctx.createGain(); dustGain.gain.value = 0.016;
    source.connect(high).connect(low).connect(shape).connect(radioGain).connect(ctx.destination);
    dust.connect(dustGain).connect(radioGain);
    try { dust.start(); } catch { /* a second start is ignored */ }
    source.connect(panner).connect(worldGain).connect(ctx.destination);
    entry.nodes = { source, radioGain, worldGain, panner, crackle: dust };
  }
  function attach(entry, event) {
    if (disposed) return;
    const track = event.track;
    const media = event.streams?.[0] ?? new MediaStream([track]);
    void ensureContext()?.resume?.();
    graph(entry, media);
  }
  function peer(id) {
    const existing = peers.get(id);
    if (existing && existing.pc.signalingState !== 'closed' && existing.pc.connectionState !== 'closed') return existing;
    if (existing) drop(id);
    const pc = new RTCPeerConnection({ iceServers: ice });
    const entry = { id, pc, sending: false, remoteTalking: pendingTalk.get(String(id)) === true, offered: false, readySent: false, retries: 0, nodes: null };
    pendingTalk.delete(String(id));
    peers.set(id, entry);
    try { pc.addTransceiver('audio', { direction: 'sendrecv' }); } catch { /* older browsers negotiate from the offer */ }
    pc.ontrack = event => attach(entry, event);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState !== 'failed' || disposed) return;
      entry.retries += 1;
      if (entry.retries <= 3) drop(id);
    };
    return entry;
  }
  let currentNet = null;
  let settings = { enabled: true, scale: 1, range: 900, squelch: true };

  async function offer(id) {
    await iceReady();
    if (disposed) return;
    const entry = peer(id);
    if (!entry || entry.offered || entry.pc.signalingState !== 'stable') return;
    entry.offered = true;
    try {
      await entry.pc.setLocalDescription(await entry.pc.createOffer());
      await gather(entry.pc);
      if (disposed || entry.pc.signalingState === 'closed') return;
      signal(id, 'offer', { sdp: entry.pc.localDescription.sdp });
    } catch (error) { entry.offered = false; say(error.message || 'Voice offer failed.'); }
  }
  async function connect(id, selfId) {
    await iceReady();
    if (disposed) return;
    const lower = String(selfId) < String(id);
    if (lower) await offer(id);
    else {
      const entry = peer(id);
      if (!entry.readySent) { entry.readySent = true; signal(id, 'ready'); }
    }
  }
  async function answer(from, sdp) {
    await iceReady();
    if (disposed || !currentNet || String(currentNet.you) < String(from)) return;
    const entry = peer(from);
    try {
      if (entry.pc.signalingState !== 'stable') { drop(from); }
      const next = peer(from);
      await next.pc.setRemoteDescription({ type: 'offer', sdp });
      await next.pc.setLocalDescription(await next.pc.createAnswer());
      await gather(next.pc);
      if (!disposed && next.pc.signalingState !== 'closed') signal(from, 'answer', { sdp: next.pc.localDescription.sdp });
    } catch (error) { say(error.message || 'Voice answer failed.'); }
  }
  async function receive(from, data) {
    if (disposed || !currentNet || String(data.to) !== String(currentNet.you) || String(from) === String(currentNet.you)) return;
    if (data.type === 'stop') { drop(from); return; }
    if (data.type === 'ready') { if (String(currentNet.you) < String(from)) await offer(from); return; }
    if (data.type === 'talk') {
      const entry = peers.get(from);
      if (!entry) { pendingTalk.set(String(from), data.down); return; }
      const was = entry.remoteTalking;
      entry.remoteTalking = data.down;
      if (was !== data.down && entry.route && entry.route !== 'silent') squelch(from);
      return;
    }
    const key = `${from}:${data.type}`;
    let assembly = incoming.get(key);
    if (!assembly || assembly.seq !== data.seq) {
      if (assembly && data.seq < assembly.seq) return;
      assembly = { seq: data.seq, parts: new Array(data.parts).fill(null) };
      incoming.set(key, assembly);
    }
    if (assembly.parts.length !== data.parts || assembly.complete) return;
    assembly.parts[data.part] = data.chunk;
    if (assembly.parts.some(part => part == null)) return;
    assembly.complete = true;
    const sdp = assembly.parts.join('');
    if (data.type === 'offer') await answer(from, sdp);
    else {
      const pc = peers.get(from)?.pc;
      if (pc?.signalingState === 'have-local-offer') await pc.setRemoteDescription({ type: 'answer', sdp });
    }
  }
  const onRelay = message => {
    if (message?.kind !== 'voice') return;
    const data = voiceSignal(message.data);
    if (!data) return;
    receive(message.from, data).catch(error => say(error.message || 'Voice failed.'));
  };
  let unsubscribe = null;
  function watch(net) {
    if (net === currentNet) return;
    unsubscribe?.(); unsubscribe = null; currentNet = net;
    if (net?.onRelay) unsubscribe = net.onRelay(onRelay);
  }
  async function setSending(id, on) {
    const entry = peers.get(id);
    if (!entry || entry.sending === on || entry.pc.connectionState === 'closed') return;
    const sender = entry.pc.getSenders?.().find(item => !item.track || item.track.kind === 'audio');
    if (!sender?.replaceTrack) return;
    entry.sending = on;
    try { await sender.replaceTrack(on ? stream?.getAudioTracks?.()[0] ?? null : null); }
    catch { entry.sending = !on; return; }
    signal(id, 'talk', { down: on });
  }
  function releaseMic() {
    stream?.getTracks?.().forEach(track => track.stop());
    stream = null;
    for (const id of [...peers.keys()]) void setSending(id, false);
  }
  async function begin(selfId, humans) {
    if (disposed || stream || !wantTalk) return;
    const startGeneration = ++generation;
    if (typeof RTCPeerConnection !== 'function') { say('This browser does not support voice chat.'); return; }
    if (!navigator.mediaDevices?.getUserMedia) { say('Voice needs a secure page before the microphone can turn on.'); return; }
    let acquired;
    try { acquired = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false }); }
    catch (error) {
      const denied = error?.name === 'NotAllowedError' || error?.name === 'SecurityError';
      say(denied ? 'Microphone blocked. Allow it, then hold the talk key.' : (error.message || 'Microphone unavailable.'));
      return;
    }
    if (disposed || generation !== startGeneration || !wantTalk || !settings.enabled) { acquired.getTracks().forEach(track => track.stop()); return; }
    stream = acquired;
    micFailed = '';
    const ctx = ensureContext();
    await ctx?.resume?.();
    await iceReady();
    for (const player of humans) void connect(player.id, selfId);
  }
  function paintStatus(talking) {
    if (!status) return;
    const pending = wantTalk && !stream && !micFailed;
    const show = talking || pending || (micFailed && performance.now() < noteUntil);
    status.hidden = !show;
    status.textContent = micFailed && performance.now() < noteUntil ? micFailed : pending ? 'MIC' : talking ? 'TRANSMITTING' : '';
  }
  function routeFor(playlist, me, them, range) {
    const ear = finite3(me?.ear) || headOf(me?.position);
    const mouth = headOf(them.position);
    const wasWorld = heardWorld.get(them.id) === true;
    const route = voiceRoute(playlist, me, them, distance(ear, mouth), range, { wasWorld });
    heardWorld.set(them.id, route === 'world');
    return route;
  }
  function applyRoute(entry, route, them, scale, range) {
    const nodes = entry?.nodes;
    if (!nodes) return;
    const previous = entry.route;
    entry.route = route;
    nodes.panner.maxDistance = Math.max(64, range);
    const mouth = headOf(them.position);
    if (mouth) place(nodes.panner, mouth);
    const volume = Math.max(0, Math.min(1, Number(scale) || 0));
    setParam(nodes.radioGain.gain, route === 'radio' ? volume : 0);
    setParam(nodes.worldGain.gain, route === 'world' ? volume : 0);
    const opened = route !== 'silent' && previous !== route && (previous == null || previous === 'silent');
    const closed = route === 'silent' && previous && previous !== 'silent';
    if (entry.remoteTalking && (opened || closed)) squelch(entry.id);
  }

  return {
    step({ net = null, snapshot = null, camera = null, talking = false, enabled = true, scale = 1, range = 900, squelch = true } = {}) {
      if (disposed) return;
      settings = { enabled: enabled !== false && enabled !== 0, scale, range, squelch: squelch !== 0 && squelch !== false };
      watch(net);
      if (!settings.enabled) {
        if (wantTalk || stream) generation += 1;
        wantTalk = false;
        if (stream) releaseMic();
        for (const entry of peers.values()) applyRoute(entry, 'silent', { position: null }, 0, settings.range);
        paintStatus(false);
        return;
      }
      const players = (snapshot?.players ?? []).map(player => {
        const meta = net?.players?.find(item => String(item.id) === String(player.id));
        return { ...player, role: player.role || meta?.role, team: player.team ?? meta?.team, name: player.name || meta?.name, clan: player.clan || meta?.clan || '' };
      });
      const me = players.find(player => player.you) || { id: net?.you, you: true, position: camera?.position, role: net?.players?.find(player => String(player.id) === String(net?.you))?.role, team: net?.players?.find(player => String(player.id) === String(net?.you))?.team };
      me.ear = finite3(camera?.position) || finite3(me.position);
      const playlist = playlistOf(snapshot, net);
      const forward = finite3(camera?.forward) || [1, 0, 0];
      if (context?.state === 'suspended') void context.resume();
      if (context && me.ear) aimListener(context, me.ear, forward);
      const humans = players.filter(human);
      const live = new Set(humans.map(player => String(player.id)));
      for (const id of [...peers.keys()]) if (!live.has(String(id))) drop(id);
      const nextTalk = !!talking && settings.enabled && typeof net?.relay === 'function';
      if (nextTalk && !wantTalk) { wantTalk = true; void begin(me.id ?? net?.you, humans); }
      if (!nextTalk && wantTalk) {
        wantTalk = false;
        generation += 1;
        for (const id of peers.keys()) void setSending(id, false);
      }
      if (stream && nextTalk) {
        for (const player of humans) if (!peers.has(player.id)) void connect(player.id, me.id ?? net?.you);
      }
      for (const player of humans) {
        const sendRoute = routeFor(playlist, { ...me, id: me.id ?? net?.you }, player, range);
        if (stream) void setSending(player.id, nextTalk && sendRoute !== 'silent');
        const entry = peers.get(player.id);
        if (!entry) continue;
        const heard = personalMutes.voiceMuted(player) ? 'silent' : sendRoute;
        applyRoute(entry, heard, player, scale, range);
      }
      paintStatus(!!stream && nextTalk);
    },
    dispose() {
      disposed = true; generation++; wantTalk = false;
      unsubscribe?.(); unsubscribe = null;
      releaseMic();
      for (const id of [...peers.keys()]) drop(id);
      context?.close?.().catch?.(() => {});
      context = null;
      status?.remove?.();
    },
  };
}
