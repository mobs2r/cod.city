import test from 'node:test';
import assert from 'node:assert/strict';
import { PROCEDURAL_FINISHES, proceduralFinish, proceduralFinishPixels } from '../web/procedural-finishes.mjs';
import { resolveWeaponCosmetic } from '../web/weapon-cosmetics.mjs';
import { mergeLockerCustomization } from '../web/customization.mjs';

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

test('Omerta equip and unequip replace stale retail variants without losing local accessories', () => {
  const catalog = { weapons: [{ id: 'm1911_zm' }, { id: 'm1911_upgraded_zm' }], finishes: [{ id: 'standard', available: true }] };
  const current = { weapon: 'm1911_zm', weaponSkins: { m1911_zm: 'city-gilded', m1911_upgraded_zm: 'city-glitch', mp40_zm: 'city-fade' }, accessories: { helmet: false }, tint: '#abcdef', playercard: { clan: 'TEST' } };
  const equipped = mergeLockerCustomization(current, { weaponSkins: { m1911: 'city-rose-quartz' } }, '2iLL');
  for (const id of ['m1911_zm', 'm1911_upgraded_zm']) assert.equal(resolveWeaponCosmetic(catalog, id, equipped).finishId, 'city-rose-quartz');
  assert.equal(equipped.accessories.helmet, false); assert.equal(equipped.tint, '#abcdef'); assert.equal(equipped.playercard.clan, 'TEST');
  const removed = mergeLockerCustomization(equipped, { weaponSkins: { m1911: 'standard' } });
  for (const id of ['m1911_zm', 'm1911_upgraded_zm']) assert.equal(resolveWeaponCosmetic(catalog, id, removed).finishId, 'standard');
  assert.equal(removed.weaponSkins.mp40_zm, 'city-fade'); assert.equal(removed.skin, 'standard');
});
