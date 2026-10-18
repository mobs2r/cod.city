import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStreaks, createRcXd, stepRcXd, createPredator, stepPredator, blastTargets } from '../web/game/killstreaks.mjs';
import { createRadarState } from '../web/game/combat-radar.mjs';

test('UAV, RC-XD and Predator unlock on the streak, and death clears the charge', () => {
  let t = 0;
  const streaks = createStreaks({ now: () => t });
  assert.deepEqual(streaks.award().earned, []);
  assert.deepEqual(streaks.award().earned, []);
  const uav = streaks.award();
  assert.deepEqual(uav.earned, ['uav']);
  assert.equal(streaks.uav, true);
  assert.deepEqual(streaks.award().earned, ['rcxd']);
  assert.deepEqual(streaks.award().earned, ['predator']);
  assert.equal(streaks.take('rcxd'), true);
  assert.equal(streaks.take('rcxd'), false);
  streaks.break();
  assert.equal(streaks.kills, 0);
  assert.deepEqual(streaks.ready(), []);
  assert.equal(streaks.uav, true);
  t = 31;
  assert.equal(streaks.uav, false);
});

test('RC-XD detonates on contact and Predator detonates on impact', () => {
  const car = createRcXd({ origin: [0, 0, 0], yaw: 0 });
  stepRcXd(car, 0.5, { forward: 1, contacts: [{ position: [120, 0, 0], dead: false }] });
  assert.equal(car.exploded, true);
  const missile = createPredator({ aim: [0, 0, 0], height: 40 });
  stepPredator(missile, 0.2, { trace: () => ({ fraction: 0.2, startSolid: false, normal: [0, 0, 1] }) });
  assert.equal(missile.exploded, true);
  const hits = blastTargets([0, 0, 0], 100, [{ id: 'a', position: [0, 0, 0] }, { id: 'b', position: [500, 0, 0], dead: false }], { amount: 180, min: 40 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].damage, 180);
});

test('radar shows teammates, UAV enemies, and unsuppressed gunfire only', () => {
  const radar = createRadarState();
  assert.equal(radar.noise({ x: 10, z: 20, time: 1, suppressed: true }), false);
  assert.equal(radar.noise({ x: 30, z: 40, time: 1, suppressed: false, id: 'bot1' }), true);
  const open = radar.markers({ player: { x: 0, z: 0 }, enemies: [{ id: 'bot1', x: 30, z: 40 }], friendlies: [{ x: -10, z: 0 }], uav: false, time: 1.2 });
  assert.equal(open.marks.some(m => m.kind === 'friendly'), true);
  assert.equal(open.marks.some(m => m.kind === 'uav'), false);
  assert.equal(open.marks.some(m => m.kind === 'noise'), true);
  const swept = radar.markers({ player: { x: 0, z: 0 }, enemies: [{ id: 'bot1', x: 30, z: 40 }], friendlies: [], uav: true, time: 2 });
  assert.equal(swept.marks.some(m => m.kind === 'uav'), true);
  const smoked = radar.markers({ player: { x: 0, z: 0 }, enemies: [{ id: 'bot2', x: 5, z: 5 }], friendlies: [], uav: true, time: 3, smokes: [{ x: 0, z: 0, radius: 40 }] });
  assert.equal(smoked.marks.some(m => m.kind === 'uav'), false);
});
