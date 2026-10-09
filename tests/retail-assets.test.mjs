import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { findInlineWiiImages, readInlineWiiModel, findWiiWorldHeaders, findWiiSurfaceTable } from '../web/runtime/t5-assets.mjs';
import { decodeWiiStreamModel, decodeWiiStreamWorld, readWiiPak } from '../web/runtime/wii-stream-model.mjs';

async function localZone(context, stem) {
  try { return inflateSync((await readFile(new URL(`../.runtime/host/SC7E52/DATA/files/${stem}.ff`, import.meta.url))).subarray(12)); }
  catch (error) { if (error.code === 'ENOENT') { context.skip('User-supplied Wii source is not present.'); return null; } throw error; }
}
test('retail M1911 Wii skeletal records and texture are decoded without inventing geometry', async context => {
  const bytes = await localZone(context, 'common_zombie'); if (!bytes) return;
  const images = findInlineWiiImages(bytes); assert.equal(images.length, 374);
  // The previous power-of-two-only scan omitted both real 256x192 health layers.
  assert.deepEqual(images.filter(i => i.height === 192).map(i => [i.name, i.width, i.height, i.dataBytes]), [
    ['~overlay_low_health-rgb', 256, 192, 24576], ['~overlay_low_health-a', 256, 192, 49152],
  ]);
  const atlas = images.find(i => i.name === 'mtl_t5_weapon_m1911_c');
  assert.deepEqual([atlas.width, atlas.height, atlas.format, atlas.dataBytes], [64, 64, 14, 2816]);
  const model = readInlineWiiModel(bytes, 't5_weapon_1911_viewmodel_zm');
  assert.deepEqual([model.numBones, model.numRootBones, model.numSurfs, model.streamBytes], [10, 1, 5, 58656]);
  assert.equal(model.geometryStatus, 'streamed-payload-unresolved');
  assert.deepEqual(model.surfaces.map(s => s.vertexCount), [1842, 299, 1027, 206, 75]);
  assert.equal(readInlineWiiModel(bytes, 't5_weapon_1911_world_zm').numBones, 7);
});
test('original GfxSurface tables preserve material handles and distinguish inline from streamed geometry', async context => {
  for (const [stem, offset, inline] of [['zombie_theater', 5573863, 1472], ['mp_nuked', 4116550, 1708]]) {
    const bytes = await localZone(context, stem); if (!bytes) return;
    const world = findWiiWorldHeaders(bytes)[0], table = findWiiSurfaceTable(bytes, world);
    assert.equal(table.headerOffset, offset); assert.equal(table.recordBytes, 64);
    assert.equal(table.surfaces.length, world.surfaces);
    assert.equal(table.surfaces.filter(s => s.arraysPointer).length, inline);
    assert.equal(table.materialBindingReady, false);
    for (const s of table.surfaces) assert.ok(s.bounds.slice(0, 3).every((n, k) => n <= s.bounds[k + 3]));
  }
});
test('retail map GX streams decode real coordinates and UVs without claiming cell or material binding', async context => {
  for (const [stem, expectedWorldSurfaces, records] of [['zombie_theater', 6040, 17696], ['mp_nuked', 2283, 575]]) {
    const bytes = await localZone(context, stem); if (!bytes) return;
    const pak = await readFile(new URL(`../.runtime/host/SC7E52/DATA/files/${stem}.pak`, import.meta.url));
    const stream = decodeWiiStreamWorld(pak, expectedWorldSurfaces);
    assert.equal(stream.surfaces.length, records);
    assert.equal(stream.complete, false); assert.equal(stream.worldSurfaceBindingReady, false);
    assert.equal(stream.materialBindingReady, false);
    for (const surface of stream.surfaces) {
      assert.equal(surface.positions.length, surface.triangleCount * 9);
      assert.ok(surface.positions.every(Number.isFinite));
      assert.equal(surface.surfaceId, undefined, 'Stream-local IDs must not be treated as material-table IDs.');
      assert.ok(Number.isInteger(surface.streamSurfaceId));
    }
    if (stem === 'zombie_theater') assert.ok(stream.distinctStreamIds < stream.surfaces.length, 'Repeated cell records must not be silently discarded.');
  }
});
test('M1911 PAK geometry resolves 70 fixups and matches all five retail surface triangle counts', async context => {
  const bytes = await localZone(context, 'common_zombie'); if (!bytes) return;
  const pak = await readFile(new URL('../.runtime/host/SC7E52/DATA/files/common_zombie.pak', import.meta.url));
  const model = readInlineWiiModel(bytes, 't5_weapon_1911_viewmodel_zm');
  const stream = decodeWiiStreamModel(pak, model);
  assert.equal(readWiiPak(pak).length, 64);
  assert.equal(stream.entry.index, 59); assert.equal(stream.relocations, 70);
  assert.deepEqual(stream.surfaces.map(s => s.triangleCount), [1764, 193, 857, 190, 55]);
  assert.deepEqual(stream.surfaces.map(s => s.boneIndex), [0, 8, 1, 2, 4]);
  assert.equal(stream.nameHashResolved, true);
  assert.equal(stream.entry.key, 4143177739);
  for (const surface of stream.surfaces) {
    assert.equal(surface.positions.length, surface.triangleCount * 9);
    assert.equal(surface.normals.length, surface.positions.length);
    assert.equal(surface.uvs.length, surface.triangleCount * 6);
    assert.ok([...surface.positions].every(Number.isFinite));
  }
  const corrupt = Buffer.from(pak); corrupt.writeUInt32BE(0, stream.entry.offset + 8);
  assert.throws(() => decodeWiiStreamModel(corrupt, model), /found 0/);
  const wrongName = { ...model, name: 'not_the_m1911' };
  assert.throws(() => decodeWiiStreamModel(pak, wrongName), /found 0/);
});
test('retail Wii map header candidates and inline images remain separate from rendered-world readiness', async context => {
  for (const [stem, images, surfaces, h] of [['zombie_theater', 309, 6040, 3151116], ['mp_nuked', 254, 2283, 2161590]]) {
    const bytes = await localZone(context, stem); if (!bytes) return;
    assert.equal(findInlineWiiImages(bytes).length, images);
    const worlds = findWiiWorldHeaders(bytes); assert.equal(worlds.length, 1);
    assert.equal(worlds[0].headerOffset, h); assert.equal(worlds[0].surfaces, surfaces);
    assert.equal(worlds[0].status, 'header-candidate-not-rendered');
  }
});
