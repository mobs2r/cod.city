// Placeholder OpenGameArt melee, knife and surface impacts.
// Native disc banks still win. gun-audio.mjs, kino-audio.mjs and cue-sounds.mjs
// stay the synth and retail path. A clip that has not decoded yet stays silent.
// Credit: Still North Media (Ben Jaszczak, Brian Nelson) via OpenGameArt, CC0.
// Project: Illicit / cod.city.
import { classifySurface } from './surface-materials.mjs';

const bags = new WeakMap();
const warming = new WeakMap();
const lastPlayed = new WeakMap();
const failed = new Set();
let manifestPromise = null;

export const IMPACT_POOLS = Object.freeze({
  knife: Object.freeze(['knife_clash_1', 'knife_clash_2', 'knife_clash_3']),
  knifeWood: Object.freeze(['knife_hit_wood', 'chop_metal_on_wood_1', 'chop_metal_on_wood_2']),
  melee: Object.freeze(['melee_heavy_on_wood', 'chop_metal_on_wood_1', 'chop_metal_on_wood_2']),
  meleeMetal: Object.freeze(['melee_wood_on_metal', 'metal_knock', 'knife_clash_1']),
  metal: Object.freeze(['metal_clang_heavy_1', 'metal_clang_heavy_2', 'metal_clang_heavy_3', 'metal_clang_bright', 'metal_clang_mid', 'metal_knock']),
  wood: Object.freeze(['wood_clack_1', 'wood_clack_2', 'chop_metal_on_wood_1', 'chop_metal_on_wood_2', 'melee_heavy_on_wood']),
});

const SURFACE_ALIASES = Object.freeze({
  wood: Object.freeze(['bullet_impact_wood', 'fly_bullet_impact_wood']),
  bark: Object.freeze(['bullet_impact_wood', 'fly_bullet_impact_wood']),
  metal: Object.freeze(['bullet_impact_metal', 'fly_bullet_impact_metal']),
  'sheet-metal': Object.freeze(['bullet_impact_metal', 'fly_bullet_impact_metal']),
  glass: Object.freeze(['bullet_impact_metal', 'fly_bullet_impact_metal']),
});

function loadManifest() {
  manifestPromise ??= fetch(new URL('../audio/cc0-impacts.json', import.meta.url)).then(async response => {
    if (!response.ok) throw new Error('CC0 impact manifest unavailable');
    const body = await response.json();
    if (!Array.isArray(body?.files)) throw new Error('CC0 impact manifest unreadable');
    return body;
  }).catch(error => { manifestPromise = null; throw error; });
  return manifestPromise;
}

function decodeEntry(context, bag, entry) {
  if (!entry || failed.has(entry.id) || bag.has(entry.id)) return;
  if (!/^[a-z0-9_]+$/.test(entry.id) || !/^[A-Za-z0-9._-]+$/.test(entry.file ?? '')) { failed.add(entry.id); return; }
  const job = fetch(new URL('../audio/cc0-impacts/' + entry.file, import.meta.url)).then(response => {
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

let feelBullet = null;
export function setFeelBulletImpact(handler) {
  feelBullet = handler && typeof handler.play === 'function' ? handler : null;
}

function playClip(context, id, { local = true, position = null, volume = 0.5, destination = null, rate = 1 } = {}) {
  if (!context || context.state === 'closed' || failed.has(id)) return false;
  const now = context.currentTime;
  if (now - (lastPlayed.get(context) ?? -1) < 0.05) return false;
  try {
    const bag = warm(context);
    const ready = bag.get(id);
    if (!ready || typeof ready.then === 'function') return false;
    lastPlayed.set(context, now);
    const source = context.createBufferSource(), gain = context.createGain();
    gain.gain.setValueAtTime(volume, context.currentTime);
    source.buffer = ready;
    if (Number.isFinite(rate) && rate > 0 && rate !== 1) source.playbackRate.value = rate;
    const out = destination || context.destination;
    if (!local && position) {
      const panner = context.createPanner();
      panner.panningModel = 'equalpower';
      panner.distanceModel = 'inverse';
      panner.refDistance = 140;
      panner.maxDistance = 6000;
      panner.rolloffFactor = 1.15;
      const audio = [position[0], position[2], -position[1]];
      if (panner.positionX) { panner.positionX.value = audio[0]; panner.positionY.value = audio[1]; panner.positionZ.value = audio[2]; }
      else panner.setPosition(...audio);
      source.connect(gain).connect(panner).connect(out);
    } else source.connect(gain).connect(out);
    source.start();
    return true;
  } catch {
    return false;
  }
}

function surfaceKind(hit) {
  if (!hit) return '';
  if (typeof hit.surface === 'string' && hit.surface) return hit.surface;
  const text = `${hit.material || ''} ${hit.surfaceName || ''}`.toLowerCase();
  if (/water|ocean|puddle/.test(text)) return 'water';
  if (/wood|bark|plank|timber/.test(text)) return 'wood';
  if (/metal|steel|iron|grate/.test(text)) return 'metal';
  const classified = classifySurface(hit);
  return classified.kind === 'unknown' ? '' : classified.kind;
}

function pick(pool, random) {
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

export function strikeClipId({ melee = false, weapon = '', surface = '', actor = false, random = Math.random } = {}) {
  const knife = /knife|bowie/.test(String(weapon).toLowerCase());
  if (melee) {
    if (knife && (surface === 'wood' || surface === 'bark')) return pick(IMPACT_POOLS.knifeWood, random);
    if (knife && (surface === 'metal' || surface === 'sheet-metal')) return pick(IMPACT_POOLS.knife, random);
    if (knife) return pick(IMPACT_POOLS.knife, random);
    if (surface === 'metal' || surface === 'sheet-metal') return pick(IMPACT_POOLS.meleeMetal, random);
    return pick(IMPACT_POOLS.melee, random);
  }
  if (actor || surface === 'water' || surface === 'flesh') return null;
  if (surface === 'wood' || surface === 'bark') return pick(IMPACT_POOLS.wood, random);
  return pick(IMPACT_POOLS.metal, random);
}

function retailAlias(retailAudio, names) {
  return names.find(alias => alias && retailAudio?.has?.(alias)) || null;
}

export function cueCityStrike({ retailAudio, gunAudio, weapon = '', hit = null, sounds = null, melee = false } = {}) {
  const isMelee = melee || hit?.melee === true || hit?.mod === 'MOD_MELEE';
  const surface = surfaceKind(hit);
  const actor = !!hit?.actor;
  if (isMelee) {
    const alias = retailAlias(retailAudio, [sounds?.meleeSwipeSoundPlayer, sounds?.meleeImpactSoundPlayer]);
    if (alias) { retailAudio.play(alias, { position: hit?.point ?? null, volume: 0.55 }); feelBullet?.claim?.(hit); return 'retail'; }
  } else if (!actor) {
    const alias = retailAlias(retailAudio, SURFACE_ALIASES[surface] || SURFACE_ALIASES.metal);
    if (alias) { retailAudio.play(alias, { position: hit?.point ?? null, volume: 0.62 }); feelBullet?.claim?.(hit); return 'retail'; }
    if (feelBullet?.play?.(hit)) return 'feel';
  } else return 'silent';
  if (isMelee && !hit) return 'silent';
  const id = strikeClipId({ melee: isMelee, weapon: hit?.weapon || weapon, surface, actor });
  if (!id) return 'silent';
  const local = !hit?.point;
  if (playClip(gunAudio?.context, id, { local, position: local ? null : hit.point, volume: isMelee ? 0.55 : 0.42 })) { feelBullet?.claim?.(hit); return 'cc0'; }
  return 'silent';
}

export function playCityImpact(context, id, options) {
  return playClip(context, id, options);
}
