import { directorSpeakerGain } from './director-campaign.mjs';
import { directorVoiceSignal } from './director-protocol.mjs';

// Opt-in, audio-only wall PA. No microphone is requested from survivors. ICE
// servers are injected by a self-host; an empty list supports direct/LAN peers.
// Internet deployments need their own STUN/TURN configuration for NAT traversal.
export function createDirectorVoice({ net, position, speakers, iceServers = [], onStatus = () => {} }) {
  const director = net.players.find(p => p.role === 'director')?.id, broadcasting = net.you === director;
  const peers = new Map(), incoming = new Map(), queued = new Map();
  let stream = null, context = null, enabled = false, disposed = false, sequence = 0, generation = 0;
  const cleanup = id => { const p = peers.get(id); if (p) { p.pc.close(); p.source?.disconnect(); p.gain?.disconnect(); peers.delete(id); } };
  function signal(to, type, sdp = '') {
    if (!['offer', 'answer'].includes(type)) { net.relay('director_voice', { to, type }); return; }
    if (sdp.length > 22400) throw Error('Voice description is too large');
    const parts = Math.max(1, Math.ceil(sdp.length / 2800)), seq = ++sequence;
    for (let part = 0; part < parts; part++) net.relay('director_voice', { to, type, seq, part, parts, chunk: sdp.slice(part * 2800, (part + 1) * 2800) });
  }
  const gather = pc => new Promise(resolve => {
    if (pc.iceGatheringState === 'complete') { resolve(); return; }
    const finish = () => { clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', check); resolve(); };
    const check = () => { if (pc.iceGatheringState === 'complete') finish(); };
    const timer = setTimeout(finish, 6000); pc.addEventListener('icegatheringstatechange', check);
  });
  function connection(id) {
    cleanup(id); const pc = new RTCPeerConnection({ iceServers }), entry = { pc, gain: null, source: null }; peers.set(id, entry);
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') { cleanup(id); onStatus('PA connection failed. Internet play may require the host’s TURN server.'); } };
    pc.ontrack = event => {
      if (!context || disposed || !enabled) return;
      const audio = event.streams[0] ?? new MediaStream([event.track]); entry.source = context.createMediaStreamSource(audio); entry.gain = context.createGain(); entry.gain.gain.value = 0; entry.source.connect(entry.gain).connect(context.destination);
    };
    return entry;
  }
  async function offer(id) {
    if (!stream || !enabled || disposed) return;
    const { pc } = connection(id); for (const track of stream.getAudioTracks()) pc.addTrack(track, stream);
    await pc.setLocalDescription(await pc.createOffer()); await gather(pc); if (enabled && !disposed && pc.signalingState !== 'closed') signal(id, 'offer', pc.localDescription.sdp);
  }
  async function receive(from, data) {
    if (disposed || data.to !== net.you || !net.players.some(p => p.id === from)) return;
    if (broadcasting ? from === director || !['answer', 'ready', 'stop'].includes(data.type) : from !== director || !['offer', 'stop'].includes(data.type)) return;
    if (data.type === 'stop') { cleanup(from); queued.delete(from); return; }
    if (data.type === 'ready') { if (enabled) await offer(from); return; }
    const key = `${from}:${data.type}`; let assembly = incoming.get(key);
    if (!assembly || assembly.seq !== data.seq) { if (assembly && data.seq < assembly.seq) return; assembly = { seq: data.seq, parts: new Array(data.parts).fill(null) }; incoming.set(key, assembly); }
    if (assembly.parts.length !== data.parts) return;
    if (assembly.complete) return;
    assembly.parts[data.part] = data.chunk; if (assembly.parts.some(p => p === null)) return;
    assembly.complete = true;
    const sdp = assembly.parts.join('');
    if (data.type === 'offer') {
      if (!enabled) { queued.set(from, sdp); return; }
      const { pc } = connection(from); await pc.setRemoteDescription({ type: 'offer', sdp }); await pc.setLocalDescription(await pc.createAnswer()); await gather(pc); if (!disposed && enabled && pc.signalingState !== 'closed') signal(from, 'answer', pc.localDescription.sdp);
    } else { const pc = peers.get(from)?.pc; if (pc?.signalingState === 'have-local-offer') await pc.setRemoteDescription({ type: 'answer', sdp }); }
  }
  const off = net.onRelay(message => { if (message.kind !== 'director_voice') return; const d = directorVoiceSignal(message.data); if (d) receive(message.from, d).catch(error => onStatus(error.message)); });
  const stop = () => { generation++; enabled = false; for (const id of peers.keys()) { signal(id, 'stop'); cleanup(id); } stream?.getTracks().forEach(t => t.stop()); stream = null; context?.close().catch(()=>{}); context = null; queued.clear(); incoming.clear(); };
  return {
    get enabled() { return enabled; },
    async start() {
      if (disposed || enabled) return;
      const startGeneration = ++generation;
      if (typeof RTCPeerConnection !== 'function') throw Error('This browser does not support WebRTC');
      if (broadcasting) { if (!navigator.mediaDevices?.getUserMedia) throw Error('Microphone access needs HTTPS'); const acquired = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false }); if (disposed || generation !== startGeneration) { acquired.getTracks().forEach(t => t.stop()); return; } stream = acquired; enabled = true; for (const p of net.players) if (p.id !== director) offer(p.id).catch(error => onStatus(error.message)); }
      else { const started = new AudioContext(); context = started; await started.resume(); if (disposed || generation !== startGeneration) { await started.close().catch(()=>{}); return; } enabled = true; signal(director, 'ready'); }
    },
    step() { const gain = enabled && !broadcasting ? directorSpeakerGain(position(), speakers()) : 0; for (const p of peers.values()) if (p.gain) p.gain.gain.setTargetAtTime(gain, context.currentTime, .08); },
    stop, dispose() { stop(); disposed = true; off?.(); },
  };
}
