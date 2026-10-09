import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { T4_COLLISION_ADDRESSES, ZOMBIE_COLLISION_ADDRESSES } from '../web/runtime/native-collision-core.mjs';
import { T4_MAP_ENTS } from '../web/runtime/native-map-ents.mjs';
import { T4_XMODEL_LAYOUT, T5_XMODEL_LAYOUT } from '../web/runtime/native-xmodel.mjs';
import { T4_MATERIAL_LAYOUT, T5_MATERIAL_LAYOUT } from '../web/runtime/native-world.mjs';

// World at War Makin (RVYE52): collision, entities and bodies through WaW's
// own code, recorded by tools/verify-native-t4.mjs.
const record = await readFile(new URL('../build/native-t4-status.json', import.meta.url), 'utf8').then(JSON.parse).catch(() => null);

test('T4 collision uses the WaW ABI and layouts; Black Ops defaults are unchanged', () => {
  assert.equal(T4_COLLISION_ADDRESSES.abi, 't4');
  assert.equal(T4_COLLISION_ADDRESSES.boxTrace, 0x8098ffd4); assert.equal(T4_COLLISION_ADDRESSES.transformedBoxTrace, 0x809903c4); assert.equal(T4_COLLISION_ADDRESSES.loadMap, 0x8098890c);
  assert.deepEqual({ ...T4_COLLISION_ADDRESSES.mapLayout }, { bytes: 360, inUse: 4, subModels: 148 });
  assert.deepEqual({ ...T4_COLLISION_ADDRESSES.resultLayout }, { allSolid: 46, startSolid: 47 });
  assert.equal(T4_COLLISION_ADDRESSES.doubleSidedName, null, 'WaW has no doublesided_raycasts dvar');
  assert.equal(ZOMBIE_COLLISION_ADDRESSES.abi, undefined); assert.equal(ZOMBIE_COLLISION_ADDRESSES.mapLayout, undefined);
});

test('T4 MapEnts come from the clip map (+180) and the loose <level>/<level>.mapEnts file', () => {
  assert.equal(T4_MAP_ENTS.clipMapType, 12); assert.equal(T4_MAP_ENTS.field, 180); assert.equal(T4_MAP_ENTS.looseFile('mak'), 'mak/mak.mapEnts');
});

test('T4 model and material layouts differ from Black Ops only where WaW does', () => {
  assert.equal(T5_XMODEL_LAYOUT.surfaceStride, 84); assert.equal(T4_XMODEL_LAYOUT.surfaceStride, 76);
  assert.equal(T4_XMODEL_LAYOUT.gx.fraction, 9); assert.equal(T5_XMODEL_LAYOUT.gx.fraction, 8);
  assert.equal(T5_MATERIAL_LAYOUT.textureTable, 108); assert.equal(T4_MATERIAL_LAYOUT.textureTable, 84);
});

test('the verified Makin record: 5 zones, collision, 3090 entities and the WaW bodies', context => {
  if (!record) return context.skip('build/native-t4-status.json is not present in this checkout.');
  const mak = record.levels.mak;
  assert.equal(mak.status, 'zones-loaded'); assert.equal(mak.zones.length, 5); assert.equal(mak.gameplayReady, false);
  assert.equal(mak.collision.subModels, 204); assert.equal(mak.collision.entities, 3090);
  assert.ok(mak.collision.hull.fraction > 0 && mak.collision.hull.fraction < 1 && mak.collision.hull.normal[2] > .9 && !mak.collision.hull.startSolid, 'the player hull lands on Makin ground below info_player_start');
  for (const name of ['charw_usa_raider_1', 'charw_jap_impinf_body5_1']) {
    const body = mak.bodies[name];
    assert.ok(body && body.surfaces.some(s => s.kind === 'skinned'), `${name} reads through the original skin program`);
    assert.ok(body.surfaces.every(s => s.colorMap), `${name} binds its original color maps`);
  }
  for (const k of ['dol', 'rel', 'fst', 'module', 'wasm']) assert.match(record.executable[k].route, /^\/api\/slice\/files\/[a-z0-9-]+$/);
});
