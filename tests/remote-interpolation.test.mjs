import test from 'node:test';
import assert from 'node:assert/strict';
import { lerpAngle, poseAt } from '../web/game/net-sample.mjs';
import { createRemoteInterpolation } from '../web/game/remote-interpolation.mjs';
import { DEDICATED_HZ, EXTRAP_LIMIT_MS, INTERP_DELAY_MS, SNAP_DISTANCE } from '../web/game/net-clock.mjs';

const player = (tick, x, extra = {}) => ({ id: 'b', position: [x, 0, 0], velocity: [60, 0, 0], yaw: 0, pitch: 0, stance: 'stand', health: 100, ...extra, });
const shot = (tick, x, extra) => ({ tick, players: [player(tick, x, extra)] });

test('yaw and pitch take the short wrap', () => {
  const around = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
  const wrapped = Math.atan2(Math.sin(around), Math.cos(around));
  assert.ok(Math.abs(Math.abs(wrapped) - Math.PI) < 1e-6);
  assert.ok(Math.abs(lerpAngle(0, 0.4, 0.5) - 0.2) < 1e-9);
});

test('remote bodies render about 100 ms behind the newest snapshot', () => {
  const view = createRemoteInterpolation();
  const delayTicks = INTERP_DELAY_MS / 1000 * DEDICATED_HZ;
  assert.equal(delayTicks, 6);
  // Snapshots land every 50 ms, three server ticks apart. Tick 9 arrives at 450 ms.
  for (const tick of [0, 3, 6, 9]) view.observe(shot(tick, tick * 10), tick * 50);
  const pose = view.pose('b');
  assert.ok(Math.abs(view.renderTick - 3) < 1e-6);
  assert.equal(pose.position[0], 30);
  assert.equal(pose.extrapolated, false);
  assert.equal(pose.snapped, false);
});

test('position is interpolated and yaw is lerped between snapshots', () => {
  const samples = [
    { tick: 0, position: [0, 0, 0], velocity: [0, 0, 0], yaw: 0.0, pitch: 0, stance: 'stand', health: 100 },
    { tick: 4, position: [40, 0, 8], velocity: [0, 0, 0], yaw: 0.4, pitch: -0.2, stance: 'crouch', health: 100 },
  ];
  const pose = poseAt(samples, 1);
  assert.equal(pose.position[0], 10);
  assert.equal(pose.position[2], 2);
  assert.ok(Math.abs(pose.yaw - 0.1) < 1e-9);
  assert.ok(Math.abs(pose.pitch + 0.05) < 1e-9);
  assert.equal(pose.stance, 'stand');
  assert.equal(poseAt(samples, 3).stance, 'crouch');
});

test('extrapolation stops at about 100 ms and a teleport snaps', () => {
  const moving = [
    { tick: 0, position: [0, 0, 0], velocity: [100, 0, 0], yaw: 0, pitch: 0, health: 100 },
    { tick: 10, position: [10, 0, 0], velocity: [100, 0, 0], yaw: 0, pitch: 0, health: 100 },
  ];
  const held = poseAt(moving, 10 + DEDICATED_HZ);
  assert.ok(Math.abs(held.position[0] - (10 + 100 * (EXTRAP_LIMIT_MS / 1000))) < 1e-6);
  assert.equal(held.extrapolated, true);
  assert.ok(held.tick <= 10 + (EXTRAP_LIMIT_MS / 1000) * DEDICATED_HZ + 1e-6);

  const jump = [
    { tick: 0, position: [0, 0, 0], velocity: [0, 0, 0], yaw: 0, pitch: 0, health: 100 },
    { tick: 3, position: [SNAP_DISTANCE + 20, 40, 0], velocity: [0, 0, 0], yaw: 1, pitch: 0, health: 100 },
  ];
  const before = poseAt(jump, 1);
  assert.equal(before.snapped, true);
  assert.equal(before.position[0], 0);
  const after = poseAt(jump, 3);
  assert.equal(after.position[0], SNAP_DISTANCE + 20);
  assert.equal(after.yaw, 1);
});

test('a respawn snaps instead of sliding the corpse to the spawn', () => {
  const samples = [
    { tick: 10, position: [5, 0, 0], velocity: [0, 0, 0], yaw: 0, pitch: 0, health: 0, downed: true },
    { tick: 13, position: [8, 0, 0], velocity: [0, 0, 0], yaw: 2, pitch: 0, health: 100, downed: false },
  ];
  assert.equal(poseAt(samples, 11).position[0], 5);
  assert.equal(poseAt(samples, 13).health, 100);
  assert.equal(poseAt(samples, 13).snapped, true);
});

test('the render clock keeps moving between snapshots and then catches the next one', () => {
  const view = createRemoteInterpolation();
  for (const tick of [0, 3, 6, 9]) view.observe(shot(tick, tick * 10, { velocity: [200, 0, 0] }), tick * 50);
  const mid = view.pose('b', 9 * 50 + 16);
  assert.ok(mid.position[0] > 30 && mid.position[0] < 60, `expected a blend past tick 3, got ${mid.position[0]}`);
  view.observe(shot(12, 120, { velocity: [200, 0, 0] }), 500);
  assert.ok(view.renderTick < 12);
});
