import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLoadoutPreview, lockerPreviewSelection, DEFAULT_PREVIEW_MODEL } from '../web/loadout-preview-state.mjs';
import { capePoint, capeDeformation, clothWeaveData, fitCapePoint, fitCapeGrid, CAPE_COLORS } from '../web/loadout-cape.mjs';
const hooded = { id: DEFAULT_PREVIEW_MODEL }, tactical = { id: 'c_rus_spet_mp_body_standard' };
const catalog = { players: [hooded, tactical], weapons: [{ id: 'm1911_zm' }, { id: 'g11_lps_zm' }, { id: 'ray_gun_zm' }, { id: 'ithaca_zm' }, { id: 'mp5k_zm' }], finishes: [{ id: 'standard' }, { id: 'camo_gold', available: true }, { id: 'solid_camo_ice', available: true }] };
test('empty loadout uses the hooded CIA and a real held stock weapon', () => {
  const result = resolveLoadoutPreview(catalog);
  assert.equal(result.entry, hooded); assert.equal(result.weapon.id, 'm1911_zm'); assert.equal(result.finish.id, 'standard');
  assert.equal(resolveLoadoutPreview(catalog,{model:tactical.id}).entry,hooded,'legacy body selections cannot remove the shared hood');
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
  assert.deepEqual(state, {model:hooded.id,head:tactical.id,hood:'true',gloves:hooded.id,cape:'crimson',weapon:'mp5k',finish:'city-fade'});
  assert.equal(JSON.stringify(locker), original);
  locker.weapons[1].skin = null; locker.customization.weaponSkins.mp5k = 'standard';
  assert.equal(lockerPreviewSelection(locker, 'mp5k').finish, 'standard');
});
test('cape hangs behind the character with fixed shoulders, not through the torso', () => {
  assert.equal(Object.keys(CAPE_COLORS).length, 9);
  for (const col of [0,.25,.5,.75,1]) for (const row of [0,.25,.5,.75,1]) {
    const point = capePoint(col, row, 1);
    assert.ok(point[0] <= -5); assert.ok(point.every(Number.isFinite));
    assert.ok(point[2] >= 20.4 && point[2] <= 59.5);
  }
  assert.deepEqual(capePoint(0,0,0),capePoint(0,0,100));
  assert.notDeepEqual(capePoint(.5,1,0),capePoint(.5,1,1));
  assert.equal(capePoint(.5,0)[2],59.5);
  const point = [-10,4,40];
  assert.deepEqual(fitCapePoint(point,[{positions:[-15,4,40,2,4,40,-100,50,40]}]),[-15.8,4,40]);
  assert.deepEqual(point,[-10,4,40]);
});

test('locker iframe carries bounded appearance fields but no account data',()=>{
 const state=lockerPreviewSelection({customization:{head:tactical.id,hood:false,tint:'#123456',accessoryColors:{pants:{tint:'#abcdef'}},accountSecret:'not-an-appearance',weaponSkins:{m1911:'standard'}}});
 const a=JSON.parse(state.appearance);assert.equal(a.tint,'#123456');assert.equal(a.accessoryColors.pants.tint,'#abcdef');assert.equal(state.hood,'true');assert.doesNotMatch(state.appearance,/accountSecret|not-an-appearance|weaponSkins/);
});

test('cloth folds and motion remain subtle and the collar stays pinned', () => {
  for (const u of [0,.25,.5,.75,1]) {
    assert.deepEqual(capeDeformation(u,0,0),capeDeformation(u,0,100));
    for (let t = 0; t < 20; t += .25) {
      const p = capeDeformation(u,1,t);
      assert.ok(p[0] <= 0 && p[0] >= -2.4); assert.ok(Math.abs(p[1]) < .4); assert.ok(Math.abs(p[2]) <= .16);
    }
  }
  assert.ok(capePoint(0,1)[2] > capePoint(.5,1)[2], 'hem corners are rounded rather than rectangular');
  const data = clothWeaveData(); assert.equal(data.length,64*64*4); assert.deepEqual(data,clothWeaveData());
  const values = new Set();
  for (let i = 0; i < data.length; i += 4) { assert.equal(data[i+3],255); assert.ok(data[i] >= 200 && data[i] <= 255); values.add(data[i]); }
  assert.ok(values.size > 20,'woven threads have subtle variation, not a flat color');
});

test('cape shoulder yoke is flat across the full width and cannot ripple with the head', () => {
  const surfaces = [{positions:[-17,-10,59.5,-12,0,59.5,-15,10,59.5,-18,-3,54]}];
  const grid = fitCapeGrid(surfaces);
  for(let r=0;r<=4;r++){
    const row=grid.slice(r*25,(r+1)*25);
    assert.equal(new Set(row.map(p=>p[0])).size,1,'no per-vertex shoulder bumps');
    assert.equal(new Set(row.map(p=>p[2])).size,1,'straight top and upper seams');
  }
  assert.ok(grid.slice(0,25).every(p=>p[0] <= -14.7),'narrow collar clears the body at its actual width, not an invisible full shoulder/backpack shell');
  for(const row of [0,.1,.2,.22]) for(const col of [0,.25,.5,.75,1]) assert.deepEqual(capeDeformation(col,row,10),[0,0,0]);
});
