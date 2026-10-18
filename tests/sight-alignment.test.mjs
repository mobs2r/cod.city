import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignSightLine, applyQuat, sightLineFromPoints, weaponAdsProfile, applyAdsProfile } from '../web/game/sight-alignment.mjs';
import { viewmodelFov } from '../web/game/viewmodel-framing.mjs';

test('a tilted sight line rotates onto +X and the camera ray', () => {
  const rear = [1, 2, -1], front = [11, 3.5, 1];
  const fix = alignSightLine(rear, front, [3.4, 3.9]);
  assert.ok(fix);
  const delta = [front[0] - rear[0], front[1] - rear[1], front[2] - rear[2]];
  const spun = applyQuat(fix.q, delta);
  const len = Math.hypot(...delta);
  assert.ok(Math.abs(spun[0] - len) < 1e-4, `forward ${spun}`);
  assert.ok(Math.abs(spun[1]) < 1e-4 && Math.abs(spun[2]) < 1e-4);
  const placed = applyQuat(fix.q, rear).map((n, i) => n + fix.t[i]);
  assert.ok(Math.abs(placed[1] - 3.4) < 1e-4 && Math.abs(placed[2] - 3.9) < 1e-4, `ray ${placed}`);
});

test('sight points come from the high rear and the high front of the mesh', () => {
  const points = [];
  for (let x = 0; x <= 12; x += 1) points.push([x, 0, 0.2]);
  points.push([1, 0.4, 5], [11, -0.2, 3.5]);
  const fix = sightLineFromPoints(points, [3.4, 3.9]);
  assert.ok(fix);
  const rear = applyQuat(fix.q, [1, 0.4, 5]).map((n, i) => n + fix.t[i]);
  const front = applyQuat(fix.q, [11, -0.2, 3.5]).map((n, i) => n + fix.t[i]);
  assert.ok(Math.abs(rear[1] - 3.4) < 1e-3 && Math.abs(front[1] - 3.4) < 1e-3);
  assert.ok(Math.abs(rear[2] - 3.9) < 1e-3 && Math.abs(front[2] - 3.9) < 1e-3);
  assert.ok(front[0] > rear[0]);
});

test('a sight correction that would spin the weapon is rejected', () => {
  assert.equal(alignSightLine([0, 0, 0], [0, 8, 0], [0, 0]), null);
  assert.equal(sightLineFromPoints([[0, 0, 0], [1, 0, 0]], [0, 0]), null);
});

test('optic and bulky-gun framing blend smoothly and reject invalid blend inputs', () => {
  assert.equal(weaponAdsProfile('aug_acog_zm').optic, true);
  assert.equal(viewmodelFov('aug_acog_zm', 1), 50);
  assert.equal(viewmodelFov('ray_gun_zm', 0), 84);
  assert.equal(viewmodelFov('mp5k_zm', 0), 79);
  assert.equal(viewmodelFov('mp5k_zm', .5), 72);
  assert.equal(viewmodelFov('mp5k_zm', NaN), 79);
  assert.equal(viewmodelFov('m1911_zm', 2), 65);
});

test('an optional profile nudge never mutates a shared sight measurement', () => {
  const fix = { q: [0, 0, 0, 1], t: [0, 1, 2] };
  const adjusted = applyAdsProfile(fix, { nudge: [.5, 1] });
  assert.deepEqual(adjusted.t, [0, 1.5, 3]);
  assert.deepEqual(fix.t, [0, 1, 2]);
  assert.equal(applyAdsProfile(null, {}), null);
});
