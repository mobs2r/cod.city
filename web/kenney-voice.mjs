// Match announcer, bot callouts, jingles, prototype footsteps, and the CRT bed.
// One male Kenney voice for every spoken line. Missing clips stay silent.
// Credit: Kenney (kenney.nl). Project: Illicit / cod.city.
import { startKenney } from './kenney-audio.mjs';

const LINES = {
  ready: 'voice-ready', set: 'voice-set', go: 'voice-go', hurry: 'voice-hurry', final: 'voice-final',
  time: 'voice-time', win: 'voice-win', lose: 'voice-lose', over: 'voice-over', level: 'voice-level',
  record: 'voice-record', missionWon: 'voice-mission-won', missionLost: 'voice-mission-lost',
  reloading: 'voice-reloading', grenade: 'voice-grenade', destroyed: 'voice-destroyed',
  cover: 'voice-cover', goGo: 'voice-go-go',
};
const JINGLES = { clear: 'jingle-clear', perk: 'jingle-perk', over: 'jingle-over' };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function radioBus(context, cache) {
  const cached = cache.get(context);
  if (cached) return cached;
  const input = context.createGain();
  const high = context.createBiquadFilter();
  high.type = 'highpass'; high.frequency.value = 380; high.Q.value = .7;
  const low = context.createBiquadFilter();
  low.type = 'lowpass'; low.frequency.value = 2500; low.Q.value = .7;
  const curve = new Float32Array(64);
  for (let i = 0; i < curve.length; i++) { const x = i / (curve.length - 1) * 2 - 1; curve[i] = Math.tanh(x * 1.8); }
  const shape = context.createWaveShaper();
  shape.curve = curve;
  const out = context.createGain();
  out.gain.value = .8;
  input.connect(high).connect(shape).connect(low).connect(out).connect(context.destination);
  cache.set(context, input);
  return input;
}

// Game units are z-up. WebAudio is y-up. Scale turns inches into metres.
function place(context, position, listener, scale) {
  if (!position || !listener || !context.createPanner) return null;
  const panner = context.createPanner();
  panner.panningModel = 'HRTF';
  panner.distanceModel = 'inverse';
  panner.refDistance = 3;
  panner.maxDistance = 40;
  panner.rolloffFactor = 1.15;
  const ears = [listener[0] * scale, (listener[2] || 0) * scale, (listener[1] || 0) * scale];
  const at = [position[0] * scale, (position[2] || 0) * scale, (position[1] || 0) * scale];
  const node = context.listener;
  if (node.positionX) {
    node.positionX.value = ears[0]; node.positionY.value = ears[1]; node.positionZ.value = ears[2];
    panner.positionX.value = at[0]; panner.positionY.value = at[1]; panner.positionZ.value = at[2];
  } else {
    node.setPosition(...ears);
    panner.setPosition(...at);
  }
  panner.connect(context.destination);
  return panner;
}

export function createVoiceBoard(getContext) {
  const radios = new WeakMap();
  let generation = 0, active = 0, current = null, queue = Promise.resolve();
  let bed = null, bedWanted = false, bedTries = 0, lastCallout = -Infinity;
  const stepAt = new Map(), stepFlip = new Map();

  function context() {
    const audio = getContext?.();
    if (!audio || audio.state === 'closed') return null;
    try { if (audio.state === 'suspended') audio.resume(); } catch { /* a blocked device stays silent */ }
    return audio;
  }
  function play(id, opts) {
    const audio = context();
    return audio ? startKenney(audio, id, opts) : null;
  }
  function speak(ids, { radio = false, volume = .55, interrupt = false } = {}) {
    if (interrupt) cut();
    const token = generation;
    const run = async () => {
      active++;
      try {
        for (const name of ids) {
          if (token !== generation) return;
          const id = LINES[name] || name;
          let source = null;
          for (let attempt = 0; attempt < 4 && token === generation; attempt++) {
            const audio = context();
            source = play(id, { volume, destination: radio && audio ? radioBus(audio, radios) : undefined });
            if (source) break;
            await wait(160);
          }
          if (!source || token !== generation) continue;
          current = source;
          await new Promise(resolve => {
            const timer = setTimeout(resolve, ((source.buffer?.duration || 1) * 1000) + 80);
            source.onended = () => { clearTimeout(timer); resolve(); };
          });
          if (current === source) current = null;
        }
      } finally { active = Math.max(0, active - 1); }
    };
    const job = queue.then(run, run);
    queue = job.catch(() => {});
    return job;
  }
  function cut() {
    generation++;
    try { current?.stop(); } catch { /* already ended */ }
    current = null;
  }

  return {
    speak, cancel: cut,
    round(n, opts) {
      const ids = ['voice-round'];
      const number = Math.round(Number(n));
      if (number >= 1 && number <= 10) ids.push('voice-' + number);
      return speak(ids, opts);
    },
    line(name, opts) { return speak([name], opts); },
    callout(name, { position, listener, scale = 1, volume = .2 } = {}) {
      if (active > 0) return false;
      const now = performance.now();
      if (now - lastCallout < 3200) return false;
      const audio = context();
      if (!audio) return false;
      const destination = place(audio, position, listener, scale);
      const source = play(LINES[name] || name, { volume, destination: destination || undefined });
      if (!source) { try { destination?.disconnect(); } catch { /* unused panner */ } return false; }
      lastCallout = now;
      source.onended = () => { try { source.disconnect(); destination?.disconnect(); } catch { /* ended */ } };
      return true;
    },
    jingle(name) { return !!play(JINGLES[name] || name, { volume: .32 }); },
    step(material, gap = 380) {
      const now = performance.now();
      if (now - (stepAt.get(material) ?? -Infinity) < gap) return false;
      stepAt.set(material, now);
      const side = stepFlip.get(material) ? 'b' : 'a';
      stepFlip.set(material, side === 'a');
      return !!play('foot-' + material + '-' + side, { volume: .18, playbackRate: material === 'grass' ? 2 : 1 });
    },
    bed(on) {
      bedWanted = !!on;
      if (!on) { try { bed?.stop(); } catch { /* already stopped */ } bed = null; bedTries = 0; return; }
      if (bed) return;
      const start = () => {
        if (!bedWanted || bed) return;
        bed = play('bed', { volume: .018, loop: true });
        if (!bed && bedTries < 8) { bedTries++; setTimeout(start, 400); }
      };
      start();
    },
    door(open) { play(open ? 'door-open' : 'door-close', { volume: .26 }); },
  };
}
