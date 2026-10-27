// Placeholder OpenGameArt shots and reloads. Native disc banks still win.
// gun-audio.mjs, kino-audio.mjs and cue-sounds.mjs stay the synth and retail path.
// A clip that has not decoded yet falls through to the synthesized shot.
// Project: Illicit / cod.city.
import { cueGunshot, cueReload, gunClass, isSuppressed } from './gun-audio.mjs';
import { noteGunTail } from './feel-audio.mjs';

const bags = new WeakMap();
const warming = new WeakMap();
const failed = new Set();
let manifestPromise = null;

function loadManifest() {
  manifestPromise ??= fetch(new URL('../audio/cc0-guns.json', import.meta.url)).then(async response => {
    if (!response.ok) throw new Error('CC0 gun manifest unavailable');
    const body = await response.json();
    if (!Array.isArray(body?.files)) throw new Error('CC0 gun manifest unreadable');
    return body;
  }).catch(error => { manifestPromise = null; throw error; });
  return manifestPromise;
}

function decodeEntry(context, bag, entry) {
  if (!entry || failed.has(entry.id) || bag.has(entry.id)) return;
  if (!/^[a-z0-9_]+$/.test(entry.id) || !/^[A-Za-z0-9._-]+$/.test(entry.file ?? '')) { failed.add(entry.id); return; }
  const job = fetch(new URL('../audio/cc0-guns/' + entry.file, import.meta.url)).then(response => {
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

function playClip(context, id, { local = true, position = null, volume = 0.7 } = {}) {
  if (!context || context.state === 'closed' || failed.has(id)) return false;
  try {
    const bag = warm(context);
    const ready = bag.get(id);
    if (!ready || typeof ready.then === 'function') return false;
    const source = context.createBufferSource(), gain = context.createGain();
    gain.gain.setValueAtTime(volume, context.currentTime);
    source.buffer = ready;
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
      source.connect(gain).connect(panner).connect(context.destination);
    } else source.connect(gain).connect(context.destination);
    source.start();
    return true;
  } catch {
    return false;
  }
}

export function cc0ShotId(weapon = '', { distant = false, suppressed = false } = {}) {
  const id = String(weapon).toLowerCase();
  if (suppressed || isSuppressed(id)) return null;
  if (/ray_gun|thundergun|crossbow/.test(id) || gunClass(id) === 'special') return null;
  if (/1911/.test(id)) return 'shot_pistol_1911';
  if (/ppq|walther/.test(id)) return 'shot_pistol_9mm_ppq';
  if (/bersa|380/.test(id)) return 'shot_pistol_380_bersa';
  if (/ruger/.test(id)) return 'shot_pistol_22_ruger';
  if (/singlesix/.test(id)) return 'shot_revolver_22_singlesix';
  if (/python|357|revolver/.test(id)) return 'shot_revolver_38_sw642';
  if (/ppsh/.test(id)) return 'shot_smg_ppsh';
  if (/m45|swedish|carl/.test(id)) return 'shot_smg_m45';
  if (gunClass(id) === 'smg') return 'shot_smg_m45';
  if (/sks/.test(id)) return 'shot_rifle_sks';
  if (/mosin/.test(id)) return 'shot_rifle_bolt_mosin';
  if (/marlin|lever/.test(id)) return 'shot_rifle_lever_marlin';
  if (/blackout|savage|300/.test(id)) return 'shot_rifle_300blk_savage';
  if (/tikka/.test(id)) return 'shot_rifle_bolt_tikka';
  if (/model.?12|olympia|trench|stakeout/.test(id)) return 'shot_shotgun_pump_model12';
  const kind = gunClass(id);
  if (kind === 'shotgun') return 'shot_shotgun_pump_nova';
  if (kind === 'pistol') return 'shot_pistol_1911';
  if (kind === 'sniper') return 'shot_rifle_bolt_mosin';
  if (/ak47|ak74/.test(id) || kind === 'lmg') return distant ? 'shot_rifle_ar15_distant' : 'shot_rifle_ak47';
  if (distant && (kind === 'rifle' || kind === 'lmg')) return 'shot_rifle_ar15_distant';
  return 'shot_rifle_ar15';
}

export function cc0ReloadId(weapon = '') {
  const kind = gunClass(weapon);
  if (kind === 'special') return null;
  if (kind === 'shotgun') return 'shotgun_pump_cock';
  if (kind === 'rifle' || kind === 'smg' || kind === 'lmg') return 'reload_rifle_assault';
  return 'reload_gun';
}

export function cueCityGunshot(args = {}) {
  let played;
  if (args.alias && args.retailAudio?.has?.(args.alias)) played = cueGunshot(args);
  else {
    const id = cc0ShotId(args.weapon, { distant: args.distant === true, suppressed: args.suppressed });
    const local = args.local !== false;
    played = id && playClip(args.gunAudio?.context, id, { local, position: local ? null : args.position, volume: local ? 0.7 : 0.45 }) ? 'cc0' : cueGunshot(args);
  }
  if (!args.suppressed && !isSuppressed(args.weapon)) noteGunTail(args);
  return played;
}

export function cueCityReload(args = {}) {
  if (args.alias && args.retailAudio?.has?.(args.alias)) return cueReload(args);
  const id = cc0ReloadId(args.weapon);
  if (id && playClip(args.gunAudio?.context, id, { local: true, volume: 0.5 })) return 'cc0';
  return cueReload(args);
}
