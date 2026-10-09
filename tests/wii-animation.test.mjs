import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { parseT5WiiZone } from '../tools/analyze-t5-zones.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { findInlineWiiAnimations, wiiPakNameHash, resolveWiiAnimationStream, readWiiAnimationStreamLayout } from '../web/runtime/wii-animation.mjs';
import { createNativeAnimationBinder } from '../web/runtime/native-animation.mjs';
import { readInlineWiiModel } from '../web/runtime/t5-assets.mjs';

async function fixtures(context) {
  const directory = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
  try {
    const zone = inflateSync((await readFile(new URL('files/common_zombie.ff', directory))).subarray(12));
    const pak = await readFile(new URL('files/highanim.pak', directory));
    return { zone, pak, entries: readWiiPak(pak), animations: findInlineWiiAnimations(zone, parseT5WiiZone(zone).scriptStrings), directory };
  } catch (e) { if (e.code === 'ENOENT') { context.skip('Local retail Wii fixtures are unavailable.'); return null; } throw e; }
}

test('retail PAK filename hash uses the Wii algorithm and .ahi suffix', () => {
  assert.equal(wiiPakNameHash('viewmodel_colt1911_sw_reload_zm.ahi'), 0xf45ee735);
  assert.equal(wiiPakNameHash('VIEWMODEL_COLT1911_SW_RELOAD_ZM.AHI'), 0xf45ee735);
  assert.throws(() => wiiPakNameHash('bad\0name'), /ASCII/);
});

test('M1911 animations bind by exact name hash, preserving reload sound/rumble events', async context => {
  const f = await fixtures(context); if (!f) return;
  const m1911 = f.animations.filter(a => a.name.startsWith('viewmodel_colt1911'));
  assert.equal(m1911.length, 41);
  for (const animation of m1911) {
    const resolved = resolveWiiAnimationStream(f.pak, f.entries, animation);
    assert.equal(resolved.entry.key, animation.streamHash);
    assert.equal(resolved.boneNames.length, animation.boneNames.length);
    assert.deepEqual(new Set(resolved.boneNames), new Set(animation.boneNames));
  }
  const reload = m1911.find(a => a.name === 'viewmodel_colt1911_sw_reload_zm');
  assert.equal(reload.numFrames, 45); assert.equal(reload.framerate, 30);
  assert.equal(reload.notifyCount, 8);
  assert.ok(reload.notifies.some(n => n.name === 'sndnt#fly_colt45_mag_in' && Math.abs(n.time - .6) < .001));
  const { payload } = resolveWiiAnimationStream(f.pak, f.entries, reload);
  assert.throws(() => readWiiAnimationStreamLayout(payload.subarray(0, 250)), /Truncated/);
  const bad = Buffer.from(payload); bad.writeUInt32BE(4, 20);
  assert.throws(() => readWiiAnimationStreamLayout(bad), /delta/);
  assert.throws(() => resolveWiiAnimationStream(f.pak, f.entries, { ...reload, streamHash: 0 }), /exact PAK/);
});

test('translated retail Wii XAnim stream binder runs against all 41 M1911 payloads', async context => {
  const f = await fixtures(context); if (!f) return;
  let factory;
  try { factory = (await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default; }
  catch (e) { if (e.code === 'ERR_MODULE_NOT_FOUND') { context.skip('Build the local animation subset first.'); return; } throw e; }
  const runtime = await factory();
  const binder = createNativeAnimationBinder(runtime, await readFile(new URL('sys/main.dol', f.directory)), await readFile(new URL('files/wii_t5zombie_revf_rel.rel', f.directory)));
  const animations = f.animations.filter(a => a.name.startsWith('viewmodel_colt1911'));
  try {
    for (const animation of animations) {
      const { payload } = resolveWiiAnimationStream(f.pak, f.entries, animation);
      const before = Buffer.from(payload), bound = binder.bind(animation, payload);
      assert.equal(bound.status, 'retail-stream-bound-not-pose-sampled');
      assert.deepEqual(payload, before); // never mutate the source PAK
      const h = binder.memory.view(bound.address, 108);
      assert.equal(new DataView(h.buffer, h.byteOffset, h.length).getUint16(18), animation.numFrames);
      const notes = binder.memory.view(bound.notifyAddress, animation.notifyCount * 8);
      const v = new DataView(notes.buffer, notes.byteOffset, notes.length);
      animation.notifies.forEach((n, i) => { assert.equal(v.getUint16(i * 8), n.id); assert.ok(Math.abs(v.getFloat32(i * 8 + 4) - n.time) < .000001); });
    }
    assert.equal(runtime._codtendo_get_exception(), 0);
    assert.ok(runtime._codtendo_get_dispatch_count() >= animations.length);
  } finally { binder.dispose(); }
  assert.throws(() => binder.bind(animations[0], new Uint8Array()), /disposed/);
});

test('translated retail Wii pose samplers evaluate all M1911 clips without replacing their animation math', async context => {
  const f = await fixtures(context); if (!f) return;
  let factory;
  try { factory = (await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default; }
  catch (e) { if (e.code === 'ERR_MODULE_NOT_FOUND') { context.skip('Build the local animation subset first.'); return; } throw e; }
  const runtime = await factory();
  const binder = createNativeAnimationBinder(runtime, await readFile(new URL('sys/main.dol', f.directory)), await readFile(new URL('files/wii_t5zombie_revf_rel.rel', f.directory)));
  try {
    for (const animation of f.animations.filter(a => a.name.startsWith('viewmodel_colt1911'))) {
      const { payload } = resolveWiiAnimationStream(f.pak, f.entries, animation);
      binder.bind(animation, payload);
      const poses = [0, .25, .5, .75, 1].map(t => binder.sample(t));
      for (const [frame, pose] of poses.entries()) for (const bone of pose) {
        assert.ok([...bone.quaternion, ...bone.translation, bone.translationWeight].every(Number.isFinite), `${animation.name}: non-finite pose`);
        const length = Math.hypot(...bone.quaternion);
        // The retail accumulator linearly interpolates rotations; DObj's
        // later normalization/hierarchy pass is not part of this sampler.
        assert.ok(frame === 0 || frame === 4 ? Math.abs(length - 1) < .02 : length > .1 && length < 1.02, `${animation.name}: quaternion ${bone.quaternion}`);
        assert.ok(Math.abs(bone.translationWeight - 1) < .00001, `${animation.name}: translation weight`);
      }
      assert.equal(poses[0].length, animation.boneIds.length);
      if (animation.name === 'viewmodel_colt1911_sw_reload_zm') assert.notDeepEqual(poses[0], poses[2], 'Retail reload must move bones.');
    }
    assert.equal(runtime._codtendo_get_exception(), 0);
  } finally { binder.dispose(); }
});

test('native Wii skeleton hierarchy reproduces the original M1911 bind matrices and moves its magazine', async context => {
  const f = await fixtures(context); if (!f) return;
  let factory;
  try { factory = (await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default; }
  catch (e) { if (e.code === 'ERR_MODULE_NOT_FOUND') { context.skip('Build the local animation subset first.'); return; } throw e; }
  const runtime = await factory();
  const binder = createNativeAnimationBinder(runtime, await readFile(new URL('sys/main.dol', f.directory)), await readFile(new URL('files/wii_t5zombie_revf_rel.rel', f.directory)));
  try {
    const model = readInlineWiiModel(f.zone, 't5_weapon_1911_viewmodel_zm'), strings = parseT5WiiZone(f.zone).scriptStrings;
    const names = model.boneNames.map(id => strings[id]);
    const bind = binder.sampleModel(model, f.zone, names);
    for (const [i, bone] of bind.entries()) {
      const values = [...bone.quaternion, ...bone.translation, bone.matrixScale];
      values.forEach((value, j) => assert.ok(Math.abs(value - model.bindPose[i][j]) < .0002, `${names[i]} component ${j}: ${value} vs ${model.bindPose[i][j]}`));
    }
    const reload = f.animations.find(a => a.name === 'viewmodel_colt1911_sw_reload_zm');
    binder.bind(reload, resolveWiiAnimationStream(f.pak, f.entries, reload).payload);
    const start = binder.sampleModel(model, f.zone, names, 0), middle = binder.sampleModel(model, f.zone, names, .5);
    const clip = names.indexOf('tag_clip');
    assert.notDeepEqual(start[clip].translation, middle[clip].translation, 'The magazine must move under the original reload.');
    for (const pose of [start, middle]) for (const bone of pose) {
      assert.ok([...bone.quaternion, ...bone.translation, bone.matrixScale].every(Number.isFinite));
      assert.ok(Math.abs(bone.matrixScale * bone.quaternion.reduce((s, x) => s + x * x, 0) - 2) < .0001, 'Native matrix scale is 2 / quaternion length squared.');
    }
    assert.throws(() => binder.sampleModel({ ...model, parents: [99, ...model.parents.slice(1)] }, f.zone, names), /parent/);
    for (const animation of f.animations.filter(a => a.name.startsWith('viewmodel_colt1911'))) {
      binder.bind(animation, resolveWiiAnimationStream(f.pak, f.entries, animation).payload);
      for (const time of [0, .37, .91, 1]) for (const bone of binder.sampleModel(model, f.zone, names, time)) assert.ok([...bone.quaternion, ...bone.translation, bone.matrixScale].every(Number.isFinite), animation.name);
    }
  } finally { binder.dispose(); }
});
