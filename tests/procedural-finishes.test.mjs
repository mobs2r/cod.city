import test from 'node:test';
import assert from 'node:assert/strict';
import { PROCEDURAL_FINISHES, proceduralFinish, proceduralFinishPixels } from '../web/procedural-finishes.mjs';
import { resolveWeaponCosmetic } from '../web/weapon-cosmetics.mjs';

test('every Omerta original finish is deterministic and visibly non-uniform', () => {
  assert.equal(PROCEDURAL_FINISHES.length, 22);
  for (const finish of PROCEDURAL_FINISHES) {
    const first = proceduralFinishPixels(finish, 16), second = proceduralFinishPixels(finish, 16);
    assert.deepEqual(first, second, finish.id);
    const colors = new Set(); for (let index = 0; index < first.length; index += 4) colors.add(`${first[index]},${first[index + 1]},${first[index + 2]}`);
    assert.ok(colors.size > 1, finish.id);
  }
});

test('equipped Omerta finish IDs resolve across canonical weapon variants', () => {
  const catalog = { weapons: [{ id: 'm1911_zm' }, { id: 'm1911_upgraded_zm' }], finishes: [{ id: 'standard', available: true }] };
  const result = resolveWeaponCosmetic(catalog, 'm1911_upgraded_zm', { weaponSkins: { m1911: 'city-fade' } });
  assert.equal(result.weapon.id, 'm1911_upgraded_zm');
  assert.equal(result.finish, proceduralFinish('city-fade'));
  assert.equal(result.finishId, 'city-fade');
});
