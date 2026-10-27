import test from 'node:test';
import assert from 'node:assert/strict';
import { createDedicatedMatch, readDedicatedReceipt } from '../runtime/dedicated/match.mjs';
import { dedicatedInput } from '../runtime/dedicated/input.mjs';
import { createDedicatedClock } from '../runtime/dedicated/clock.mjs';
import { stats, players, fixture } from './helpers/dedicated-fixture.mjs';
const make = (f = fixture(), options = {}) => createDedicatedMatch({ mode: 'tdm', mapId: 'test_map', players, arena: f.arena, stats, weapon: 'test_rifle', ...options });
const run = (match, n) => { for (let i = 0; i < n; i++) match.step(); };

test('dedicated inputs reject authoritative fields, malformed numbers and action types', () => {
  assert.ok(dedicatedInput({ seq: 0, moveY: 1, fire: true }));
  assert.ok(dedicatedInput({ seq: 0, drop: true, pickup: true }));
  for (const value of [{ seq: 0, kills: 9000 }, { seq: 0, position: [1, 2, 3] }, { seq: 0, dt: .1 }, { seq: 0, weapon: 'ray_gun' }, { seq: 0, moveY: 1.01 }, { seq: 0, yaw: NaN }, { seq: 0, pitch: Infinity }, { seq: 0, fire: 1 }, { seq: 0, stance: 'fly' }, { seq: -1 }, { seq: 1.5 }, []]) assert.equal(dedicatedInput(value), null);
});

test('inputs cannot advance time, replay, teleport, or speed movement by flooding', async () => {
  const m = await make();
  assert.equal(m.input('stranger', { seq: 0 }), false);
  assert.equal(m.input('p1', { seq: 9000 }), false);
  assert.equal(m.input('p1', { seq: 0, moveY: 1 }), true);
  assert.equal(m.input('p1', { seq: 0 }), false);
  for (let i = 1; i < 4; i++) assert.equal(m.input('p1', { seq: i, moveY: 1 }), true);
  assert.equal(m.input('p1', { seq: 4, moveY: 1 }), false);
  assert.equal(m.snapshot().tick, 0);
  m.step(); assert.equal(m.snapshot().players[0].position[1], 190 / 60);
  run(m, 60); assert.ok(m.snapshot().players[0].position[1] < 51, 'stale input stops instead of moving forever');
  assert.equal(m.receipt(), null);
});

test('a shot event keeps the ray and the rewound hit for tracers and impacts', async () => {
  const m = await make();
  m.input('p1', { seq: 0, fire: true, viewTick: 0 });
  m.step();
  const shot = m.takeEvents().find(e => e.type === 'shot');
  assert.equal(shot.player, 'p1');
  assert.equal(shot.weapon, 'test_rifle');
  assert.equal(shot.origin.length, 3);
  assert.equal(shot.dir.length, 3);
  assert.equal(shot.hits.some(hit => hit.actor && hit.point.length === 3), true);
});

test('shared weapon cadence and traces own damage, deaths, ammo and respawns', async () => {
  const m = await make();
  m.input('p1', { seq: 0, fire: true }); m.step();
  assert.equal(m.snapshot().players[1].health, 50);
  run(m, 5); assert.equal(m.snapshot().players[1].health, 50, 'no extra shot before cooldown');
  m.step(); const dead = m.snapshot();
  assert.equal(dead.players[1].health, 0); assert.equal(dead.players[1].deaths, 1); assert.equal(dead.players[0].kills, 1);
  assert.equal(dead.players[0].weapon.clip, 8); assert.deepEqual(dead.scores, [1, 0]);
  const hits = m.takeEvents().filter(e => e.type === 'hit_confirm');
  assert.deepEqual(hits.map(e => [e.player, e.killed, e.hitLocation]), [['p1', false, 'torso_upper'], ['p1', true, 'torso_upper']]);
  run(m, 180); assert.equal(m.snapshot().players[1].health, 100);
  assert.equal(m.takeEvents().filter(e => e.type === 'respawn').length, 1);
});

test('coalesced press-release packets fire once, without losing clicks or multiplying shots', async () => {
  const m = await make();
  for (let seq = 0; seq < 4; seq++) m.input('p1', { seq, fire: seq % 2 === 0 });
  m.step(); assert.equal(m.snapshot().players[0].weapon.shots, 1);
  run(m, 20); assert.equal(m.snapshot().players[0].weapon.shots, 1);
});

test('world collision blocks shots and teammates cannot be damaged', async () => {
  const m = await make(fixture({ wall: true })); m.input('p1', { seq: 0, fire: true }); run(m, 15);
  assert.equal(m.snapshot().players[1].health, 100);
  assert.equal(m.takeEvents().some(e => e.type === 'hit_confirm'), false);
  const team = await make(fixture(), { players: [players[0], { ...players[1], team: 0 }, { id: 'p3', accountId: 'account3', team: 1 }] });
  team.input('p1', { seq: 0, fire: true }); run(team, 15); assert.equal(team.snapshot().players[1].health, 100);
  assert.equal(team.takeEvents().some(e => e.type === 'hit_confirm'), false);
});

test('Zombies hit markers require the server AI to accept the hit', async () => {
  for (const response of [{ accepted: true, killed: false }, { accepted: true, killed: true }, { killed: false }]) {
    const f = fixture();
    f.arena.createZombies = async () => ({ step() {}, dispose() {}, snapshot: () => ({ round: 1, actors: [] }),
      hitTest: () => ({ actorId: 'z1', fraction: .01, hitLocation: 'head' }), damageActor: () => response });
    const m = await make(f, { mode: 'zombies', players: [players[0]] });
    m.input('p1', { seq: 0, fire: true }); m.step();
    const hits = m.takeEvents().filter(e => e.type === 'hit_confirm');
    assert.equal(hits.length, response.accepted ? 1 : 0);
    if (response.accepted) assert.deepEqual([hits[0].player, hits[0].killed, hits[0].hitLocation], ['p1', response.killed, 'head']);
    m.dispose();
  }
});

test('head location comes from server trace; mutable snapshots and settings do not alter the match', async () => {
  const definitions = structuredClone(stats), m = await make(fixture({ head: true }), { stats: definitions });
  definitions.test_rifle.damage = 0;
  const snapshot = m.snapshot(); snapshot.players[0].health = 10000; snapshot.players[0].position[0] = 10000;
  m.input('p1', { seq: 0, fire: true }); m.step();
  assert.equal(m.snapshot().players[1].health, 0); assert.equal(m.snapshot().players[0].kills, 1);
  assert.equal(m.snapshot().players[0].position[0], 0);
});

test('a dropped gun stays out of the rewind targets', async () => {
  const seen = [];
  const f = fixture();
  const hit = f.arena.hitPlayers;
  f.arena.hitPlayers = (request, targets) => { seen.push(targets.map(target => target.id)); return hit(request, targets); };
  const m = await make(f);
  m.input('p2', { seq: 0, drop: true });
  m.step();
  const snap = m.snapshot();
  const gunId = snap.gunDrops[0].id;
  assert.equal('motion' in snap.players[0], true);
  m.input('p1', { seq: 0, fire: true, viewTick: 1 });
  m.step();
  const ids = seen.flat();
  assert.equal(ids.includes(gunId), false);
  assert.equal(ids.includes('p2'), true);
  assert.equal(m.snapshot().gunDrops.some(gun => gun.id === gunId), true);
});

test('a kill drops that gun with its ammo, and a player out of reach cannot take it', async () => {
  const m = await make();
  m.input('p1', { seq: 0, fire: true }); m.step();
  m.input('p1', { seq: 1, fire: true }); run(m, 7);
  const dead = m.snapshot();
  assert.equal(dead.players[1].health, 0);
  const drop = dead.gunDrops.find(gun => gun.owner === 'p2');
  assert.ok(drop); assert.equal(drop.weapon, 'test_rifle'); assert.equal(drop.clip, 10); assert.equal(drop.stock, 20);
  const clip = dead.players[0].weapon.clip;
  m.input('p1', { seq: 2, pickup: true }); m.step();
  assert.equal(m.snapshot().players[0].weapon.clip, clip);
  assert.equal(m.snapshot().gunDrops.some(gun => gun.id === drop.id), true);
});

test('zombies keep dropped guns until the server starts the next round', async () => {
  const f = fixture();
  const m = await make(f, { mode: 'zombies', players: [players[0]] });
  m.input('p1', { seq: 0, drop: true }); m.step();
  assert.equal(m.snapshot().gunDrops.length, 1);
  assert.equal(m.snapshot().gunDrops[0].clip, 10);
  assert.equal(m.snapshot().players[0].weapon.weapon, null);
  run(m, 120);
  assert.equal(m.snapshot().gunDrops.length, 1, 'round-based drops ignore the timer');
  f.zombieHost.emit('round_start', { round: 2 });
  assert.equal(m.snapshot().gunDrops.length, 0);
});

test('only completed simulation produces a receipt; disconnects and faults cannot settle', async () => {
  const m = await make(); run(m, 600 * 60 + 1);
  assert.equal(m.snapshot().phase, 'ended');
  const result = readDedicatedReceipt(m.receipt()); assert.equal(result.mode, 'tdm'); assert.equal(result.winner, 'draw');
  result.players[0].kills = 10000; assert.equal(readDedicatedReceipt(m.receipt()).players[0].kills, 0);
  assert.throws(() => readDedicatedReceipt(JSON.parse(JSON.stringify(m.receipt()))), /receipt/);
  const lost = await make(); lost.disconnect('p1'); run(lost, 600 * 60); assert.equal(lost.receipt(), null);
  const f = fixture(), failed = await make(f); f.arena.trace = () => { throw Error('native failure'); };
  failed.input('p1', { seq: 0, fire: true }); assert.throws(() => failed.step(), /native failure/);
  assert.equal(failed.snapshot().reason, 'simulation_error'); assert.equal(failed.receipt(), null);
});

test('Zombies round progress is internal, sequential, and ends when the server downs the party', async () => {
  const f = fixture(), m = await make(f, { mode: 'zombies' });
  assert.equal(m.input('p1', { seq: 0, round: 100 }), false);
  f.zombieHost.emit('round_end', { round: 1 }); assert.equal(m.snapshot().completedRounds, 1);
  f.zombieHost.damagePlayer('p1', 100); assert.equal(m.snapshot().phase, 'active');
  f.zombieHost.damagePlayer('p2', 100); assert.equal(m.snapshot().phase, 'ended');
  assert.equal(readDedicatedReceipt(m.receipt()).completedRounds, 1);
  const bad = fixture(), invalid = await make(bad, { mode: 'zombies' });
  bad.zombieHost.emit('round_end', { round: 50 }); assert.equal(invalid.snapshot().phase, 'aborted'); assert.equal(invalid.receipt(), null);
});

test('server clock fixes simulation rate and aborts stalls instead of awarding paused matches', () => {
  let time = 0, steps = 0, aborted = null;
  const clock = createDedicatedClock({ step: () => steps++, abort: reason => aborted = reason }, { now: () => time });
  for (let i = 0; i < 100; i++) { time += 10; clock.pump(); }
  assert.equal(steps, 60); clock.pump(); assert.equal(steps, 60);
  time += 1000; clock.pump(); assert.equal(aborted, 'server_clock_stall'); assert.equal(steps, 60);
});
