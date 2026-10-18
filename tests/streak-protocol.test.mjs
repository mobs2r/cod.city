import test from 'node:test';
import assert from 'node:assert/strict';
import { streakSnapshot, streakHitMessage } from '../web/game/streak-protocol.mjs';
import { createMatchmaking } from '../runtime/matchmaking.mjs';
import { createRcXd, stepRcXd, createPredator, stepPredator, blastTargets } from '../web/game/killstreaks.mjs';
import { createMpNetMatch } from '../web/game/mp-net-match.mjs';

const row = owner => ({ id: owner + ':rcxd', owner, kind: 'rcxd', pos: [1, 2, 0], vel: [0, 0, 0], yaw: 0, age: 1, alive: true, health: 150, team: 'allies' });

test('streak packets reject malformed positions, forged owners, oversized lists and car ids', () => {
  assert.ok(streakSnapshot({ vehicles: [row('p')] }, id => id === 'p'));
  assert.equal(streakSnapshot({ vehicles: [row('q')] }, id => id === 'p'), null);
  assert.equal(streakSnapshot({ vehicles: [{ ...row('p'), pos: [NaN, 0, 0] }] }), null);
  assert.equal(streakSnapshot({ vehicles: Array(17).fill(row('p')) }), null);
  assert.equal(streakHitMessage({ owner: 'p', id: 'q:rcxd', damage: 20 }), null);
  assert.equal(streakHitMessage({ owner: 'p', id: 'p:rcxd', damage: 900 }).damage, 200);
});

test('the relay delivers owned vehicles and routes car hits only to their simulator', () => {
  let time = 0;
  const mm = createMatchmaking({ now: () => time, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }] });
  const conn = () => ({ sent: [], closed: false, send(value) { this.sent.push(value); } });
  const a = conn(), b = conn(), outside = conn();
  const ca = mm.connect(a, { local: true }), cb = mm.connect(b, { local: true }); mm.connect(outside);
  for (const c of [a, b]) mm.message(c, { type: 'search', playlist: { id: 'tdm' } });
  time = 20000; mm.tick();
  const send = (c, kind, data) => mm.message(c, { type: 'relay', kind, data });
  const packets = (c, kind) => c.sent.filter(m => m.kind === kind);
  send(b, 'mpstreak', { vehicles: [row(ca.id)] });
  assert.equal(packets(a, 'mpstreak').length, 0);
  send(b, 'mpstreak', { vehicles: [row(cb.id)] });
  assert.equal(packets(a, 'mpstreak').length, 1);
  assert.equal(packets(outside, 'mpstreak').length, 0);
  send(a, 'mpstreak_hit', { owner: cb.id, id: cb.id + ':rcxd', damage: 300 });
  assert.equal(packets(b, 'mpstreak_hit').at(-1).data.damage, 200);
  assert.equal(packets(outside, 'mpstreak_hit').length, 0);
  time += 100;
  send(b, 'mpstreak', { vehicles: [row('bot1')] });
  assert.equal(packets(a, 'mpstreak').length, 1, 'only the host may simulate bots');
});

test('streak collisions stop solid cars and do not invent a ground plane on negative-Z maps', () => {
  const car = createRcXd({ origin: [0, 0, 0] });
  stepRcXd(car, .1, { forward: 1, trace: () => ({ fraction: 0, startSolid: true }) });
  assert.deepEqual(car.pos, [0, 0, 0]);
  const missile = createPredator({ aim: [0, 0, -1000], height: 100 });
  stepPredator(missile, .1, { trace: () => ({ fraction: 1, startSolid: false }) });
  assert.equal(missile.alive, true);
  assert.ok(missile.pos[2] < -900);
  for (const wall of [{ fraction: .99 }, { fraction: 0, startSolid: true }]) {
    assert.deepEqual(blastTargets([0, 0, 0], 100, [{ id: 'target', position: [50, 0, 0] }], { trace: () => wall }), []);
  }
});

test('host streak damage carries the vehicle killcam without losing kill metadata', () => {
  const deaths = [], feed = [], camera = { position: [100, 100, 100], forward: [1, 0, 0], fov: 68 };
  const match = createMpNetMatch({ net: null, localId: 'local', stats: {}, rules: () => null, onLocalDeath: d => deaths.push(d), onFeed: d => feed.push(d) });
  match.damageLocal(200, 'bot1', 'rcxd', 'torso_upper', camera);
  assert.deepEqual(deaths[0].view.position, camera.position);
  assert.equal(feed[0].mod, 'MOD_KILLSTREAK');
  match.dispose();
});
