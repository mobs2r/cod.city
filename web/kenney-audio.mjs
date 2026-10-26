// Lazy Kenney CC0 clips (see web/audio/kenney-audio.json). Callers keep their
// oscillator if a file has not decoded yet or the device blocks audio.
// Credit: Kenney (kenney.nl). Project: Illicit / cod.city.
const ALIAS = { melee: 'hurt' };
const GAIN = {
  hover: .4, click: .45, back: .42, maximize: .5, error: .46, confirm: .48, glitch: .65, scroll: .34, drop: .44,
  shot: .55, ray: .5, thunder: .7, reload: .46, hit: .4, hurt: .58, buy: .5, round: .46, target: .6,
};
const bags = new WeakMap();
const warming = new WeakMap();
const failed = new Set();
let manifestPromise = null;

function loadManifest() {
  manifestPromise ??= fetch(new URL('./audio/kenney-audio.json', import.meta.url)).then(async response => {
    if (!response.ok) throw new Error('Kenney manifest unavailable');
    const body = await response.json();
    if (!Array.isArray(body?.files)) throw new Error('Kenney manifest unreadable');
    return body;
  }).catch(error => { manifestPromise = null; throw error; });
  return manifestPromise;
}

function decodeEntry(context, bag, entry) {
  if (!entry || failed.has(entry.id) || bag.has(entry.id)) return;
  if (!/^[a-z0-9-]+$/.test(entry.id) || !/^[A-Za-z0-9._-]+$/.test(entry.file ?? '')) { failed.add(entry.id); return; }
  const job = fetch(new URL('./audio/kenney/' + entry.file, import.meta.url)).then(response => {
    if (!response.ok) throw new Error('clip');
    return response.arrayBuffer();
  }).then(bytes => context.decodeAudioData(bytes.slice(0))).then(buffer => {
    bag.set(entry.id, buffer);
    return buffer;
  }).catch(() => { failed.add(entry.id); bag.delete(entry.id); return null; });
  bag.set(entry.id, job);
}

function warm(context) {
  let bag = bags.get(context);
  if (!bag) bags.set(context, bag = new Map());
  if (warming.get(context)) return bag;
  warming.set(context, true);
  loadManifest().then(body => { for (const entry of body.files) decodeEntry(context, bag, entry); }).catch(() => {});
  return bag;
}

// Returns true when a decoded clip started. False means the caller should
// play its own synth (the buffer is still loading, or the file failed).
export function playKenney(context, id, volume) {
  const clip = ALIAS[id] || id;
  if (!context || context.state === 'closed' || failed.has(clip)) return false;
  try {
    const bag = warm(context);
    const ready = bag.get(clip);
    if (!ready || typeof ready.then === 'function') return false;
    const source = context.createBufferSource(), gain = context.createGain();
    const level = Number.isFinite(volume) ? volume : (GAIN[clip] ?? .45);
    gain.gain.setValueAtTime(Math.min(1, Math.max(0, level)), context.currentTime);
    source.buffer = ready;
    source.connect(gain).connect(context.destination);
    source.start();
    return true;
  } catch {
    return false;
  }
}
