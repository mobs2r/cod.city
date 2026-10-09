import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { findInlineWiiAnimations, resolveWiiAnimationStream } from '../web/runtime/wii-animation.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { readInlineWiiModel } from '../web/runtime/t5-assets.mjs';
import { createNativeAnimationBinder, NATIVE_ANIMATION_BIND, NATIVE_ANIMATION_SAMPLE, NATIVE_MODEL_POSE } from '../web/runtime/native-animation.mjs';
import factory from '../.runtime/animation-subset-wasm/animation-subset.mjs';

const host = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const [dol, rel, pak, module, wasm] = await Promise.all([
  readFile(new URL('sys/main.dol', host)), readFile(new URL('files/wii_t5zombie_revf_rel.rel', host)), readFile(new URL('files/highanim.pak', host)),
  readFile(new URL('../.runtime/animation-subset-wasm/animation-subset.mjs', import.meta.url)), readFile(new URL('../.runtime/animation-subset-wasm/animation-subset.wasm', import.meta.url)),
]);
const runtime = await factory(), binder = createNativeAnimationBinder(runtime, dol, rel), entries = readWiiPak(pak);
const tested = [], unsupported = [], sources = [];
let modelZone, modelStrings, m1911Reload;
try {
  for (const file of ['common_zombie.ff', 'zombie_theater.ff']) {
    const compressed = await readFile(new URL('files/' + file, host)), zone = inflateSync(compressed.subarray(12)), strings = parseT5WiiZone(zone).scriptStrings;
    sources.push({ file, sha256: hash(compressed) });
    if (file === 'common_zombie.ff') { modelZone = zone; modelStrings = strings; }
    for (const animation of findInlineWiiAnimations(zone, strings)) {
      let binding;
      try { binding = resolveWiiAnimationStream(pak, entries, animation); }
      catch (e) { unsupported.push({ file, name: animation.name, reason: e.message }); continue; }
      try {
        binder.bind(animation, binding.payload);
        for (const time of [0, .37, 1]) {
          const pose = binder.sample(time);
          assert.equal(pose.length, animation.numBones);
          for (const bone of pose) assert.ok([...bone.quaternion, ...bone.translation, bone.translationWeight].every(Number.isFinite));
        }
      } catch (e) { throw new Error(`${file}: ${animation.name}: ${e.message}`, { cause: e }); }
      tested.push({ file, name: animation.name, frames: animation.numFrames, bones: animation.numBones, streamHash: animation.streamHash, payloadSha256: hash(binding.payload) });
      if (animation.name === 'viewmodel_colt1911_sw_reload_zm') m1911Reload = { animation, payload: binding.payload };
    }
  }
  const model = readInlineWiiModel(modelZone, 't5_weapon_1911_viewmodel_zm'), names = model.boneNames.map(i => modelStrings[i]);
  const bind = binder.sampleModel(model, modelZone, names);
  let maxBindError = 0;
  for (const [i, bone] of bind.entries()) for (const [j, value] of [...bone.quaternion, ...bone.translation, bone.matrixScale].entries()) maxBindError = Math.max(maxBindError, Math.abs(value - model.bindPose[i][j]));
  assert.ok(maxBindError < .0002);
  binder.bind(m1911Reload.animation, m1911Reload.payload);
  const start = binder.sampleModel(model, modelZone, names, 0), middle = binder.sampleModel(model, modelZone, names, .5), magazine = names.indexOf('tag_clip');
  assert.notDeepEqual(start[magazine].translation, middle[magazine].translation);
  // Isolated native animation cost only, not a browser/game FPS benchmark.
  for (let i = 0; i < 30; i++) binder.sampleModel(model, modelZone, names, i / 30);
  const timings = [];
  for (let i = 0; i < 600; i++) { const before = performance.now(); binder.sampleModel(model, modelZone, names, (i % 100) / 100); timings.push(performance.now() - before); }
  timings.sort((a, b) => a - b);
  assert.equal(runtime._codtendo_get_exception(), 0);
  const report = {
    schemaVersion: 1, generatedAt: new Date().toISOString(), status: 'native-pose-and-single-model-hierarchy-verified', environment: 'Node WebAssembly, not browser visual QA', gameplayReady: false,
    hashes: { dol: hash(dol), rel: hash(rel), animationPak: hash(pak), module: hash(module), wasm: hash(wasm), nativeAdapter: hash(await readFile(new URL('../web/runtime/native-animation.mjs', import.meta.url))), modelDecoder: hash(await readFile(new URL('../web/runtime/t5-assets.mjs', import.meta.url))), animationDecoder: hash(await readFile(new URL('../web/runtime/wii-animation.mjs', import.meta.url))) }, sources,
    nativeEntries: { bind: NATIVE_ANIMATION_BIND, sample: NATIVE_ANIMATION_SAMPLE, model: NATIVE_MODEL_POSE },
    clipsVerified: tested.length, byteFrameClips: tested.filter(a => a.frames < 256).length, shortFrameClips: tested.filter(a => a.frames >= 256).length,
    m1911ClipsVerified: tested.filter(a => a.name.startsWith('viewmodel_colt1911')).length, samplesPerClip: 3,
    model: { name: model.name, bones: model.numBones, maxBindError, magazineMoves: true, standaloneModelOnly: true, handsAttachmentReady: false },
    isolatedAnimationTiming: { samples: timings.length, medianMilliseconds: timings[300], p95Milliseconds: timings[570], gameFpsMeasured: false },
    pending: ['DObj multi-model hands attachment and native weapon state machine', 'Root-motion/delta stream layouts', 'Map rendering and collision', 'Retail VM and Zombies server loop'],
  };
  await writeFile(new URL('../build/native-animation-status.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
  await writeFile(new URL('../.runtime/animation-subset-wasm/pose-verification.json', import.meta.url), JSON.stringify({ ...report, tested, unsupported }, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally { binder.dispose(); }
