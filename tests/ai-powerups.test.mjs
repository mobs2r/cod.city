import test from 'node:test';
import assert from 'node:assert/strict';
import { createPowerups } from '../web/game/ai/zombie-powerups.mjs';

const include = ['nuke', 'insta_kill', 'double_points', 'full_ammo', 'carpenter', 'fire_sale'];

test('drops follow watch_for_drop and the per-round cap', () => {
  const p = createPowerups({ include, random: () => .5, startScore: 500 });
  p.roundStart(1);
  assert.equal(p.drop([0, 0, 0]), null, 'no drop before the score threshold');
  p.trackScore(2400); assert.equal(p.drop([0, 0, 0]), null, 'still under 500 + 2000');
  p.trackScore(2600);
  const first = p.drop([0, 0, 0]);
  assert.ok(first && ['insta_kill', 'double_points', 'full_ammo'].includes(first.name), 'round 1 has no nuke/fire sale and carpenter needs torn windows');
  assert.deepEqual(first.origin, [0, 0, 40]);
  assert.equal(p.drop([0, 0, 0]), null, 'drop item consumed');
  // Random 3% drops still stop at 4 per round.
  const lucky = createPowerups({ include, random: () => 0 });
  for (let i = 0; i < 6; i++) lucky.drop([0, 0, 0], { tornWindows: 10, boxMoves: 1 });
  assert.equal(lucky.active.length, 4);
});

test('grab, timers and timeout', () => {
  const p = createPowerups({ include: ['insta_kill'], random: () => 0 });
  const d = p.drop([0, 0, 0]);
  assert.equal(p.step(1 / 60, [500, 0, 0]), null);
  assert.equal(p.step(1 / 60, [0, 0, 0])?.id, d.id);
  assert.ok(p.instaKill); p.step(30.1, null); assert.ok(!p.instaKill);
  p.drop([0, 0, 0]); p.step(16, null); assert.equal(p.active.length, 1);
  p.step(12, null); assert.equal(p.active.length, 0, 'gone after 15 s + blinking');
});
