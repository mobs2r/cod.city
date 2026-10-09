import test from 'node:test';
import assert from 'node:assert/strict';
import { createCombatCue, ammoCue } from '../web/game/combat-feedback.mjs';

test('kill confirmation survives follow-up pellets, then expires', () => {
  let time = 0;
  const cue = createCombatCue(() => time);
  assert.equal(cue.state.active, false);
  cue.hit(true, 'head'); time = 20; cue.hit(false, 'torso_upper');
  assert.equal(cue.state.text, 'HEADSHOT'); assert.equal(cue.state.head, true);
  time = 650; assert.equal(cue.state.active, false);
  cue.hit(false, 'head'); assert.equal(cue.state.head, false); assert.equal(cue.state.text, '');
  time = 800; assert.equal(cue.state.active, false);
});
test('ammo cues follow actual capacity, reserve and reload state', () => {
  const w = { weapon: 'rifle', clipSize: 30, clip: 30, stock: 90, phase: 'ready' };
  assert.equal(ammoCue(w), '');
  assert.equal(ammoCue({ ...w, clip: 7 }), 'RELOAD');
  assert.equal(ammoCue({ ...w, clip: 7, stock: 0 }), 'LOW AMMO');
  assert.equal(ammoCue({ ...w, clip: 0, stock: 0 }), 'NO AMMO');
  assert.equal(ammoCue({ ...w, clip: 0, phase: 'reloading' }), 'RELOADING');
  assert.equal(ammoCue({ ...w, clip: 1, clipSize: 2 }), 'RELOAD');
  assert.equal(ammoCue({ ...w, clip: 0, phase: 'raising' }), '');
  assert.equal(ammoCue({ ...w, weapon: null }), '');
});
