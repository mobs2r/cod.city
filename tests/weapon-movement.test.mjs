import test from 'node:test';
import assert from 'node:assert/strict';
import { createWeaponMovement } from '../web/game/weapon-movement.mjs';
const player = { position: [0, 0, 0], velocity: [190, 0, 0], grounded: true, stance: 'stand', sprint: false, dive: 'none' };
const packet = { yaw: 0, pitch: 0, moveY: 1, ads: false };
test('weapon bob is speed driven, footsteps follow half cycles, airborne/standing still do not bob', () => {
  const m = createWeaponMovement(); let steps = 0, result;
  for (let i = 0; i < 120; i++) { result = m.step(packet, player, {}, 1 / 120); steps += result.footstep; }
  assert.equal(steps, 2); assert.ok(result.angles.some(n => n !== 0));
  result = m.step(packet, { ...player, velocity: [0, 0, 0] }, {}, 1 / 120); assert.deepEqual(result.angles, [0, 0, 0]); assert.equal(result.footstep, false);
  result = m.step(packet, { ...player, grounded: false }, {}, 1 / 120); assert.deepEqual(result.angles, [0, 0, 0]); assert.equal(result.footstep, false);
  assert.equal(m.step(packet, player, {}, 1 / 120).landed, true);
});
test('zero native sprint bob stays zero, ADS suppresses bob, sway follows native scale and decays', () => {
  const m = createWeaponMovement(); const sprint = m.step(packet, { ...player, sprint: true }, { sprintBobH: 0, sprintBobV: 0 }, 1 / 120); assert.deepEqual(sprint.angles, [0, 0, 0]);
  m.reset(); m.step(packet, { ...player, velocity: [0, 0, 0] }, {}, 1 / 120);
  const s = { swayMaxAngle: 4, swayLerpSpeed: 4, swayYawScale: -1, swayHorizScale: .3 };
  const r = m.step({ ...packet, yaw: .1 }, { ...player, velocity: [0, 0, 0] }, s, 1 / 120); assert.ok(r.offset[1] > 0); assert.ok(r.angles[2] < 0);
  const next = m.step({ ...packet, yaw: .1 }, { ...player, velocity: [0, 0, 0] }, s, 1 / 120); assert.ok(Math.abs(next.offset[1]) < Math.abs(r.offset[1]));
  m.reset(); for (let i = 0; i < 12; i++) m.step({ ...packet, ads: true }, player, { adsTransInTime: 100 }, 1 / 120);
  const aimed = m.step({ ...packet, ads: true }, player, { adsTransInTime: 100 }, 1 / 120); assert.equal(aimed.adsBlend, 1); assert.deepEqual(aimed.angles, [0, 0, 0]);
});
test('dolphin dive raises the viewmodel slightly and settles back after', async () => {
  const { DIVE_VIEWMODEL_RAISE } = await import('../web/game/weapon-movement.mjs');
  const m = createWeaponMovement(), still = { ...player, velocity: [0, 0, 0] };
  const rest = m.step(packet, still, {}, 1 / 120).offset[2];
  let diving; for (let i = 0; i < 40; i++) diving = m.step(packet, { ...still, grounded: false, dive: 'airborne' }, {}, 1 / 120);
  assert.ok(diving.offset[2] - rest > DIVE_VIEWMODEL_RAISE * .9 && diving.offset[2] - rest <= DIVE_VIEWMODEL_RAISE + 1e-9, `raise ${diving.offset[2] - rest}`);
  assert.ok(diving.angles[1] < 0, 'muzzle tips up');
  let after; for (let i = 0; i < 120; i++) after = m.step(packet, still, {}, 1 / 120);
  assert.ok(Math.abs(after.offset[2] - rest) < .05);
});
test('a grounded slide reuses the dolphin-dive viewmodel raise', async () => {
  const { DIVE_VIEWMODEL_RAISE } = await import('../web/game/weapon-movement.mjs');
  const m = createWeaponMovement(), still = { ...player, velocity: [0, 0, 0] };
  const rest = m.step(packet, still, {}, 1 / 120).offset[2];
  let sliding; for (let i = 0; i < 40; i++) sliding = m.step(packet, { ...still, slide: 'slide' }, {}, 1 / 120);
  assert.ok(sliding.offset[2] - rest > DIVE_VIEWMODEL_RAISE * .9);
  assert.ok(sliding.angles[1] < 0);
});
