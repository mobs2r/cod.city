// Kino audio: the original Wii sounds (session.loadSound, decoded DSP-ADPCM)
// through WebAudio. Player sounds play 2D; world sounds are positioned with an
// inverse-distance panner (game units, Z-up, mapped to WebAudio's Y-up).
// Distances: reference 120 units, silent past ~2500 (borrowed approximations of
// the engine's alias min/max distances, which are not decoded yet).
export const SOUND_REF_DISTANCE = 120, SOUND_MAX_DISTANCE = 2500;
const toAudio = p => [p[0], p[2], -p[1]];

export function createKinoAudio({ session, AudioContextImpl = globalThis.AudioContext ?? globalThis.webkitAudioContext, volume = .8, random = Math.random } = {}) {
  if (!AudioContextImpl || !session?.loadSound) return null;
  const ctx = new AudioContextImpl(), master = ctx.createGain(); master.gain.value = volume; master.connect(ctx.destination);
  const available = new Set(session.sounds ?? []), buffers = new Map(), last = new Map();
  let disposed = false; const voices = new Set(), played = new Map(), voiceGroups = new Map(), groupEpoch = new Map();
  function load(alias) {
    if (!available.has(alias)) return Promise.resolve([]);
    if (!buffers.has(alias)) buffers.set(alias, session.loadSound(alias).then(list => disposed ? [] : list.map(d => {
      const channels = d.channels ?? [d.pcm], b = ctx.createBuffer(channels.length, d.pcm.length, d.rate);
      channels.forEach((pcm, c) => { const ch = b.getChannelData(c); for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768; });
      return b;
    }), error => { console.warn(`Sound ${alias} unavailable:`, error.message); return []; }));
    return buffers.get(alias);
  }
  return {
    context: ctx, has: alias => available.has(alias),
    get diagnostics() { return { state: ctx.state, voices: voices.size, played: Object.fromEntries(played) }; },
    warm(aliases) { for (const a of aliases) if (a) load(a); },
    stopGroup(group) { groupEpoch.set(group, (groupEpoch.get(group) ?? 0) + 1); for (const [src,name] of voiceGroups) if (name === group) { try { src.stop(); } catch {} voiceGroups.delete(src); } },
    // Short, dry throat cue; no drinking/bottle sample or slurping layer.
    pillSwallow(){
      if(disposed)return;if(ctx.state==='suspended')ctx.resume().catch(()=>{});
      const buffer=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*.16),ctx.sampleRate),pcm=buffer.getChannelData(0);
      for(let i=0;i<pcm.length;i++){const t=i/ctx.sampleRate,e=Math.sin(Math.PI*i/pcm.length)**2;pcm[i]=((random()-.5)*.14+Math.sin(2*Math.PI*(165*t-150*t*t))*.35)*e;}
      const src=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain();src.buffer=buffer;filter.type='lowpass';filter.frequency.value=650;gain.gain.value=.24;
      src.connect(filter).connect(gain).connect(master);voices.add(src);src.onended=()=>{voices.delete(src);src.disconnect();filter.disconnect();gain.disconnect();};src.start();
    },
    resume() { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); },
    // play(alias, { position, volume, minInterval }): one random original variant.
    play(alias, { position = null, volume: v = 1, minInterval = 0, maxDelay = .2, group = null } = {}) {
      if (disposed || !alias || !available.has(alias)) return;
      const now = ctx.currentTime; if (minInterval && now - (last.get(alias) ?? -Infinity) < minInterval) return; last.set(alias, now);
      const epoch = groupEpoch.get(group) ?? 0;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      load(alias).then(list => {
        // Never replay a stale shot/notify after a slow first decode, or after
        // leaving the match. Weapon packs are warmed before their first action.
        if (disposed || !list.length || group && epoch !== (groupEpoch.get(group) ?? 0) || ctx.currentTime - now > Math.min(8, Math.max(.2, maxDelay))) return;
        const src = ctx.createBufferSource(), gain = ctx.createGain(); src.buffer = list[Math.floor(random() * list.length)]; gain.gain.value = v;
        if (voices.size >= 48) { const oldest = voices.values().next().value; oldest.stop(); voices.delete(oldest); }
        voices.add(src); if (group) voiceGroups.set(src, group); const nodes = [src, gain];
        if (position) {
          const p = ctx.createPanner(), a = toAudio(position);
          nodes.push(p);
          Object.assign(p, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: SOUND_REF_DISTANCE, maxDistance: SOUND_MAX_DISTANCE, rolloffFactor: 1.4 });
          if (p.positionX) { p.positionX.value = a[0]; p.positionY.value = a[1]; p.positionZ.value = a[2]; } else p.setPosition(...a);
          src.connect(gain).connect(p).connect(master);
        } else src.connect(gain).connect(master);
        src.onended = () => { voices.delete(src); voiceGroups.delete(src); for (const node of nodes) node.disconnect(); }; src.start(); played.set(alias, (played.get(alias) ?? 0) + 1);
      });
    },
    // Camera position + forward (game space) each frame.
    listen(position, forward) {
      const l = ctx.listener, p = toAudio(position), f = toAudio(forward);
      if (l.positionX) { l.positionX.value = p[0]; l.positionY.value = p[1]; l.positionZ.value = p[2]; l.forwardX.value = f[0]; l.forwardY.value = f[1]; l.forwardZ.value = f[2]; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; }
      else { l.setPosition(...p); l.setOrientation(...f, 0, 1, 0); }
    },
    dispose() { disposed = true; for (const src of voices) try { src.stop(); } catch {} voices.clear(); voiceGroups.clear(); groupEpoch.clear(); try { ctx.close(); } catch {} buffers.clear(); },
  };
}
