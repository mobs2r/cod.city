import assert from 'node:assert/strict';
import { createDedicatedZombiesSystems } from '../runtime/dedicated/zombies-systems.mjs';
import { readLocal, testsUnless } from './local-fixtures.mjs';
import { createInventory } from '../web/game/kino-weapon.mjs';
import { createTraps } from '../web/game/kino-traps.mjs';

const mapRaw = await readLocal(new URL('../build/kino-map.json', import.meta.url));
const statsRaw = await readLocal(new URL('../build/kino-weapons.json', import.meta.url));
const kinoReady = mapRaw && statsRaw;
const map = kinoReady ? JSON.parse(mapRaw) : null;
const stats = kinoReady ? JSON.parse(statsRaw).weapons : null;
const test = testsUnless(kinoReady, 'Kino map and weapon data are not in this checkout.');
const clear = () => ({ fraction: 1, startSolid: false, normal: [0, 0, 1] });
async function setup(count = 1, startingPoints = 10000) {
  const events = [], players = Array.from({ length: count }, (_, i) => {
    let position = [10000 + i * 1000, 10000, 0];
    const inventory = createInventory({ stats, trace: clear }); inventory.give('m1911_zm');
    return { id: 'p' + i, health: 100, kills: 0, inventory, command: {}, movement: { teleport: p => { position = p.slice(); }, getState: () => ({ position, eyeHeight: 60, stance: 'stand', dive: 'none' }) } };
  });
  let world;
  const systems = await createDedicatedZombiesSystems({ map, stats, aiData: {}, startingPoints,
    traceWorld: () => ({ ...clear(), fraction: 0 }),
    clip: { trace: clear, set() {}, touching: () => false },
    host: { random: () => .1, combatants: () => players, players: () => players.map(p => ({ id: p.id, health: p.health, ...p.movement.getState() })), emit: (name, data) => events.push({ name, data }), damagePlayer: (id, amount) => { const p = players.find(p => p.id === id); p.health = Math.max(0, p.health - amount); if (!p.health) systems.playerDowned(p); } },
    aiFactory: async w => { world = w; return { step() {}, dispose() {}, snapshot: () => ({ round: 1, actors: [] }), state: { actors: [], powerups: {} } }; },
  });
  const tick = (seconds, commands = []) => { for (let t = 0; t < seconds; t += 1 / 60) { for (const [i, p] of players.entries()) { const c = { yaw: 0, pitch: 0, ...commands[i] }; p.command = systems.filterCommand(p, c, 1 / 60); p.inventory.step(p.command, 1 / 60, p.movement.getState()); } systems.step(1 / 60); } };
  const use = (p, origin) => { p.movement.teleport([origin[0] - 30, origin[1], origin[2] - 60]); p.command = { yaw: 0, pitch: 0, pressed: { use: true } }; systems.step(1 / 60); p.command = {}; };
  tick(2);
  return { systems, players, events, world, tick, use };
}

test('server round grants are per-player, capped, replay-safe; max ammo refills held offhands', async () => {
  const f = await setup(2);
  for (const round of [1, 1, 2, 3]) f.world.emit('round_start', { round });
  for (const p of f.players) assert.equal(f.systems.playerSnapshot(p.id).offhand.frag_grenade_zm, 4);
  f.tick(.05, [{ throwLethal: true, pressed: { throwLethal: true } }]);
  assert.equal(f.systems.playerSnapshot('p0').offhand.frag_grenade_zm, 3);
  assert.equal(f.systems.playerSnapshot('p1').offhand.frag_grenade_zm, 4);
  f.world.inventory.maxAmmo(); assert.equal(f.systems.playerSnapshot('p0').offhand.frag_grenade_zm, 4);
  f.tick(1); assert.ok(f.events.some(e => e.name === 'offhand_throw'));
});

test('server accepts every original firearm wall buy plus Bowie and owned Claymore placement', async () => {
  for (const buy of map.wallBuys.filter(b => !['frag_grenade_zm', 'claymore_zm', 'bowie_knife_zm'].includes(b.weapon))) {
    const f = await setup(1, 10000), p = f.players[0]; f.use(p, buy.origin);
    assert.equal(p.inventory.has(buy.weapon), true, buy.weapon);
    assert.equal(f.systems.playerSnapshot(p.id).points, 10000 - buy.cost, buy.weapon);
    f.systems.dispose();
  }
  const f = await setup(2, 10000), p = f.players[0];
  f.use(p, map.wallBuys.find(b => b.weapon === 'bowie_knife_zm').origin);
  assert.equal(p.inventory.meleeWeapon, 'bowie_knife_zm');
  f.use(p, map.wallBuys.find(b => b.weapon === 'claymore_zm').origin);
  assert.equal(f.systems.playerSnapshot(p.id).offhand.claymore_zm, 2);
  f.tick(.02, [{ placeEquipment: true, pressed: { placeEquipment: true } }]); f.tick(3);
  assert.equal(f.systems.playerSnapshot(p.id).offhand.claymore_zm, 1);
  assert.equal(f.systems.playerSnapshot('p1').offhand.claymore_zm, undefined);
  assert.ok(f.events.some(e => e.name === 'offhand_throw' && e.data.weapon === 'claymore_zm' && e.data.player === p.id));
  f.world.emit('round_start', { round: 2 });
  assert.equal(f.systems.playerSnapshot(p.id).offhand.claymore_zm, 2);
  f.systems.dispose();
});

test('server purchases require proximity, facing and points; opened doors update zone flags', async () => {
  const f = await setup(2, 500), buy = map.wallBuys.find(b => stats[b.weapon]?.viewmodelRig && b.cost > 500);
  f.players[0].command = { yaw: 0, pitch: 0, pressed: { use: true } }; f.systems.step(1 / 60);
  assert.equal(f.events.length, 0, 'distant use cannot buy anything');
  f.use(f.players[0], buy.origin); assert.equal(f.systems.playerSnapshot('p0').points, 500);
  assert.equal(f.players[0].inventory.has(buy.weapon), false);
  f.world.awardPoints('p0', 5000); f.use(f.players[0], buy.origin);
  assert.equal(f.players[0].inventory.has(buy.weapon), true);
  assert.equal(f.systems.playerSnapshot('p1').points, 500);
  const door = map.doors.find(d => d.triggers.some(t => t.kind !== 'electric_door' && t.flags.length));
  f.use(f.players[0], door.triggers[0].origin);
  assert.ok(f.world.zoneFlags().size > 0);
});

test('solo Quick Revive is consumed, waits eight seconds, and restores the player without perks', async () => {
  const f = await setup(), p = f.players[0];
  f.use(p, map.perks.find(m => m.perk === 'specialty_quickrevive').origin); f.tick(5);
  assert.ok(f.systems.playerSnapshot(p.id).perks.includes('specialty_quickrevive'));
  p.health = 0; f.systems.playerDowned(p); assert.ok(p.reviveAt);
  f.tick(7); assert.equal(p.health, 0);
  f.tick(1.1); assert.equal(p.health, 100); assert.equal(p.reviveAt, null);
  assert.deepEqual(f.systems.playerSnapshot(p.id).perks, []);
});

test('co-op revive needs a living helper holding use nearby; interrupted progress resets', async () => {
  const f = await setup(2), [p, helper] = f.players;
  p.health = 0; f.systems.playerDowned(p);
  helper.movement.teleport(p.movement.getState().position.map((n, i) => n + (i === 0 ? 40 : 0)));
  f.tick(3, [{}, { use: true }]); assert.equal(p.health, 0);
  assert.equal(f.systems.playerSnapshot(p.id).reviveDuration, 5);
  assert.ok(f.systems.playerSnapshot(p.id).reviveProgress > 2.9);
  f.tick(.1); assert.equal(f.systems.playerSnapshot(p.id).reviveProgress, 0);
  f.tick(5.1, [{}, { use: true }]); assert.equal(p.health, 100);
});

test('trap exposure belongs to each survivor and the world timer advances only once', () => {
  const trap = map.traps.find(t => t.type === 'electric'), brushModels = [];
  brushModels[trap.volume.model] = { mins: [-50, -50, 0], maxs: [50, 50, 80] };
  const traps = createTraps({ map: { traps: [trap] }, power: { on: true }, brushModels });
  traps.interactables[0].use({ economy: { spend: () => true } });
  const hits = [0, 0], players = hits.map((_, i) => ({ player: { id: 'p' + i, position: trap.volume.origin, health: 160 }, perks: { has: () => true }, damagePlayer: () => hits[i]++ }));
  traps.step(.05, { players }); assert.deepEqual(hits, [1, 1]);
  traps.step(.05, { players }); assert.deepEqual(hits, [1, 1]);
  assert.equal(traps.state.traps[0].timer, 39.9);
});

test('Mystery Box offers remain owned by the player who paid for the roll', async () => {
  const f = await setup(2), [owner, other] = f.players;
  const chest = map.chests.find(c => c.name === f.systems.snapshot().box.activeChest);
  f.use(owner, chest.origin); assert.equal(f.systems.playerSnapshot(owner.id).points, 9050);
  f.tick(5); assert.equal(f.systems.snapshot().box.phase, 'offer');
  f.use(other, chest.origin);
  assert.deepEqual(other.inventory.state.slots, ['m1911_zm']);
  assert.equal(f.systems.snapshot().box.phase, 'offer');
  f.use(owner, chest.origin); assert.equal(f.systems.snapshot().box.phase, 'closing');
  assert.equal(f.systems.playerSnapshot(other.id).points, 10000);
});

test('Pack-a-Punch charges once and another survivor cannot take the upgraded weapon', async () => {
  const f = await setup(2), [owner, other] = f.players;
  f.use(owner, map.power.origin); f.tick(1);
  f.use(owner, map.packAPunch.origin); assert.equal(f.systems.playerSnapshot(owner.id).points, 5000);
  f.tick(5);
  f.use(other, map.packAPunch.origin); assert.equal(other.inventory.has('m1911_upgraded_zm'), false);
  f.use(owner, map.packAPunch.origin); assert.equal(owner.inventory.has('m1911_upgraded_zm'), true);
  assert.equal(f.systems.playerSnapshot(other.id).points, 10000);
});

test('a started repair pays its original owner even when a different survivor holds use', async () => {
  const f = await setup(2), [owner, other] = f.players, window = map.windows[0];
  f.world.barriers.tear(0, 6); f.tick(3);
  owner.movement.teleport(window.trigger.origin);
  f.tick(.5, [{ use: true }]);
  owner.movement.teleport([20000, 20000, 0]); other.movement.teleport(window.trigger.origin);
  f.tick(.85, [{}, { use: true }]);
  assert.equal(f.systems.playerSnapshot(owner.id).points, 10010);
  assert.equal(f.systems.playerSnapshot(other.id).points, 10000);
});
