// Picture and mixer toggles. Heavy passes follow r_quality so a low machine
// or the Wii pointer does not pay for bloom, SMAA, shells, or reverb.
// Values are presentation only. They never move the shot ray.

const DEFAULTS = Object.freeze({
  r_quality: 1,
  r_postprocess: 1,
  r_bloom: 1,
  r_aa: 1,
  r_vignette: 1,
  r_impacts: 1,
  r_particles: 1,
  r_tracers: 1,
  r_shells: 1,
  r_camkick: 1,
  r_muzzle: 1,
  snd_feel: 1,
  snd_reverb: 1,
});

let saved = null;
let hintExtra = {};

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const enabled = (value, fallback = 1) => num(value, fallback) !== 0;

export function hardwareLow(hints = {}) {
  if (hints.pointer) return true;
  const memory = Number(hints.deviceMemory);
  if (Number.isFinite(memory) && memory > 0 && memory <= 4) return true;
  const cores = Number(hints.cores);
  if (Number.isFinite(cores) && cores > 0 && cores <= 2) return true;
  return false;
}

export function liveHints(extra = {}) {
  const nav = globalThis.navigator;
  let pointer = !!extra.pointer;
  let reduced = !!extra.reducedMotion;
  try { pointer = pointer || globalThis.localStorage?.getItem('cod-city:pointer-mode') === '1'; } catch { /* private mode */ }
  try { reduced = reduced || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true; } catch { /* no matchMedia */ }
  return {
    pointer,
    reducedMotion: reduced,
    deviceMemory: extra.deviceMemory ?? nav?.deviceMemory,
    cores: extra.cores ?? nav?.hardwareConcurrency,
  };
}

// tier low: decals, tracers and a plain muzzle sprite. No bloom, AA, shells,
// particle bursts, camera kick, or distance reverb.
export function feelFromCvars(values = {}, hints = {}) {
  const quality = Math.round(num(values.r_quality, DEFAULTS.r_quality));
  const tier = quality <= 0 ? 'low' : quality >= 2 ? 'high' : (hardwareLow(hints) ? 'low' : 'high');
  const heavy = tier === 'high';
  const post = heavy && enabled(values.r_postprocess, DEFAULTS.r_postprocess);
  const aa = Math.round(num(values.r_aa, DEFAULTS.r_aa));
  return {
    tier,
    post,
    bloom: post && enabled(values.r_bloom, DEFAULTS.r_bloom),
    aa: post ? (aa >= 2 ? 2 : aa <= 0 ? 0 : 1) : 0,
    vignette: post && enabled(values.r_vignette, DEFAULTS.r_vignette),
    impacts: enabled(values.r_impacts, DEFAULTS.r_impacts),
    particles: heavy && enabled(values.r_impacts, DEFAULTS.r_impacts) && enabled(values.r_particles, DEFAULTS.r_particles),
    tracers: enabled(values.r_tracers, DEFAULTS.r_tracers),
    shells: heavy && enabled(values.r_shells, DEFAULTS.r_shells),
    camkick: heavy && !hints.pointer && !hints.reducedMotion && enabled(values.r_camkick, DEFAULTS.r_camkick),
    muzzle: enabled(values.r_muzzle, DEFAULTS.r_muzzle),
    sound: enabled(values.snd_feel, DEFAULTS.snd_feel),
    reverb: heavy && enabled(values.snd_feel, DEFAULTS.snd_feel) && enabled(values.snd_reverb, DEFAULTS.snd_reverb),
  };
}

export function noteFeelCvars(values, hints = {}) {
  saved = values && typeof values === 'object' ? { ...values } : null;
  hintExtra = hints && typeof hints === 'object' ? { ...hints } : {};
}

export function currentFeel() {
  return feelFromCvars(saved ?? DEFAULTS, liveHints(hintExtra));
}
