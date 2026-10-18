import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEntityString, originalZombiesSpawns, worldspawnSettings, zombieStartingPoints } from '../web/runtime/native-map-ents.mjs';
import { createInventory, damageAtDistance, viewForward, MASK_SHOT } from '../web/game/kino-weapon.mjs';
import { createKinoEconomy } from '../web/game/kino-economy.mjs';
import { createWallBuys, createOffhand } from '../web/game/kino-buyables.mjs';
import { launchAvailability } from '../web/game/match-runtime.mjs';
import { createKinoAdapter, KINO_PREVIEW_STAGE } from '../web/game/kino-adapter.mjs';
import { localDevelopmentUnlocked, localDevelopmentAccount, accountUiAccessible, gameChannelsOpen, channelAccessible, channelOpen } from '../web/access-policy.mjs';
import { localDevelopmentStatus } from '../runtime/local-development.mjs';

const ENTS = `{
"classname" "worldspawn"
"sundirection" "-48.9 -74.2 0"
"suncolor" "0.82 0.76 0.67"
}
{ "classname" "info_player_start" "origin" "-1 -1379 128" "angles" "0 90 0" }
{ "classname" "script_struct" "targetname" "initial_spawn_points" "origin" "-101 -1256 108" "angles" "0 61.4 0" "script_int" "1" }
{ "script_int" "2" "angles" "0 67.2 0" "origin" "-91 -1331 108" "targetname" "initial_spawn_points" "classname" "script_struct" }
`;

test('original entity text yields initial_spawn_points in struct-array order', () => {
  const entities = parseEntityString(ENTS + '\0');
  assert.equal(entities.length, 4);
  const spawns = originalZombiesSpawns(entities);
  assert.deepEqual(spawns.map(s => s.origin), [[-101, -1256, 108], [-91, -1331, 108]]);
  assert.deepEqual(spawns[0].angles, [0, 61.4, 0]);
  assert.deepEqual(worldspawnSettings(entities).sunDirection, [-48.9, -74.2, 0]);
  for (const bad of ['{ "a" "b"', '"a" "b"', '{ { } }', '{ "a" }', '}']) assert.throws(() => parseEntityString(bad));
  assert.throws(() => originalZombiesSpawns([{ classname: 'info_player_start', origin: '0 0 0' }]), /absent/);
});

test('starting points come from the original zombiemode table column used by difficulty_init', () => {
  const table = { table: [['NAME', 'EASY', 'MEDIUM', 'HARD', 'VETERAN'], ['zombie_score_start_1p', '1000', '500', '14000', '30000'], ['zombie_score_start_2p', '1000', '500', '6000', '500']] };
  assert.equal(zombieStartingPoints(table, 1, 1), 500);
  assert.equal(zombieStartingPoints(table, 2, 2), 6000);
  assert.throws(() => zombieStartingPoints({ table: [['NAME']] }));
  assert.throws(() => zombieStartingPoints(table, 3, 1), /absent/);
});

// Values as read from the original field table (build/kino-weapons.json).
const STATS = {
  m1911_zm: { clipSize: 8, startRounds: 32, maxRounds: 80, damage: 20, minDamage: 20, maxDamageRange: 500, minDamageRange: 1300, fireTime: 96, lastFireTime: 240, reloadTime: 1630, reloadEmptyTime: 1800, raiseTime: 550, firstRaiseTime: 1567, dropTime: 450, fireType: 1, shotCount: 1, sprintOutTime: 0 },
  ak74u_zm: { clipSize: 20, startRounds: 160, maxRounds: 160, damage: 120, minDamage: 80, maxDamageRange: 800, minDamageRange: 1800, fireTime: 80, reloadTime: 2100, reloadEmptyTime: 2800, raiseTime: 850, dropTime: 650, fireType: 0, shotCount: 1 },
  m16_zm: { clipSize: 30, startRounds: 120, maxRounds: 120, damage: 100, minDamage: 70, fireTime: 64, reloadTime: 2029, raiseTime: 750, dropTime: 450, fireType: 3, shotCount: 1 },
  ithaca_zm: { clipSize: 6, startRounds: 54, maxRounds: 54, damage: 160, minDamage: 15, maxDamageRange: 256, minDamageRange: 800, fireTime: 288, rechamberTime: 650, boltAction: true, reloadTime: 567, reloadAmmoAdd: 1, raiseTime: 800, dropTime: 700, fireType: 1, shotCount: 8 },
};
const wallTrace = () => ({ fraction: .25, normal: [-1, 0, 0], startSolid: false, contents: 1, surfaceFlags: 0 });
const player = { position: [0, 0, 0], eyeHeight: 60, sprint: false, dive: 'none' }, dt = 1 / 60;
const ticks = (inv, n, packet = {}) => { let out = []; for (let i = 0; i < n; i++) out.push(inv.step({ yaw: 0, pitch: 0, pressed: {}, ...packet }, dt, player)); return out; };

test('original damage falloff and pellet/semi/auto/burst cadence from the weapon field table', () => {
  assert.equal(damageAtDistance(STATS.ak74u_zm, 500), 120); assert.equal(damageAtDistance(STATS.ak74u_zm, 1300), 100); assert.equal(damageAtDistance(STATS.ak74u_zm, 5000), 80);
  const traces = [], inv = createInventory({ stats: STATS, trace: r => { traces.push(r); return wallTrace(); }, random: () => .5 });
  inv.give('m1911_zm');
  assert.equal(ticks(inv, 1, { fire: true, pressed: { fire: true } })[0].fireAccepted, false, 'first raise (1567 ms) blocks fire');
  ticks(inv, 95);
  assert.equal(inv.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, dt, player).fireAccepted, true);
  assert.equal(traces[0].mask, MASK_SHOT); assert.deepEqual(traces[0].start, [0, 0, 60]);
  const hit = inv.takeHits()[0]; assert.equal(hit.distance, 2048); assert.equal(hit.damage, 20);
  assert.equal(ticks(inv, 30, { fire: true }).filter(r => r.fireAccepted).length, 0, 'semi-auto needs a new trigger pull');
  // Full auto: one round per 80 ms while held.
  inv.give('ak74u_zm'); ticks(inv, 60);
  const auto = ticks(inv, 60, { fire: true }).filter(r => r.fireAccepted).length;
  assert.ok(auto >= 12 && auto <= 13, `ak74u ${auto} rounds/s`);
  assert.equal(inv.state.stock, 160); assert.equal(inv.state.slots.join(), 'm1911_zm,ak74u_zm');
  // Burst-3: one trigger pull fires three rounds.
  const burst = createInventory({ stats: STATS, trace: wallTrace }); burst.give('m16_zm'); ticks(burst, 60);
  burst.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, dt, player);
  ticks(burst, 30, { fire: true }); assert.equal(burst.state.clip, 27);
  // Shotgun: 8 pellets per shot, shell-by-shell reload of 567 ms each.
  const shot = [], sg = createInventory({ stats: STATS, trace: r => { shot.push(r); return wallTrace(); } }); sg.give('ithaca_zm'); ticks(sg, 60);
  sg.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, dt, player); assert.equal(shot.length, 8);
  ticks(sg, 60); sg.step({ yaw: 0, pitch: 0, pressed: { reload: true } }, dt, player);
  ticks(sg, 35); assert.equal(sg.state.clip, 6); assert.equal(sg.state.stock, 53);
  assert.deepEqual(viewForward(0, 0), [1, 0, -0]);
});

test('campaign interactions interrupt bursts and prevent firing until released', () => {
  const inv = createInventory({ stats: STATS, trace: wallTrace }); inv.give('m16_zm'); ticks(inv, 60);
  inv.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, dt, player);
  assert.equal(inv.state.clip, 29);
  for (let i = 0; i < 120; i++) assert.equal(inv.step({ fire: true, pressed: {} }, dt, { ...player, weaponBlocked: true }).fireAccepted, false);
  assert.equal(inv.state.clip, 29);
  ticks(inv, 60); assert.equal(inv.state.clip, 29, 'cancelled burst cannot resume by itself');
  assert.equal(inv.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, dt, player).fireAccepted, true);
});

test('two weapon slots: drop/raise timings, replacement of the held weapon and reloads from stock', () => {
  const inv = createInventory({ stats: STATS, trace: wallTrace });
  inv.give('m1911_zm'); ticks(inv, 100); inv.give('ak74u_zm'); ticks(inv, 60);
  assert.equal(inv.state.weapon, 'ak74u_zm');
  assert.equal(inv.step({ yaw: 0, pitch: 0, pressed: { switchWeapon: true } }, dt, player).switchStarted, true);
  assert.equal(inv.state.phase, 'dropping'); ticks(inv, 37); assert.equal(inv.state.weapon, 'ak74u_zm', 'original 650 ms drop');
  ticks(inv, 4); assert.equal(inv.state.weapon, 'm1911_zm'); assert.equal(inv.state.phase, 'raising');
  inv.give('ithaca_zm'); assert.equal(inv.state.slots.join(), 'ithaca_zm,ak74u_zm', 'a third gun replaces the held one');
  // Empty the M1911 and reload from its original stock.
  const pistol = createInventory({ stats: STATS, trace: wallTrace }); pistol.give('m1911_zm'); ticks(pistol, 100);
  for (let i = 0; i < 8; i++) { pistol.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, dt, player); ticks(pistol, 20); }
  assert.equal(pistol.state.clip, 0);
  assert.equal(pistol.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, dt, player).reloadAccepted, true, 'empty trigger reloads');
  ticks(pistol, 108); assert.equal(pistol.state.clip, 8); assert.equal(pistol.state.stock, 24);
  assert.equal(pistol.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, dt, { ...player, sprint: true }).fireAccepted, false, 'sprinting blocks fire');
  const economy = createKinoEconomy({ start: 500 });
  assert.equal(economy.spend(600), false); assert.equal(economy.spend(500), true); assert.equal(economy.points, 0);
  const test = createKinoEconomy({ start: 500, unlimited: true }); assert.equal(test.spend(100000), true); assert.equal(test.points, 500);
});

test('wall buys follow weapon_spawn_think / weapon_give / ammo_give', () => {
  const stats = { ...STATS, rottweil72_zm: { ...STATS.ithaca_zm, clipSize: 2, startRounds: 38, maxRounds: 38 }, rottweil72_upgraded_zm: { ...STATS.ithaca_zm, clipSize: 2, startRounds: 60, maxRounds: 60 }, frag_grenade_zm: { clipSize: 4, startRounds: 4, maxRounds: 4, damage: 15, fireTime: 352 } };
  const map = { weapons: { rottweil72_zm: { cost: 500, ammoCost: 250, upgrade: 'rottweil72_upgraded_zm' }, ak74u_zm: { cost: 1200, ammoCost: 600, upgrade: 'ak74u_upgraded_zm' }, frag_grenade_zm: { cost: 250, ammoCost: 250, upgrade: null }, m14_zm: { cost: 500, ammoCost: 250 } },
    wallBuys: [{ weapon: 'rottweil72_zm', origin: [0, 0, 0], cost: 500, ammoCost: 250 }, { weapon: 'ak74u_zm', origin: [0, 0, 0], cost: 1200, ammoCost: 600 }, { weapon: 'frag_grenade_zm', origin: [0, 0, 0], cost: 250, ammoCost: 250 }, { weapon: 'm14_zm', origin: [0, 0, 0], cost: 500, ammoCost: 250 }] };
  const [olympia, ak, frag, m14] = createWallBuys(map, { equippable: id => id !== 'm14_zm' });
  const inventory = createInventory({ stats, trace: wallTrace }), economy = createKinoEconomy({ start: 500 }), offhand = createOffhand(stats), c = { inventory, economy, offhand };
  inventory.give('m1911_zm');
  assert.match(olympia.hint(c), /buy rottweil72_zm \[Cost: 500\] · Ammo \[Cost: 250\]/);
  assert.deepEqual(olympia.use(c), { bought: true, kind: 'weapon', cost: 500 }); assert.equal(economy.points, 0);
  assert.equal(inventory.state.weapon, 'rottweil72_zm'); assert.equal(inventory.state.stock, 38);
  assert.equal(olympia.use(c).reason, 'ammo_full', 'ammo_give refuses while stock >= start ammo');
  assert.equal(ak.use(c).reason, 'no_money');
  economy.add(5000);
  ticks(inventory, 60); inventory.step({ yaw: 0, pitch: 0, fire: true, pressed: { fire: true } }, dt, player); ticks(inventory, 60);
  inventory.step({ yaw: 0, pitch: 0, pressed: { reload: true } }, dt, player); ticks(inventory, 120);
  assert.ok(inventory.stockBelowStart('rottweil72_zm'));
  assert.equal(olympia.use(c).kind, 'ammo'); assert.equal(economy.points, 4750); assert.equal(inventory.state.stock, 38); assert.equal(inventory.state.clip, 2);
  assert.equal(ak.use(c).kind, 'weapon'); assert.deepEqual(inventory.state.slots, ['m1911_zm', 'ak74u_zm'], 'replaces the held Olympia');
  assert.equal(frag.use(c).kind, 'weapon'); assert.equal(offhand.count('frag_grenade_zm'), 4); assert.deepEqual(inventory.state.slots, ['m1911_zm', 'ak74u_zm'], 'grenades are offhand');
  assert.equal(m14.use(c).reason, 'unavailable'); assert.match(m14.hint(c), /not decoded yet/);
  // Upgraded weapon ammo is 4500 (weapon_spawn_think).
  inventory.give('rottweil72_upgraded_zm'); ticks(inventory, 60);
  assert.match(olympia.hint(c), /ammo .*\[Cost: 4500\]/);
});

test('Kino adapter launches only as a labelled local preview and never claims gameplayReady', () => {
  const config = { mode: 'zombies', mapId: 'zombie_theater', source: 'SC7E52', players: 1 };
  const slices = [{ mode: 'zombies', mapId: 'zombie_theater', discId: 'SC7E52', readiness: { gameplayReady: false } }];
  const adapter = createKinoAdapter();
  assert.equal(adapter.capabilities.combatLoop, false); assert.equal(adapter.capabilities.originalActorsRendered, false);
  const hosted = launchAvailability(config, { slices, adapter });
  assert.equal(hosted.available, false); assert.deepEqual(hosted.missing.sort(), ['combatLoop', 'originalActorsRendered', 'verifiedPlayableMap']);
  const preview = launchAvailability(config, { slices, adapter, preview: true });
  assert.equal(preview.available, true); assert.equal(preview.preview, true); assert.equal(preview.stage, KINO_PREVIEW_STAGE);
  assert.equal(slices[0].readiness.gameplayReady, false);
  // Non-deferrable gaps are never waived by a preview.
  for (const key of ['originalWorldRendered', 'materialsBound', 'animatedViewmodel', 'playerCollision']) {
    assert.equal(launchAvailability(config, { slices, adapter: { ...adapter, capabilities: { ...adapter.capabilities, [key]: false } }, preview: true }).available, false, key);
  }
  assert.equal(launchAvailability(config, { slices, adapter: { ...adapter, movement: null }, preview: true }).available, false);
  assert.equal(launchAvailability(config, { slices, adapter: { ...adapter, previewStage: null }, preview: true }).available, false);
  assert.equal(launchAvailability({ ...config, mapId: 'mp_nuked' }, { slices, adapter, preview: true }).available, false, 'no slice, no preview');
  // Kino co-op (2-4 over the matchmaking relay) is networked; a non-networked adapter still refuses players > 1.
  assert.equal(launchAvailability({ ...config, players: 2 }, { slices, adapter, preview: true }).available, true, 'Kino co-op is networked');
  assert.equal(launchAvailability({ ...config, players: 2 }, { slices, adapter: { ...adapter, capabilities: { ...adapter.capabilities, networked: false } }, preview: true }).available, false, 'networking is not deferrable');
});

test('local dev unlock is loopback-only and does not open game channels or count as an entitlement', () => {
  const status = { schema: 1, accountVerified: false, localDevelopment: { unlocked: true, scope: 'loopback-dev-channels', entitlement: false, accountId: '2iLL' } };
  assert.equal(localDevelopmentUnlocked(status, '127.0.0.1'), true);
  assert.equal(localDevelopmentAccount(status, '127.0.0.1'), true);
  assert.equal(accountUiAccessible(status, '127.0.0.1'), true);
  assert.equal(localDevelopmentAccount({ ...status, localDevelopment: { ...status.localDevelopment, accountId: 'other' } }, '127.0.0.1'), false);
  assert.equal(localDevelopmentUnlocked(status, 'cod.city'), false);
  assert.equal(localDevelopmentUnlocked({ ...status, localDevelopment: { unlocked: true } }, '127.0.0.1'), false);
  assert.equal(gameChannelsOpen(status, 'localhost'), false);
  assert.equal(channelOpen('zombies', status, '127.0.0.1'), false);
  assert.equal(channelOpen('licenses', status, '127.0.0.1'), true);
  assert.equal(channelOpen('zombies', status, 'example.com'), false);
  assert.equal(channelAccessible('zombies', status), false, 'the entitlement predicate is unchanged');
  const request = (remoteAddress, host) => ({ socket: { remoteAddress }, headers: { host } });
  assert.deepEqual(localDevelopmentStatus(request('127.0.0.1', '127.0.0.1:4173'), { bindHost: '127.0.0.1', env: {} }), { unlocked: true, scope: 'loopback-dev-channels', entitlement: false, accountId: '2iLL' });
  assert.equal(localDevelopmentStatus(request('::1', 'localhost:4173'), { bindHost: '127.0.0.1', env: {} }).unlocked, true);
  assert.equal(localDevelopmentStatus(request('127.0.0.1', '127.0.0.1:4173'), { bindHost: '0.0.0.0', env: {} }).unlocked, false, 'hosted bind');
  assert.equal(localDevelopmentStatus(request('127.0.0.1', '127.0.0.1:4173'), { bindHost: '127.0.0.1', env: { PORT: '8080' } }).unlocked, false, 'hosted PORT');
  assert.equal(localDevelopmentStatus(request('10.0.0.5', '127.0.0.1:4173'), { bindHost: '127.0.0.1', env: {} }).unlocked, false, 'remote peer');
  assert.equal(localDevelopmentStatus(request('127.0.0.1', 'evil.example:4173'), { bindHost: '127.0.0.1', env: {} }).unlocked, false, 'DNS rebinding host');
  assert.equal(localDevelopmentStatus(request('127.0.0.1', '127.0.0.1:4173'), { bindHost: '127.0.0.1', env: { COD_CITY_DEV_UNLOCK: '0' } }).unlocked, false, 'opt-out');
  const withOrigin = origin => ({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:4173', origin } });
  assert.equal(localDevelopmentStatus(withOrigin('http://evil.example'), { bindHost: '127.0.0.1', env: {} }).unlocked, false, 'cross-site origin');
  assert.equal(localDevelopmentStatus(withOrigin('http://localhost:4173'), { bindHost: '127.0.0.1', env: {} }).unlocked, true);
  assert.equal(localDevelopmentStatus({ socket: { remoteAddress: '127.0.0.1' }, headers: {} }, { bindHost: '127.0.0.1', env: {} }).unlocked, false, 'missing Host');
});
