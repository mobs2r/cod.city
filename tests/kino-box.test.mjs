import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMysteryBox, boxCycleTimes, easedFraction, arrayRandomize, BOX_GRAB_SECONDS } from '../web/game/kino-box.mjs';
import { createKinoPower, createPackAPunch } from '../web/game/kino-pap.mjs';
import { createInventory } from '../web/game/kino-weapon.mjs';
import { createKinoEconomy } from '../web/game/kino-economy.mjs';
import { createOffhand } from '../web/game/kino-buyables.mjs';
import { anglesToAxis } from '../web/game/kino-renderer.mjs';
import { validateNativeKinoManifest } from '../web/runtime/native-kino-session.mjs';

// Synthetic map in the shape of build/kino-map.json (original names and rules).
const BOX = ['g11_lps_zm', 'famas_zm', 'cz75dw_zm', 'spas_zm', 'hs10_zm', 'galil_zm', 'commando_zm', 'hk21_zm', 'm72_law_zm', 'zombie_cymbal_monkey', 'ray_gun_zm', 'thundergun_zm', 'crossbow_explosive_zm', 'knife_ballistic_zm'];
const weaponStats = (clip = 8) => ({ clipSize: clip, fireTime: 100, damage: 50, startRounds: clip * 4, maxRounds: clip * 10, raiseTime: 300, dropTime: 200, reloadTime: 1000 });
function fixture() {
  const weapons = { m1911_zm: { cost: 50, upgrade: 'm1911_upgraded_zm', inBox: false }, ak74u_zm: { cost: 1200, upgrade: 'ak74u_upgraded_zm', inBox: false } };
  for (const n of BOX) weapons[n] = { cost: 1000, upgrade: n === 'zombie_cymbal_monkey' ? null : n.replace(/_zm$/, '_upgraded_zm'), inBox: true };
  const piece = (x, y) => ({ model: null, origin: [x, y, 0], angles: [0, 90, 0] });
  const names = ['foyer_chest', 'stage_chest', 'alleyway_chest', 'dining_chest', 'start_chest', 'theater_chest', 'dressing_chest', 'control_chest', 'crematorium_chest'];
  const chests = names.map((name, i) => ({ name, origin: [i * 500, 0, 20], cost: 950, startExclude: name === 'foyer_chest', lid: piece(i * 500 + 12, 0), org: piece(i * 500, 0), box: piece(i * 500, 0), rubble: [piece(i * 500 + 20, 20)] }));
  const map = { weapons, chests, box: { randomStart: true, limited: { m1911_zm: 0, thundergun_zm: 1, crossbow_explosive_zm: 1, knife_ballistic_zm: 1 } },
    packAPunch: { origin: [7, -473, 359], cost: 5000, timeout: 15, machine: { model: 'zombie_vending_packapunch', origin: [6.5, -487.5, 320.5], angles: [0, 180, 0] } },
    power: { origin: [-488, 1246, 34], handle: { model: 'zombie_power_lever_handle', origin: [-487, 1238, 30], angles: [0, 180, 90] } } };
  const stats = { zombie_knuckle_crack: { firstRaiseTime: 2800, raiseTime: 2100, clipSize: 0, fireTime: 0, damage: 0 } };
  for (const n of [...Object.keys(weapons), ...Object.values(weapons).map(w => w.upgrade).filter(Boolean)]) stats[n] = weaponStats();
  return { map, stats };
}
const seeded = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
function context(stats, points = 50000) {
  const inventory = createInventory({ stats, trace: () => ({ fraction: 1, normal: [0, 0, 1] }) });
  inventory.give('m1911_zm');
  return { inventory, economy: createKinoEconomy({ start: points }), offhand: createOffhand(stats) };
}
const run = (box, ctx, seconds) => { for (let t = 0; t < seconds; t += 1 / 60) box.step(1 / 60, ctx); };

test('original box timing: 40 cycles at the GSC waits and the engine MoveTo profile', () => {
  const times = boxCycleTimes();
  assert.equal(times.length, 40);
  assert.deepEqual([times[0], times[19], times[29], times[34], times[37], times[39]], [.05, 1, 2, 3, 3.9, 3.9]);
  assert.equal(easedFraction(0, 3, 2, .9), 0); assert.equal(easedFraction(3, 3, 2, .9), 1);
  assert.equal(easedFraction(.5, 1), .5);
  let last = 0; for (let t = 0; t <= 3; t += .05) { const f = easedFraction(t, 3, 2, .9); assert.ok(f >= last - 1e-12); last = f; }
  assert.equal(arrayRandomize([1, 2, 3], () => 0).length, 3);
});

test('random start never uses the foyer chest and only the active chest shows its pieces', () => {
  const { map } = fixture();
  for (let s = 1; s < 200; s++) {
    const box = createMysteryBox({ map, random: seeded(s) }), v = box.view();
    assert.notEqual(box.state.activeChest, 'foyer_chest');
    for (const c of v.chests) { assert.equal(c.piecesVisible, c.name === box.state.activeChest); assert.equal(c.rubbleVisible, c.name !== box.state.activeChest); }
  }
});

test('a pull follows treasure_chest_think: 950, cycling, 12 s grab window, weighted pool without owned weapons', () => {
  const { map, stats } = fixture(), ctx = context(stats);
  const box = createMysteryBox({ map, random: seeded(7) });
  assert.equal(box.pool.length, 14);
  ctx.inventory.take('m1911_zm'); ctx.inventory.give('ray_gun_zm'); ctx.inventory.give('thundergun_upgraded_zm');
  const eligible = box.eligible(ctx);
  assert.ok(!eligible.includes('ray_gun_zm') && !eligible.includes('thundergun_zm'), 'owned weapons and their upgrades are filtered');
  const chest = box.interactables.find(i => i.enabled(ctx));
  assert.match(chest.hint(ctx), /Random Weapon \[Cost: 950\]/);
  assert.equal(chest.use(ctx).bought, true); assert.equal(ctx.economy.points, 50000 - 950);
  run(box, ctx, 1); assert.equal(box.state.phase, 'cycling'); assert.ok(box.state.shown);
  assert.ok(box.view().floating.origin[2] > 0, 'the weapon floats up from the chest origin');
  assert.ok(Math.abs(box.view().chests.find(c => c.name === box.state.activeChest).lidRoll - 105) < 1e-9);
  run(box, ctx, 3.1); assert.equal(box.state.phase, 'offer'); assert.equal(box.state.chestAccessed, 0, 'first pulls never joker (chest_accessed < 4)');
  const weapon = box.state.weaponString; assert.ok(eligible.includes(weapon));
  assert.equal(chest.use(ctx).weapon, weapon);
  assert.ok(weapon === 'zombie_cymbal_monkey' ? ctx.offhand.has(weapon) : ctx.inventory.has(weapon));
  assert.equal(box.state.chestAccessed, 1); assert.equal(box.state.phase, 'closing');
  run(box, ctx, 3.1); assert.equal(box.state.phase, 'idle');
  // A second pull left alone times out after 12 s and still counts as accessed.
  chest.use(ctx); run(box, ctx, 3.95 + BOX_GRAB_SECONDS + .1); assert.equal(box.state.phase, 'closing'); assert.equal(box.state.chestAccessed, 2);
});

test('the teddy bear moves the box: refund, rise, rubble and a different chest', () => {
  const { map, stats } = fixture(), ctx = context(stats, 1e6);
  // random() = 0 makes every RandomInt(100) roll 0: from chest_accessed 4 the 15% branch fires.
  const box = createMysteryBox({ map, random: () => 0, equippable: () => true });
  const first = box.state.activeChest, chest = () => box.interactables.find(i => i.enabled(ctx));
  for (let i = 0; i < 4; i++) { chest().use(ctx); run(box, ctx, 4.1); assert.equal(box.state.joker, false); chest().use(ctx); run(box, ctx, 3.1); }
  const before = ctx.economy.points;
  chest().use(ctx); run(box, ctx, 4.1);
  assert.equal(box.state.joker, true); assert.equal(box.state.shown, 'zombie_teddybear');
  run(box, ctx, 1); assert.equal(box.state.moving, true); assert.equal(box.state.chestMoves, 1); assert.equal(box.state.chestAccessed, 0);
  run(box, ctx, 6.6); assert.equal(box.state.phase, 'moving'); assert.equal(ctx.economy.points, before, 'the 950 is refunded at weapon_fly_away_end');
  run(box, ctx, 10.5);
  assert.equal(box.state.moving, false); assert.notEqual(box.state.activeChest, first);
  const v = box.view();
  assert.equal(v.chests.find(c => c.name === first).rubbleVisible, true);
  assert.equal(v.chests.find(c => c.name === box.state.activeChest).piecesVisible, true);
});

test('limited weapons respect add_limited_weapon counts and the Pack-a-Punch slot', () => {
  const { map, stats } = fixture(), ctx = context(stats);
  const box = createMysteryBox({ map, random: seeded(3) });
  assert.ok(box.eligible(ctx).includes('crossbow_explosive_zm'));
  box.setPackAPunchWeapon(() => 'crossbow_explosive_zm');
  assert.ok(!box.eligible(ctx).includes('crossbow_explosive_zm'));
});

test('power then Pack-a-Punch: 5000, knuckle crack, upgraded weapon after 4.35 s, lost after 15 s', () => {
  const { map, stats } = fixture(), ctx = context(stats, 20000);
  const power = createKinoPower(map), pap = createPackAPunch({ map, stats, power });
  const tick = s => { for (let t = 0; t < s; t += 1 / 60) { power.step(1 / 60); pap.step(1 / 60); ctx.inventory.step({}, 1 / 60, { sprint: false, dive: 'none', position: [0, 0, 0], eyeHeight: 60 }); } };
  assert.equal(pap.interactable.use(ctx).reason, 'need_power');
  power.interactable.use(); tick(.6); assert.equal(power.packAPunchOn, true); assert.ok(Math.abs(power.handleRoll() + 90) < 1e-9);
  ctx.inventory.give('ak74u_zm'); tick(1);
  assert.equal(pap.interactable.use(ctx).bought, true); assert.equal(ctx.economy.points, 15000);
  assert.equal(ctx.inventory.has('ak74u_zm'), false); assert.equal(ctx.inventory.state.phase, 'occupied');
  assert.equal(pap.view().gun.weapon, 'ak74u_zm');
  tick(3); assert.equal(ctx.inventory.state.weapon, 'm1911_zm', 'SwitchToWeapon(primaries[0]) after the 2.8 s crack');
  tick(1.5); assert.equal(pap.state.phase, 'offer'); assert.equal(pap.view().gun.weapon, 'ak74u_upgraded_zm');
  assert.equal(pap.interactable.use(ctx).weapon, 'ak74u_upgraded_zm');
  assert.deepEqual(ctx.inventory.state.slots, ['m1911_zm', 'ak74u_upgraded_zm']);
  assert.equal(pap.interactable.use(ctx).reason, 'cannot_upgrade', 'upgraded weapons cannot be packed again');
  ctx.inventory.switchTo('m1911_zm'); tick(1);
  pap.interactable.use(ctx); tick(4.4 + 15.1);
  assert.equal(pap.state.phase, 'idle'); assert.equal(ctx.inventory.has('m1911_upgraded_zm'), false, 'pap_timeout: the weapon is lost');
});

test('engine AnglesToAxis: yaw turns forward, roll 105 lifts the lid model off its hinge', () => {
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  assert.ok(near(anglesToAxis([0, 90, 0]).forward, [0, 1, 0]));
  const lid = anglesToAxis([0, 0, 105]), left = lid.right.map(v => -v);
  assert.ok(left[2] > .95, 'model +Y (the lid body) points up when open');
});

test('prop manifest descriptors are validated before any range is fetched', async context => {
  let manifest;
  try { manifest = JSON.parse(await readFile(new URL('../build/native-database-status.json', import.meta.url), 'utf8')); } catch { return context.skip('No verified manifest.'); }
  if (!manifest.props) return context.skip('Run node tools/verify-native-database.mjs to record props.');
  assert.equal(validateNativeKinoManifest(manifest), manifest);
  for (const name of ['zombie_treasure_box', 'zombie_treasure_box_lid', 'zombie_vending_packapunch', 'zombie_power_lever_handle', 'zombie_teddybear']) assert.ok(manifest.props.models.some(m => m.name === name), name);
  const bad = structuredClone(manifest); bad.props.models[0].stream = { ...(bad.props.models.find(m => m.stream).stream), route: '/api/slice/files/main-dol' };
  assert.throws(() => validateNativeKinoManifest(bad), /prop stream range/);
});
