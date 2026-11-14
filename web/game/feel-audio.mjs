// Extra combat bus. Native banks and cc0-gun-sfx.mjs keep their own graphs.
// This context only adds impacts, hit markers, footsteps, and a quiet gun tail.
// A compressor on this bus keeps the added layer from clipping.
import { startKenney } from '../kenney-audio.mjs';
import { playCityImpact, setFeelBulletImpact } from './cc0-impact-sfx.mjs';
import { currentFeel } from './feel-settings.mjs';
import { FOOT_CLIPS, IMPACT_CLIPS, groundSurface, impactStyle, tailMix } from './feel-presentation.mjs';

let ear = [0, 0, 0];
let mixer = null;
let markerAt = 0;
let footAt = 0;
let footFlip = 0;

const audioPos = [0, 0, 0], audioFwd = [0, 0, 0], audioOne = [0, 0, 0];
const toAudio = (p, dst) => { dst[0] = p[0]; dst[1] = p[2]; dst[2] = -p[1]; return dst; };

function peakNormalize(data, target) {
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const gain = peak > 1e-5 ? target / peak : 0;
  for (let i = 0; i < data.length; i++) data[i] *= gain;
}

function makeBuffer(ctx, seconds, fill, target) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  fill(data, ctx.sampleRate);
  peakNormalize(data, target);
  return buffer;
}

function createMixer(AudioContextImpl) {
  if (!AudioContextImpl) return null;
  let ctx;
  try { ctx = new AudioContextImpl(); } catch { return null; }
  const master = ctx.createGain();
  master.gain.value = 0.9;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 6;
  comp.ratio.value = 12;
  comp.attack.value = 0.003;
  comp.release.value = 0.14;
  master.connect(comp);
  comp.connect(ctx.destination);
  const bed = ctx.createGain();
  bed.gain.value = 1;
  bed.connect(master);
  const markerBus = ctx.createGain();
  markerBus.gain.value = 1;
  markerBus.connect(master);
  const tailBuffer = makeBuffer(ctx, 0.16, (data, rate) => {
    let low = 0;
    for (let i = 0; i < data.length; i++) {
      const n = Math.random() * 2 - 1;
      low += 0.18 * (n - low);
      const t = i / rate;
      data[i] = low * 0.85 + Math.sin(2 * Math.PI * 95 * t) * Math.exp(-t * 28) * 0.45;
      data[i] *= Math.exp(-t * 16);
    }
  }, 0.7);
  const impulse = makeBuffer(ctx, 0.42, (data, rate) => {
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      data[i] = (Math.random() * 2 - 1) * Math.exp(-t * 7.5);
    }
  }, 0.45);
  const convolver = ctx.createConvolver();
  convolver.buffer = impulse;
  const wetBus = ctx.createGain();
  wetBus.gain.value = 1;
  convolver.connect(wetBus);
  wetBus.connect(bed);
  let tails = 0;
  const resume = () => { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); };
  function duck() {
    const feel = currentFeel();
    if (!feel.sound) return;
    const t = ctx.currentTime;
    bed.gain.cancelScheduledValues(t);
    bed.gain.setValueAtTime(Math.max(0.4, bed.gain.value), t);
    bed.gain.linearRampToValueAtTime(0.62, t + 0.012);
    bed.gain.linearRampToValueAtTime(1, t + 0.11);
  }
  return {
    context: ctx,
    listen(position, forward) {
      if (!position) return;
      const listener = ctx.listener;
      const audio = toAudio(position, audioPos);
      if (listener.positionX) { listener.positionX.value = audio[0]; listener.positionY.value = audio[1]; listener.positionZ.value = audio[2]; }
      else listener.setPosition(...audio);
      if (forward?.length >= 3) {
        const facing = toAudio(forward, audioFwd);
        if (listener.forwardX) {
          listener.forwardX.value = facing[0]; listener.forwardY.value = facing[1]; listener.forwardZ.value = facing[2];
          listener.upX.value = 0; listener.upY.value = 1; listener.upZ.value = 0;
        } else listener.setOrientation?.(facing[0], facing[1], facing[2], 0, 1, 0);
      }
    },
    clip(id, { volume = 0.2, rate = 1, position = null, bus = 'bed' } = {}) {
      const feel = currentFeel();
      if (!feel.sound || !id) return false;
      resume();
      let destination = bus === 'marker' ? markerBus : bed;
      let panner = null;
      if (position?.length >= 3 && bus !== 'marker') {
        panner = ctx.createPanner();
        panner.panningModel = 'equalpower';
        panner.distanceModel = 'inverse';
        panner.refDistance = 140;
        panner.maxDistance = 2800;
        panner.rolloffFactor = 1.2;
        const audio = toAudio(position, audioOne);
        if (panner.positionX) { panner.positionX.value = audio[0]; panner.positionY.value = audio[1]; panner.positionZ.value = audio[2]; }
        else panner.setPosition(...audio);
        panner.connect(bed);
        destination = panner;
      }
      const level = Math.max(0, Math.min(0.32, volume));
      const source = startKenney(ctx, id, { volume: level, playbackRate: rate, destination });
      if (source && panner) source.addEventListener('ended', () => { try { panner.disconnect(); } catch { /* gone */ } });
      return !!source;
    },
    tail({ local = true, distance = 0 } = {}) {
      const feel = currentFeel();
      if (!feel.sound || tails > 8) return false;
      resume();
      const mix = tailMix(distance, local);
      const source = ctx.createBufferSource();
      source.buffer = tailBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = mix.lowpass;
      const dry = ctx.createGain();
      dry.gain.value = mix.dry;
      source.connect(filter).connect(dry).connect(bed);
      const nodes = [source, filter, dry];
      if (feel.reverb) {
        const send = ctx.createGain();
        send.gain.value = mix.wet;
        const delay = ctx.createDelay(0.25);
        delay.delayTime.value = mix.delay;
        const feedback = ctx.createGain();
        feedback.gain.value = 0.22;
        filter.connect(send).connect(convolver);
        filter.connect(delay).connect(feedback).connect(delay);
        delay.connect(bed);
        nodes.push(send, delay, feedback);
      }
      tails++;
      source.onended = () => { tails = Math.max(0, tails - 1); for (const node of nodes) { try { node.disconnect(); } catch { /* gone */ } } };
      source.start();
      return true;
    },
    duck,
    bed,
    dispose() { try { ctx.close(); } catch { /* already closed */ } },
  };
}

function bus() {
  if (mixer) return mixer;
  const AudioContextImpl = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  mixer = createMixer(AudioContextImpl);
  return mixer;
}

export function feelListen(position, forward) {
  if (position?.length >= 3) { ear[0] = position[0]; ear[1] = position[1]; ear[2] = position[2]; }
  bus()?.listen(ear, forward);
}

export function noteGunTail(args = {}) {
  const local = args.local !== false && !args.position;
  const position = args.position;
  const distance = !local && position?.length >= 3 ? Math.hypot(position[0] - ear[0], position[1] - ear[1], position[2] - ear[2]) : 0;
  bus()?.tail({ local, distance });
}

const OGG_SURFACES = new Set(['metal', 'wood', 'glass', 'concrete']);
let claimedKey = '';
let claimedAt = 0;

function pointKey(hit) {
  if (!hit?.point || hit.point.length < 3) return '';
  return hit.point.slice(0, 3).map(n => Math.round(Number(n) * 10) / 10).join(',');
}

export function claimSurfaceImpact(hit) {
  const key = pointKey(hit);
  if (!key) return;
  claimedKey = key;
  claimedAt = globalThis.performance?.now?.() ?? Date.now();
}

function recentlyClaimed(hit) {
  const key = pointKey(hit);
  if (!key || key !== claimedKey) return false;
  const now = globalThis.performance?.now?.() ?? Date.now();
  return now - claimedAt < 40;
}

export function noteImpact(hit, style) {
  if (recentlyClaimed(hit)) return false;
  const feel = currentFeel();
  if (!feel.sound || !style?.sound) return false;
  const clips = IMPACT_CLIPS[style.sound] || IMPACT_CLIPS.concrete;
  const id = clips[Math.floor(Math.random() * clips.length)];
  const audio = bus();
  if (!audio) return false;
  const ogg = OGG_SURFACES.has(style.sound);
  const volume = style.sound === 'metal' ? 0.16 : style.sound === 'wood' ? 0.15 : style.sound === 'glass' ? 0.1 : 0.12;
  const played = ogg
    ? playCityImpact(audio.context, id, { local: !hit?.point, position: hit?.point || null, volume, destination: audio.bed, rate: style.sound === 'glass' ? 1.12 : 1 })
    : !!audio.clip(id, { volume: 0.1, rate: 1, position: hit?.point || null });
  if (!played) return false;
  claimSurfaceImpact(hit);
  return true;
}

setFeelBulletImpact({
  claim: claimSurfaceImpact,
  play: hit => noteImpact(hit, impactStyle(hit)),
});

export function noteMarker({ killed = false, head = false } = {}) {
  const now = globalThis.performance?.now?.() ?? Date.now();
  if (!killed && now - markerAt < 70) return;
  markerAt = now;
  const audio = bus();
  if (!audio) return;
  audio.duck();
  if (killed) audio.clip(head ? 'confirm' : 'confirm', { volume: 0.2, rate: head ? 1.18 : 1, bus: 'marker' });
  else audio.clip('hit', { volume: 0.16, rate: 1.05, bus: 'marker' });
}

export function noteFootstep({ trace, position, sprint = false, ladder = false } = {}) {
  const now = globalThis.performance?.now?.() ?? Date.now();
  if (now - footAt < 90) return;
  const surface = ladder ? 'ladder' : groundSurface(trace, position);
  if (!surface) return;
  footAt = now;
  const clips = FOOT_CLIPS[surface] || FOOT_CLIPS.concrete;
  const id = clips[footFlip++ % clips.length];
  const volume = ladder ? 0.07 : sprint ? 0.13 : 0.1;
  const rate = ladder ? 1.4 : surface === 'metal' ? 1.2 : 1;
  bus()?.clip(id, { volume, rate });
}
