import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLoadoutPreview, lockerPreviewSelection, DEFAULT_PREVIEW_MODEL } from '../web/loadout-preview-state.mjs';
import { capePoint, fitCapePoint, CAPE_COLORS } from '../web/loadout-cape.mjs';
const hooded = { id: DEFAULT_PREVIEW_MODEL }, tactical = { id: 'c_rus_spet_mp_body_standard' };
const catalog = { players: [hooded, tactical], weapons: [{ id: 'm1911_zm' }, { id: 'g11_lps_zm' }, { id: 'ray_gun_zm' }, { id: 'ithaca_zm' }, { id: 'mp5k_zm' }], finishes: [{ id: 'standard' }, { id: 'camo_gold', available: true }, { id: 'solid_camo_ice', available: true }] };
test('empty loadout uses the hooded CIA and a real held stock weapon', () => {
  const result = resolveLoadoutPreview(catalog);
  assert.equal(result.entry, hooded); assert.equal(result.weapon.id, 'm1911_zm'); assert.equal(result.finish.id, 'standard');
});
test('all canonical aliases resolve and equipped finishes and glove donors survive', () => {
  for (const [id, actual] of [['g11','g11_lps_zm'], ['raygun','ray_gun_zm'], ['stakeout','ithaca_zm']]) {
    const r = resolveLoadoutPreview(catalog, { weapon:id, finish:'camo_gold', gloves:tactical.id });
    assert.equal(r.weapon.id, actual); assert.equal(r.finish.id, 'camo_gold'); assert.equal(r.gloves, tactical);
  }
  assert.equal(resolveLoadoutPreview(catalog, { finish:'ice' }).finish.id, 'solid_camo_ice');
  assert.equal(resolveLoadoutPreview(catalog, { finish:'city-fade' }).finish.procedural, true);
  for (const invalid of [{ weapon:'missing' }, { model:'missing' }, { gloves:'missing' }, { finish:'missing' }]) assert.throws(() => resolveLoadoutPreview(catalog, invalid), /not available/);
});
test('locker projection reflects only the selected weapon and remote equipped cosmetics', () => {
  const locker = { customization:{model:tactical.id,gloves:hooded.id,cape:{style:'crimson'},weaponSkins:{m1911:'camo_gold',mp5k:'city-fade'}},weapons:[{id:'m1911',skin:{finish:'camo_gold'}},{id:'mp5k',skin:{finish:'city-fade'}}] };
  const original = JSON.stringify(locker), state = lockerPreviewSelection(locker, 'mp5k_zm');
  assert.deepEqual(state, {model:tactical.id,gloves:hooded.id,cape:'crimson',weapon:'mp5k',finish:'city-fade'});
  assert.equal(JSON.stringify(locker), original);
  locker.weapons[1].skin = null; locker.customization.weaponSkins.mp5k = 'standard';
  assert.equal(lockerPreviewSelection(locker, 'mp5k').finish, 'standard');
});
test('cape hangs behind the character with fixed shoulders, not through the torso', () => {
  assert.equal(Object.keys(CAPE_COLORS).length, 8);
  for (const col of [0,.25,.5,.75,1]) for (const row of [0,.25,.5,.75,1]) {
    const point = capePoint(col, row, 1);
    assert.ok(point[0] <= -5); assert.ok(point.every(Number.isFinite));
    assert.ok(point[2] >= 21 && point[2] <= 59.5);
  }
  assert.deepEqual(capePoint(0,0,0),capePoint(0,0,100));
  assert.notDeepEqual(capePoint(.5,1,0),capePoint(.5,1,1));
  assert.equal(capePoint(.5,0)[2],59.5);
  const point = [-10,4,40];
  assert.deepEqual(fitCapePoint(point,[{positions:[-15,4,40,2,4,40,-100,50,40]}]),[-15.8,4,40]);
  assert.deepEqual(point,[-10,4,40]);
});
