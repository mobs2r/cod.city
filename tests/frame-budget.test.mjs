import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrameBudget } from '../web/game/frame-budget.mjs';

test('slow sustained frames lower only presentation resolution within its bounds', () => {
  const budget = createFrameBudget({ maxRatio: 1.5 });
  for (let i = 0; i < 1000; i++) budget.sample(30);
  assert.equal(budget.state.pixelRatio, .75);
  assert.equal(budget.state.targetFps, 60);
  assert.ok(budget.state.averageMs > 29);
});

test('stable frames restore quality slowly and isolated stalls do not change it', () => {
  const budget = createFrameBudget({ maxRatio: 1.5 });
  for (let i = 0; i < 155; i++) budget.sample(30);
  const low = budget.state.pixelRatio;
  assert.ok(low < 1.5);
  for (const ms of [NaN, Infinity, -10, 0, 5000]) budget.sample(ms);
  assert.equal(budget.state.pixelRatio, low);
  for (let i = 0; i < 400; i++) budget.sample(1000 / 60);
  assert.equal(budget.state.pixelRatio, low, 'no rapid quality oscillation');
  for (let i = 0; i < 400; i++) budget.sample(1000 / 60);
  assert.ok(budget.state.pixelRatio > low);
  assert.ok(budget.state.pixelRatio <= 1.5);
});
