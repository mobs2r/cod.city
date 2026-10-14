import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { readInlineWiiModel } from '../web/runtime/t5-assets.mjs';
import { findInlineWiiAnimations, resolveWiiAnimationStream } from '../web/runtime/wii-animation.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { createNativeAnimationBinder } from '../web/runtime/native-animation.mjs';

// Export the original arm tracks alongside each weapon's existing motion.
// Outputs remain in the user's private asset pack, never in the Git repository.
const root = new URL('../', import.meta.url), folder = new URL('.runtime/customization/', root);
const host = new URL('.runtime/host/SC7E52/DATA/', root), hash = b => createHash('sha256').update(b).digest('hex');
const c = await readFile(new URL('files/common_zombie.ff', host));
const zone = inflateSync(c.subarray(parseFastfileEnvelope(c).zlibOffset)), strings = parseT5WiiZone(zone).scriptStrings;
const model = readInlineWiiModel(zone, 'viewhands_usmc'), boneNames = model.boneNames.map(i => strings[i]);
const animations = new Map(findInlineWiiAnimations(zone, strings).map(a => [a.name, a]));
const pak = await readFile(new URL('files/highanim.pak', host)), entries = readWiiPak(pak);
const factory = (await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default;
const binder = createNativeAnimationBinder(await factory(), await readFile(new URL('sys/main.dol', host)), await readFile(new URL('files/wii_t5zombie_revf_rel.rel', host)));
const catalog = JSON.parse(await readFile(new URL('catalog.json', folder))), wanted = process.argv.slice(2);
try {
  const bind = model.bindPose.map(b => b.slice(0, 7));
  for (const w of catalog.weapons.filter(w => w.motion && (!wanted.length || wanted.includes(w.id)))) {
    const weapon = JSON.parse(await readFile(new URL(w.motion.route.split('/').at(-1) + '.json', folder)));
    const floats = [], clips = []; let unsupported = false;
    for (const clip of weapon.clips) {
      const animation = animations.get(clip.name);
      if (!animation) { unsupported = true; break; }
      const { payload } = resolveWiiAnimationStream(pak, entries, animation); binder.bind(animation, payload);
      const offset = floats.length;
      for (let frame = 0; frame <= clip.frames; frame++) {
        for (const b of binder.sampleModel(model, zone, boneNames, clip.frames ? frame / clip.frames : 1)) floats.push(...b.quaternion, ...b.translation, b.matrixScale);
      }
      clips.push({ ...clip, offset });
    }
    if (unsupported || floats.length > 1000000) { console.log('Pending hand tracks:', w.id); continue; }
    const bytes = Buffer.alloc(floats.length * 4); floats.forEach((n, i) => bytes.writeFloatLE(n, i * 4));
    const id = 'viewhands-' + w.id, dataId = id + '-data';
    const pack = { ...weapon, model: model.name, boneNames, bind, clips, floatCount: floats.length,
      data: { route: '/api/customization/files/' + dataId, sha256: hash(bytes), bytes: bytes.length } };
    const json = JSON.stringify(pack);
    await writeFile(new URL(id + '.json', folder), json); await writeFile(new URL(dataId + '.bin', folder), bytes);
    w.handMotion = { route: '/api/customization/files/' + id, sha256: hash(json), dataRoute: pack.data.route, dataSha256: pack.data.sha256, bytes: bytes.length };
    console.log('Original hand motion:', w.id, clips.length, 'clips');
  }
  await writeFile(new URL('catalog.json', folder), JSON.stringify(catalog, null, 2) + '\n');
} finally { binder.dispose(); }
