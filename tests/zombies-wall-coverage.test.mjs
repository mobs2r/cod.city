import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readLocal, testsUnless } from './local-fixtures.mjs';
import { createWallBuys, createOffhand, zombieWeaponEquippable } from '../web/game/kino-buyables.mjs';
import { createInventory } from '../web/game/kino-weapon.mjs';
import { createKinoEconomy } from '../web/game/kino-economy.mjs';
import { createThrowables } from '../web/game/kino-throwables.mjs';
import { createGrenadeActions } from '../web/game/kino-grenades.mjs';
import { validateWeaponBundle } from '../web/customization-preview.mjs';
import { validateMotionPack } from '../web/game/viewmodel-motion.mjs';
import { weaponDisplayName } from '../web/game/armory-catalog.mjs';
const root = new URL('../', import.meta.url);
const mapRaw = await readLocal(new URL('build/kino-map.json', root));
const statsRaw = await readLocal(new URL('build/kino-weapons.json', root));
const kinoReady = mapRaw && statsRaw;
const map = kinoReady ? JSON.parse(mapRaw) : null;
const stats = kinoReady ? JSON.parse(statsRaw).weapons : null;
const assetTest = testsUnless(kinoReady, 'Kino map and weapon data are not in this checkout.');
const clear = () => ({ fraction: 1, startSolid: false });

assetTest('decoded special-attack previews cannot accidentally enter playable Zombies rolls', () => {
  for (const id of ['thundergun_zm', 'thundergun_upgraded_zm', 'crossbow_explosive_zm', 'crossbow_explosive_upgraded_zm']) {
    assert.equal(zombieWeaponEquippable({ [id]: { viewmodelRig: true } }, id), false, id);
  }
  for (const id of ['m14_zm', 'commando_zm']) assert.equal(zombieWeaponEquippable(stats, id), true, id);
});

test('equipment labels work with id-only records from cross-map boxes', () => {
  assert.equal(weaponDisplayName({ id: 'bowie_knife_zm' }), 'Bowie Knife');
  assert.equal(weaponDisplayName({ id: 'zombie_cymbal_monkey' }), 'Monkey Bomb');
  assert.equal(weaponDisplayName({ id: 'crossbow_explosive_zm' }), 'Explosive Crossbow');
  assert.equal(weaponDisplayName({ id: 'new_weapon_zm' }), 'new weapon');
});

assetTest('all original Kino firearm wall buys and upgrades have playable rig bindings', () => {
  const expected = ['ithaca_zm','mp5k_zm','m14_zm','mp40_zm','aug_acog_zm','m16_zm','rottweil72_zm','pm63_zm','ak74u_zm','mpl_zm'];
  assert.equal(map.wallBuys.length, 13);
  for (const id of expected) {
    assert.ok(map.wallBuys.some(b => b.weapon === id), id);
    assert.equal(stats[id].viewmodelRig, true, id);
    assert.equal(stats[map.weapons[id].upgrade].viewmodelRig, true, id + ' upgrade');
  }
});

assetTest('M14 purchase, refill and upgrade ammo use the original wall cost', () => {
  const inventory = createInventory({ stats, trace: clear }), economy = createKinoEconomy({ start: 10000 }), offhand = createOffhand(stats);
  inventory.give('m1911_zm');
  const wall = createWallBuys(map).find(b => b.weapon === 'm14_zm'), ctx = { inventory, economy, offhand };
  assert.deepEqual(wall.use(ctx), { bought: true, kind: 'weapon', cost: 500 });
  assert.equal(inventory.current.name, 'm14_zm');
  inventory.current.state.stock = 0;
  assert.deepEqual(wall.use(ctx), { bought: true, kind: 'ammo', cost: 250 });
  inventory.give('m14_upgraded_zm'); inventory.current.state.stock = 0;
  assert.deepEqual(wall.use(ctx), { bought: true, kind: 'ammo', cost: 4500 });
});

assetTest('Bowie upgrades melee damage without replacing guns or charging twice', () => {
  const inventory = createInventory({ stats, trace: clear }), economy = createKinoEconomy({ start: 3000 }), offhand = createOffhand(stats);
  inventory.give('m1911_zm'); inventory.give('mp40_zm');
  const before = inventory.state.slots, wall = createWallBuys(map).find(b => b.weapon === 'bowie_knife_zm'), ctx = { inventory, economy, offhand };
  assert.equal(wall.use(ctx).kind, 'melee');
  assert.equal(inventory.meleeWeapon, 'bowie_knife_zm'); assert.deepEqual(inventory.state.slots, before);
  assert.ok(stats.bowie_knife_zm.meleeDamage > stats.knife_zm.meleeDamage);
  assert.equal(economy.points, 0); assert.equal(wall.use(ctx).reason, 'already_owned');
});

assetTest('Claymores are a one-time equipment purchase with two per new round', () => {
  const offhand = createOffhand(stats), economy = createKinoEconomy({ start: 2000 });
  const wall = createWallBuys(map).find(b => b.weapon === 'claymore_zm'), ctx = { offhand, economy };
  offhand.equipFrags(); offhand.awardRound(1);
  assert.equal(wall.use(ctx).bought, true); assert.equal(offhand.count('claymore_zm'), 2);
  assert.equal(wall.use(ctx).reason, 'already_owned'); assert.equal(economy.points, 1000);
  offhand.use('claymore_zm'); offhand.awardRound(1); assert.equal(offhand.count('claymore_zm'), 1);
  offhand.awardRound(2); assert.equal(offhand.count('claymore_zm'), 2);
  offhand.use('claymore_zm'); offhand.awardRound(3, { survivor: false }); assert.equal(offhand.count('claymore_zm'), 1);
});

assetTest('equipment input places one Claymore and blocks repeated held-button awards', () => {
  const offhand = createOffhand(stats), throws = []; offhand.giveStart('claymore_zm');
  const actions = createGrenadeActions({ stats, offhand, onThrow: e => throws.push(e) });
  const packet = { yaw: 0, pitch: 0, placeEquipment: false, pressed: { placeEquipment: true } }, player = { position: [0,0,0], eyeHeight: 60, velocity: [0,0,0] };
  actions.step(packet, 1/60, player); packet.pressed = {};
  for (let i = 0; i < 240; i++) actions.step(packet, 1/60, player);
  assert.equal(throws.length, 1); assert.equal(throws[0].name, 'claymore_zm'); assert.equal(offhand.count('claymore_zm'), 1);
});

assetTest('Claymore survives past grenade lifetime and detonates only near a visible enemy after 0.4s', () => {
  let enemies = [], obstructed = false; const blasts = [];
  const system = createThrowables({ stats, targets: () => enemies, trace: r => r.mask === 1 ? { fraction: obstructed ? .3 : 1 } : { fraction: 0, startSolid: false, normal: [0,0,1] }, radiusDamage: b => blasts.push(b) });
  system.throw('claymore_zm', { origin: [0,0,0], forward: [1,0,0], owner: 'one' });
  for(let i=0;i<2400;i++)system.step(1/60);
  assert.equal(system.live.length,1); assert.equal(blasts.length,0);
  enemies=[{id:'zombie',state:'alive',pos:[50,0,0]}]; obstructed=true;
  for(let i=0;i<60;i++)system.step(1/60);
  assert.equal(blasts.length,0); obstructed=false;
  system.step(1/60); for(let i=0;i<20;i++)system.step(1/60); assert.equal(blasts.length,0);
  for(let i=0;i<5;i++)system.step(1/60);
  assert.equal(blasts.length,1);assert.equal(blasts[0].owner,'one');assert.equal(blasts[0].weapon,'claymore_zm');assert.equal(system.live.length,0);
});

test('expanded native weapons and hand clips validate without rigid substitutes', async t => {
  let catalog; try { catalog=JSON.parse(await readFile(new URL('.runtime/customization/catalog.json',root))); } catch(e) { if(e.code==='ENOENT')return t.skip('Private assets required'); throw e; }
  const file = (route, ext) => new URL('.runtime/customization/' + route.split('/').at(-1) + ext, root);
  for(const id of ['m14_zm','m14_upgraded_zm','commando_zm','commando_upgraded_zm','mp40_zm','ray_gun_zm','thundergun_zm','crossbow_explosive_zm']) {
    const w=catalog.weapons.find(w=>w.id===id); assert.ok(w?.handMotion,id);
    const bundle=validateWeaponBundle(JSON.parse(await readFile(file(w.route,'.json'))));
    if(id.startsWith('m14')||id.startsWith('commando')||id.startsWith('thundergun')) {
      assert.ok(bundle.surfaces.some(s=>s.skinIndex),id+' weighted geometry');
      for (const corrupt of ['length', 'bone', 'weight', 'sum']) {
        const bad = structuredClone(bundle), surface = bad.surfaces.find(s=>s.skinIndex);
        if (corrupt === 'length') surface.skinIndex.pop();
        if (corrupt === 'bone') surface.skinIndex[0] = bad.bindPose.length;
        if (corrupt === 'weight') surface.skinWeight[0] = NaN;
        if (corrupt === 'sum') surface.skinWeight.fill(0, 0, 4);
        assert.throws(() => validateWeaponBundle(bad), /skin weight/, id + ' rejects ' + corrupt);
      }
    }
    const pack=JSON.parse(await readFile(file(w.handMotion.route,'.json'))),bytes=await readFile(file(w.handMotion.dataRoute,'.bin'));
    const data=new Float32Array(bytes.length/4);for(let i=0;i<data.length;i++)data[i]=bytes.readFloatLE(i*4);
    validateMotionPack(pack,data);
    assert.ok(pack.boneNames.includes('j_wrist_le'));assert.ok(pack.boneNames.includes('j_wrist_ri'));
    assert.ok(pack.clips.some(c=>/reload/i.test(c.name)));assert.ok(pack.clips.some(c=>/fire/i.test(c.name)));
  }
});
