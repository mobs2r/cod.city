import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGrenadeSim, grenadeChoice } from '../web/game/class-grenades.mjs';
import { normalizeProfile, loadoutForMode } from '../web/profile.mjs';

test('classes keep lethal and tactical choices and reject unknown ids', () => {
  const profile = normalizeProfile({ classes: [{ name: 'Nades', primary: 'm16_zm', secondary: 'm1911_zm', lethal: 'semtex', tactical: 'smoke' }, { lethal: 'claymore', tactical: 'nope' }] });
  assert.equal(profile.classes[0].lethal, 'semtex');
  assert.equal(profile.classes[0].tactical, 'smoke');
  assert.equal(profile.classes[1].lethal, 'frag');
  assert.equal(profile.classes[1].tactical, 'concussion');
  assert.equal(grenadeChoice('lethal', 'none').count, 0);
  assert.equal(loadoutForMode(profile, 'multiplayer', 4).lethal, 'semtex');
  assert.equal(loadoutForMode(profile, 'zombies', 4), null);
});

test('frag fuses, semtex sticks, and smoke leaves a radar cloud', () => {
  const sim = createGrenadeSim({ lethal: 'semtex', tactical: 'smoke' });
  const floor = ({ start, end }) => {
    if (end[2] < 0 && start[2] >= 0) {
      const fraction = start[2] / (start[2] - end[2]);
      return { fraction, normal: [0, 0, 1], startSolid: false };
    }
    return { fraction: 1, normal: [0, 0, 1], startSolid: false };
  };
  assert.equal(sim.throw('lethal', { origin: [0, 0, 40], velocity: [0, 0, 0] }), 1);
  let stuck = false;
  for (let i = 0; i < 90 && !stuck; i++) {
    sim.step(1 / 30, { trace: floor, time: i / 30 });
    stuck = sim.projectiles.some(p => p.pos[2] < 5);
  }
  assert.equal(stuck, true);
  const events = [];
  for (let i = 0; i < 80; i++) sim.step(1 / 30, { trace: floor, time: i, onExplode: e => events.push(e) });
  assert.equal(events.some(e => e.effect === 'damage' && e.name === 'Semtex'), true);
  sim.throw('tactical', { origin: [10, 0, 2], velocity: [0, 0, 0] });
  const smoked = [];
  for (let i = 0; i < 50 && !smoked.length; i++) sim.step(1 / 30, { trace: floor, time: i, onExplode: e => smoked.push(e) });
  assert.equal(smoked.some(e => e.effect === 'smoke'), true);
  const cloud = sim.smokes();
  assert.equal(cloud.length, 1);
  assert.ok(cloud[0].until > 7);
});
