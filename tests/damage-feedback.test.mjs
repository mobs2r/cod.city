import test from 'node:test';
import assert from 'node:assert/strict';
import { damagePulseStrength } from '../web/game/damage-feedback.mjs';

test('larger hits and low health produce a stronger but bounded damage cue', () => {
  const small = damagePulseStrength(8, 92, 100);
  const heavy = damagePulseStrength(40, 20, 100);
  assert.ok(heavy > small);
  assert.ok(heavy <= .86);
  assert.ok(damagePulseStrength(1e9, 0, 100) <= .86);
});
