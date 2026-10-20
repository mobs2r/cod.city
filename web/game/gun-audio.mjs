// Original synthesized gunshots for cod.city. These buffers are generated in
// the browser: a noise crack, a low thump and a mechanical reload. They are
// not retail game samples or third-party recordings (public
// domain, project-original). Retail Wii aliases still win when a bank is loaded.
// Distant shots use a longer, low-passed report. World shots are positioned
// with an equal-power panner in the listener's space.

const PROFILES = Object.freeze({
  pistol: { seconds: 0.12, distant: 0.28, decay: 22, crackDecay: 55, cutoff: 0.35, thump: 150, thumpGain: 0.45, noise: 0.7, crack: 0.35 },
  smg: { seconds: 0.09, distant: 0.26, decay: 28, crackDecay: 70, cutoff: 0.42, thump: 120, thumpGain: 0.35, noise: 0.8, crack: 0.4 },
  rifle: { seconds: 0.16, distant: 0.38, decay: 14, crackDecay: 40, cutoff: 0.28, thump: 90, thumpGain: 0.7, noise: 0.85, crack: 0.55 },
  lmg: { seconds: 0.2, distant: 0.42, decay: 11, crackDecay: 32, cutoff: 0.22, thump: 70, thumpGain: 0.85, noise: 0.9, crack: 0.4 },
  shotgun: { seconds: 0.26, distant: 0.4, decay: 9, crackDecay: 18, cutoff: 0.2, thump: 60, thumpGain: 1, noise: 1, crack: 0.25 },
  sniper: { seconds: 0.22, distant: 0.5, decay: 8, crackDecay: 28, cutoff: 0.18, thump: 55, thumpGain: 0.9, noise: 0.7, crack: 0.8 },
  special: { seconds: 0.18, distant: 0.3, decay: 10, crackDecay: 14, cutoff: 0.5, thump: 240, thumpGain: 0.3, noise: 0.25, crack: 0.15 },
});

const SMG = /ak74u|mp5|mp40|mpl_|pm63|uzi|spectre|ppsh|mp7|p90|skorpion|kiparis/;
const LMG = /hk21|rpd|m60|stoner|mg42|hamr/;
const SHOTGUN = /ithaca|spas|hs10|rottweil|olympia|stakeout|shotgun/;
const SNIPER = /l96|dragunov|wa2000|psg1|m40|dsr|barrett|intervention|ballista/;
const PISTOL = /m1911|cz75|python|asp|makarov|usp|nambu|tokarev/;
const SPECIAL = /ray_gun|thundergun|crossbow/;

export function isSuppressed(weapon = '') {
  return /silenc|suppress|(^|[_\s])sd($|[_\s])|sound_suppress/i.test(String(weapon));
}

export function gunClass(weapon = '') {
  const id = String(weapon).toLowerCase();
  if (SPECIAL.test(id)) return 'special';
  if (SHOTGUN.test(id)) return 'shotgun';
  if (LMG.test(id)) return 'lmg';
  if (SNIPER.test(id)) return 'sniper';
  if (SMG.test(id)) return 'smg';
  if (PISTOL.test(id)) return 'pistol';
  return 'rifle';
}

function rand(state) {
  state.v = (Math.imul(state.v, 1664525) + 1013904223) >>> 0;
  return state.v / 4294967296;
}
function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0 || 1;
}

export function synthesizeGunshot(kind, { rate = 22050, distant = false, suppressed = false, seed = 1 } = {}) {
  const profile = PROFILES[kind] ?? PROFILES.rifle;
  const seconds = distant ? profile.distant : suppressed ? Math.min(0.07, profile.seconds) : profile.seconds;
  const pcm = new Float32Array(Math.max(1, Math.floor(rate * seconds)));
  const state = { v: seed >>> 0 || 1 };
  const cutoff = distant ? 0.06 : suppressed ? 0.1 : profile.cutoff;
  let low = 0;
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate;
    const env = Math.exp(-t * (distant ? 5 : suppressed ? 30 : profile.decay));
    const crackEnv = Math.exp(-t * (distant ? 8 : profile.crackDecay));
    const noise = rand(state) * 2 - 1;
    low += cutoff * (noise - low);
    const thumpHz = distant ? profile.thump * 0.5 : profile.thump;
    const thump = Math.sin(2 * Math.PI * thumpHz * t) * Math.exp(-t * (distant ? 7 : 16));
    const click = !distant && !suppressed && t < 0.003 ? 1 - t / 0.003 : 0;
    const sample = low * env * profile.noise + thump * profile.thumpGain * (suppressed ? 0.4 : 1) + noise * crackEnv * (suppressed ? 0.04 : profile.crack) + click * 0.35;
    pcm[i] = sample;
  }
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  const target = distant ? 0.5 : suppressed ? 0.28 : 0.92;
  const gain = peak > 1e-6 ? target / peak : 0;
  for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
  return { rate, pcm, peak: target };
}

// Short procedural steps. Footfalls are a low thud; ladder rungs are a dry metal tick.
// Same generator as the gunshots: no retail samples.
export function synthesizeStep(kind, { rate = 22050, sprint = false, seed = 2 } = {}) {
  const ladder = kind === 'ladder';
  const seconds = ladder ? 0.06 : sprint ? 0.07 : 0.09;
  const pcm = new Float32Array(Math.max(1, Math.floor(rate * seconds)));
  const state = { v: (seed >>> 0) || 1 };
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate;
    const env = Math.exp(-t * (ladder ? 55 : sprint ? 42 : 32));
    const noise = rand(state) * 2 - 1;
    const tone = Math.sin(2 * Math.PI * (ladder ? 920 : 68) * t);
    const ring = ladder ? Math.sin(2 * Math.PI * 1860 * t) * Math.exp(-t * 90) : 0;
    pcm[i] = (noise * (ladder ? 0.4 : 0.5) + tone * (ladder ? 0.45 : 0.65) + ring * 0.4) * env;
  }
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  const target = ladder ? 0.55 : 0.62;
  const gain = peak > 1e-6 ? target / peak : 0;
  for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
  return { rate, pcm, peak: target };
}

export function synthesizeReload(kind, { rate = 22050, empty = false, seed = 4 } = {}) {
  const clicks = (kind === 'shotgun' ? 2 : 4) + (empty ? 1 : 0);
  const gap = kind === 'shotgun' ? 0.16 : kind === 'lmg' ? 0.11 : 0.085;
  const seconds = 0.04 + clicks * gap;
  const pcm = new Float32Array(Math.max(1, Math.floor(rate * seconds)));
  const state = { v: seed >>> 0 || 1 };
  for (let c = 0; c < clicks; c++) {
    const at = 0.02 + c * gap;
    const tone = 900 - c * 80;
    for (let i = 0; i < pcm.length; i++) {
      const t = i / rate - at;
      if (t < 0 || t > 0.045) continue;
      const env = Math.exp(-t * 70);
      const noise = rand(state) * 2 - 1;
      pcm[i] += (noise * 0.55 + Math.sin(2 * Math.PI * tone * t) * 0.45) * env;
    }
  }
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  const gain = peak > 1e-6 ? 0.7 / peak : 0;
  for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
  return { rate, pcm, peak: 0.7 };
}

const toAudio = (up, p) => up === 'z' ? [p[0], p[2], -p[1]] : [p[0], p[1], p[2]];

export function createGunAudio({ AudioContextImpl = globalThis.AudioContext ?? globalThis.webkitAudioContext, volume = 0.75, up = 'z' } = {}) {
  if (!AudioContextImpl) return null;
  const ctx = new AudioContextImpl();
  const master = ctx.createGain();
  master.gain.value = volume;
  master.connect(ctx.destination);
  const cache = new Map(), last = new Map();
  let listener = [0, 0, 0], played = 0, disposed = false;
  const voices = new Set();
  function bufferFor(key, sample) {
    if (cache.has(key)) return cache.get(key);
    const buffer = ctx.createBuffer(1, sample.pcm.length, sample.rate);
    buffer.getChannelData(0).set(sample.pcm);
    cache.set(key, buffer);
    return buffer;
  }
  function playBuffer(buffer, { position, gain }) {
    if (disposed) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const src = ctx.createBufferSource(), nodeGain = ctx.createGain();
    src.buffer = buffer;
    nodeGain.gain.value = gain;
    const nodes = [src, nodeGain];
    if (position) {
      const panner = ctx.createPanner();
      nodes.push(panner);
      panner.panningModel = 'equalpower';
      panner.distanceModel = 'inverse';
      panner.refDistance = up === 'z' ? 140 : 2.5;
      panner.maxDistance = up === 'z' ? 6000 : 90;
      panner.rolloffFactor = 1.15;
      const a = toAudio(up, position);
      if (panner.positionX) { panner.positionX.value = a[0]; panner.positionY.value = a[1]; panner.positionZ.value = a[2]; }
      else panner.setPosition(...a);
      src.connect(nodeGain).connect(panner).connect(master);
    } else src.connect(nodeGain).connect(master);
    if (voices.size > 32) { const old = voices.values().next().value; try { old.stop(); } catch {} voices.delete(old); }
    voices.add(src);
    src.onended = () => { voices.delete(src); for (const node of nodes) try { node.disconnect(); } catch {} };
    src.start();
    played++;
  }
  function applyListener() {
    const l = ctx.listener, p = toAudio(up, listener);
    if (l.positionX) { l.positionX.value = p[0]; l.positionY.value = p[1]; l.positionZ.value = p[2]; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; }
    else l.setPosition(...p);
  }
  return {
    context: ctx,
    get played() { return played; },
    resume() { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); },
    listen(position, forward) {
      if (!position) return;
      listener = position.slice(0, 3);
      applyListener();
      if (forward && ctx.listener.forwardX) {
        const f = toAudio(up, forward);
        ctx.listener.forwardX.value = f[0]; ctx.listener.forwardY.value = f[1]; ctx.listener.forwardZ.value = f[2];
      }
    },
    shot({ weapon, position = null, local = !position, suppressed = isSuppressed(weapon), minInterval = 0.045 } = {}) {
      if (disposed) return null;
      const kind = gunClass(weapon);
      const now = ctx.currentTime;
      const gate = `${kind}:${local ? 'l' : 'w'}:${suppressed ? 's' : 'o'}`;
      if (now - (last.get(gate) ?? -1) < minInterval) return null;
      last.set(gate, now);
      const dist = position ? Math.hypot(position[0] - listener[0], position[1] - listener[1], position[2] - listener[2]) : 0;
      const distant = !local && dist > (up === 'z' ? 1400 : 18);
      const sample = synthesizeGunshot(kind, { distant, suppressed, seed: hash(kind + (distant ? 'd' : 'n') + (suppressed ? 's' : 'o')) });
      playBuffer(bufferFor(`${kind}:${distant}:${suppressed}`, sample), { position: local ? null : position, gain: local ? 1 : distant ? 0.85 : 0.75 });
      return { played: true, kind, distant, suppressed, distance: dist };
    },
    reload({ weapon, empty = false, position = null, local = !position } = {}) {
      if (disposed) return null;
      const kind = gunClass(weapon);
      const now = ctx.currentTime;
      if (now - (last.get('reload:' + kind) ?? -1) < 0.2) return null;
      last.set('reload:' + kind, now);
      const sample = synthesizeReload(kind, { empty, seed: hash('reload' + kind + empty) });
      playBuffer(bufferFor(`reload:${kind}:${empty}`, sample), { position: local ? null : position, gain: local ? 0.55 : 0.4 });
      return { played: true, kind, empty };
    },
    step({ kind = 'foot', sprint = false } = {}) {
      if (disposed) return null;
      const ladder = kind === 'ladder';
      const key = ladder ? 'ladder' : sprint ? 'foot-sprint' : 'foot';
      const now = ctx.currentTime;
      if (now - (last.get(key) ?? -1) < (ladder ? 0.11 : 0.14)) return null;
      last.set(key, now);
      const sample = synthesizeStep(kind, { sprint, seed: hash(key) });
      playBuffer(bufferFor(`step:${key}`, sample), { position: null, gain: ladder ? 0.35 : sprint ? 0.29 : 0.25 });
      return { played: true, kind: ladder ? 'ladder' : 'foot' };
    },
    dispose() { disposed = true; for (const src of voices) try { src.stop(); } catch {} voices.clear(); try { ctx.close(); } catch {} },
  };
}

// Retail alias when the bank is loaded, otherwise the synthesized shot.
export function cueGunshot({ retailAudio, alias, gunAudio, weapon, position = null, local = true, suppressed = false }) {
  if (alias && retailAudio?.has?.(alias)) { retailAudio.play(alias, { position: local ? null : position }); return 'retail'; }
  gunAudio?.shot({ weapon, position: local ? null : position, local, suppressed });
  return 'synth';
}
export function bindGunAudio() {
  let audio = null;
  return {
    get instance() { return audio; },
    get() { if (!audio) audio = createGunAudio({ up: 'z' }); return audio; },
    listen(position, forward) { audio?.listen(position, forward); },
    dispose() { try { audio?.dispose(); } catch {} audio = null; },
  };
}

// Retail gear alias when that bank is loaded. Otherwise the synthesized step.
// Ladder rungs have no retail alias here, so they always take the synth path.
export function cueStep({ retailAudio, alias, gunAudio, kind = 'foot', sprint = false } = {}) {
  if (kind !== 'ladder' && alias && retailAudio?.has?.(alias)) { retailAudio.play(alias, { volume: sprint ? 0.32 : 0.26 }); return 'retail'; }
  if (gunAudio?.step) { gunAudio.step({ kind, sprint }); return 'synth'; }
  return 'silent';
}

export function cueReload({ retailAudio, alias, gunAudio, weapon, empty = false }) {
  if (alias && retailAudio?.has?.(alias)) { retailAudio.play(alias); return 'retail'; }
  gunAudio?.reload({ weapon, empty, local: true });
  return 'synth';
}
