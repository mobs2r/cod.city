import test from 'node:test';
import assert from 'node:assert/strict';
import { FPSController } from '../web/game/fps-controller.mjs';
import { aimOffsets, thirdPersonAim, thirdPersonCameraPose } from '../web/game/third-person-camera.mjs';

function adapter(update = () => ({}), initial = {}) {
  let state = { position: [10, 20, 30], velocity: [0, 0, 0], eyeHeight: 60, grounded: true, stance: 'stand', sprint: false, dive: 'none', ...initial };
  const calls = [];
  return {
    calls,
    getState: () => state,
    step(command, dt) { calls.push({ command, dt }); state = { ...state, fireAccepted: false, reloadAccepted: false, ...update(command, state, dt) }; return state; },
  };
}

test('over-the-shoulder camera sits behind the eye and swaps shoulders', () => {
  const eye = [10, 20, 90];
  const right = thirdPersonCameraPose({ eye, yaw: 0, pitch: 0, shoulder: 1 });
  const left = thirdPersonCameraPose({ eye, yaw: 0, pitch: 0, shoulder: -1 });
  assert.ok(right.position[0] < eye[0] - 40, 'camera is behind the facing');
  assert.ok(right.position[2] > eye[2], 'camera sits above the eye');
  assert.ok(right.showBody);
  assert.ok(right.position[1] < eye[1]);
  assert.ok(left.position[1] > eye[1]);
  assert.ok(Math.hypot(...right.forward) > 0.99);
});

test('camera collision stops on the eye side of a wall', () => {
  const eye = [0, 0, 60];
  const free = thirdPersonCameraPose({ eye, yaw: 0, pitch: 0, shoulder: 1 });
  const blocked = thirdPersonCameraPose({ eye, yaw: 0, pitch: 0, shoulder: 1, trace: () => ({ fraction: 0.2, startSolid: false }) });
  assert.equal(blocked.collided, true);
  assert.ok(blocked.distance < free.distance);
  assert.ok(blocked.position[0] > free.position[0], 'the wall pulls the camera back toward the eye');
  const solid = thirdPersonCameraPose({ eye, yaw: 0, pitch: 0, trace: () => ({ startSolid: true, fraction: 0 }) });
  assert.deepEqual(solid.position, eye);
  assert.equal(solid.showBody, false);
});

test('aim is solved from the camera and the shot leaves the eye', () => {
  const eye = [0, 0, 60];
  const pose = thirdPersonCameraPose({ eye, yaw: 0, pitch: 0, shoulder: 1 });
  let traced = null;
  const aim = thirdPersonAim({
    camera: pose.position, forward: pose.forward, eye,
    trace: request => { traced = request; return { fraction: 0.25, startSolid: false }; },
  });
  assert.deepEqual(aim.origin, eye);
  assert.notDeepEqual(aim.origin, pose.position);
  assert.ok(traced.start[0] > pose.position[0]);
  const along = pose.forward.map((n, i) => pose.position[i] + n * 16 + (traced.end[i] - traced.start[i]) * 0.25);
  assert.ok(aim.aimPoint.every((n, i) => Math.abs(n - along[i]) < 1e-6));
  const delta = aim.aimPoint.map((n, i) => n - eye[i]);
  const length = Math.hypot(...delta);
  assert.ok(aim.dir.every((n, i) => Math.abs(n - delta[i] / length) < 1e-6));
  const muzzle = thirdPersonAim({ camera: pose.position, forward: pose.forward, eye, muzzle: [1, 0, 58] });
  assert.deepEqual(muzzle.origin, [1, 0, 58]);
  const off = aimOffsets(0, 0, aim.yaw, aim.pitch);
  assert.ok(Math.abs(off.aimYaw) <= Math.PI / 3);
  assert.ok(Math.abs(off.aimPitch) <= Math.PI / 3);
});

test('the controller toggles a colliding third-person view and refuses it when the server forces first person', () => {
  const movement = adapter();
  movement.cameraTrace = () => ({ fraction: 1, startSolid: false });
  const controller = new FPSController({ movement });
  const first = controller.advance({}, 1 / 120);
  assert.deepEqual(first.camera.position, [10, 20, 90]);
  assert.equal(first.camera.thirdPerson, false);
  assert.equal(controller.setThirdPerson(true), true);
  const third = controller.advance({ pressed: { shoulder: true } }, 1 / 120);
  assert.equal(third.camera.thirdPerson, true);
  assert.equal(third.camera.showBody, true);
  assert.equal(third.camera.shoulder, -1);
  assert.ok(third.camera.position[0] < 10);
  assert.deepEqual(third.camera.ear, [10, 20, 90]);
  assert.deepEqual(third.camera.fire.origin, third.camera.ear);
  assert.equal(movement.calls.at(-1).command.view, 'third');
  assert.ok(Math.abs(movement.calls.at(-1).command.aimYaw) <= Math.PI / 3);
  controller.setViewPolicy({ mode: 'first' });
  const forced = controller.advance({ pressed: { thirdPerson: true } }, 1 / 120);
  assert.equal(forced.camera.thirdPerson, false);
  assert.equal(controller.setThirdPerson(true), false);
  assert.deepEqual(forced.camera.position, forced.camera.ear);
  assert.equal(movement.calls.at(-1).command.view, 'first');
});
