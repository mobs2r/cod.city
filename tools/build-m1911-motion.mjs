import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { findT5WeaponVariantDefs } from './analyze-host-weapon-structs.mjs';
import { readInlineWiiModel } from '../web/runtime/t5-assets.mjs';
import { findInlineWiiAnimations, resolveWiiAnimationStream } from '../web/runtime/wii-animation.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { createNativeAnimationBinder } from '../web/runtime/native-animation.mjs';
import { validateMotionPack } from '../web/game/viewmodel-motion.mjs';

// Build-time native sampling, not a second game runtime in the browser. Never
// synthesize missing bones/clips or infer firing cadence from animation length.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const folder = new URL('.runtime/customization/', root), hash = b => createHash('sha256').update(b).digest('hex');
const [compressed, pak, dol, rel, moduleBytes, wasmBytes] = await Promise.all([
  readFile(new URL('files/common_zombie.ff', host)), readFile(new URL('files/highanim.pak', host)),
  readFile(new URL('sys/main.dol', host)), readFile(new URL('files/wii_t5zombie_revf_rel.rel', host)),
  readFile(new URL('.runtime/animation-subset-wasm/animation-subset.mjs', root)), readFile(new URL('.runtime/animation-subset-wasm/animation-subset.wasm', root)),
]);
const zone = inflateSync(compressed.subarray(parseFastfileEnvelope(compressed).zlibOffset));
const strings = parseT5WiiZone(zone).scriptStrings, model = readInlineWiiModel(zone, 't5_weapon_1911_viewmodel_zm');
const boneNames = model.boneNames.map(i => strings[i]), weapon = findT5WeaponVariantDefs(zone).find(w => w.internalName === 'm1911_zm');
const animations = findInlineWiiAnimations(zone, strings).filter(a => a.name.startsWith('viewmodel_colt1911_sw_'));
if (!weapon || animations.length !== 22 || boneNames.length !== 10) throw Error('Original single-wield M1911 sources changed.');
const factory = (await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default;
const binder = createNativeAnimationBinder(await factory(), dol, rel), entries = readWiiPak(pak), floats = [], clips = [];
try {
  for (const animation of animations) {
    const { payload } = resolveWiiAnimationStream(pak, entries, animation), offset = floats.length;
    binder.bind(animation, payload);
    for (let frame = 0; frame <= animation.numFrames; frame++) {
      const pose = binder.sampleModel(model, zone, boneNames, frame / animation.numFrames);
      for (const bone of pose) floats.push(...bone.quaternion, ...bone.translation, bone.matrixScale);
    }
    clips.push({ name: animation.name, frames: animation.numFrames, samples: animation.numFrames + 1,
      framerate: animation.framerate, duration: 1 / animation.frequency, offset,
      notifies: animation.notifies.map(({ name, time }) => ({ name, time })), payloadSha256: hash(payload) });
  }
} finally { binder.dispose(); }
const binary = Buffer.alloc(floats.length * 4); floats.forEach((v, i) => binary.writeFloatLE(v, i * 4));
const manifest = { schema: 1, weapon: 'm1911_zm', model: model.name, boneNames,
  stride: 8, floatCount: floats.length, encoding: 'float32-le-global-model-space',
  sampling: 'retail-Wii-pose-evaluator-at-authored-frame-boundaries', browserInterpolation: 'quaternion-slerp-and-linear-translation',
  clips, variant: { clipSize: weapon.clipSize, timingMs: weapon.timingMs, adsZoomFov: weapon.adsZoomFov, bodySha256: weapon.bodySha256 },
  sources: { fastfile: hash(compressed), animationPak: hash(pak), dol: hash(dol), rel: hash(rel), nativeModule: hash(moduleBytes), nativeWasm: hash(wasmBytes) },
  data: { route: '/api/customization/files/m1911-motion-data', bytes: binary.length, sha256: hash(binary) },
  gameplayReady: false, pending: ['original hands weighted geometry/attachment', 'weapon firing cadence/damage/state parity', 'map, player and Zombies combat integration'],
};
validateMotionPack(manifest, new Float32Array(floats));
await mkdir(folder, { recursive: true });
await writeFile(new URL('m1911-motion-data.bin', folder), binary);
const json = JSON.stringify(manifest); await writeFile(new URL('m1911-motion.json', folder), json);
// Attach only to the actual matching prebuilt weapon, never a fallback mesh.
const catalog = JSON.parse(await readFile(new URL('catalog.json', folder), 'utf8'));
const entry = catalog.weapons.find(w => w.id === manifest.weapon && w.modelName === manifest.model);
if (!entry) throw Error('Build the original customization bundle first.');
entry.motion = { route: '/api/customization/files/m1911-motion', sha256: hash(json),
  dataRoute: manifest.data.route, dataSha256: manifest.data.sha256, bytes: manifest.data.bytes };
entry.animationReady = true; entry.animationScope = 'single-rigid-weapon-only-no-hands-or-combat';
await writeFile(new URL('catalog.json', folder), JSON.stringify(catalog, null, 2) + '\n');
console.log(JSON.stringify({ clips: clips.length, samples: clips.reduce((n, c) => n + c.samples, 0), bones: boneNames.length, bytes: binary.length, gameplayReady: false }));
