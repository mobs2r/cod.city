// Over-the-shoulder camera. Presentation only: the shot still leaves the
// eye, and nothing in this module is a position the server is allowed to trust.
import { viewForward } from './kino-weapon.mjs';

export const THIRD_PERSON_CAMERA = Object.freeze({
  // Stand-off behind the eye, plus a look-at point ahead of the chest so the
  // body stays in frame and the crosshair stays on the facing direction.
  distance: 72,
  adsDistance: 38,
  shoulder: 18,
  adsShoulder: 8,
  height: 10,
  adsHeight: 4,
  lookAhead: 64,
  radius: 4,
  // Closer than this and the camera is inside the head, so the view falls
  // back to the eye until the wall gives the rig room again.
  bodyDistance: 24,
  range: 8192,
});

const WORLD_UP = [0, 0, 1];
const AIM_LIMIT = Math.PI / 3;

const lerp = (a, b, t) => a + (b - a) * t;
const hypot = v => Math.hypot(v[0], v[1], v[2]);
const add = (a, b, scale = 1) => [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
const norm = v => {
  const length = hypot(v);
  return length > 1e-8 ? [v[0] / length, v[1] / length, v[2] / length] : [1, 0, 0];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function cameraBasis(forward) {
  const f = norm(forward);
  let right = cross(f, WORLD_UP);
  if (hypot(right) < 1e-4) right = [0, 1, 0];
  right = norm(right);
  return { forward: f, right, up: norm(cross(right, f)) };
}

// viewForward stores pitch as "positive looks down" (z = -sin(pitch)).
export function anglesFromDir(dir) {
  return {
    yaw: Math.atan2(dir[1], dir[0]),
    pitch: Math.atan2(-dir[2], Math.hypot(dir[0], dir[1]) || 1),
  };
}

function finitePoint(value) {
  return Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(Number.isFinite);
}

// Pull the camera toward the eye so a wall between them wins. A zero travel
// leaves the camera on the eye rather than on the far side of the brush.
function collide(eye, desired, trace, radius) {
  const delta = desired.map((n, i) => n - eye[i]);
  const length = hypot(delta) || 1;
  if (typeof trace !== 'function') return { position: desired.slice(), distance: length, collided: false };
  let travel = length;
  let collided = false;
  try {
    const hit = trace({
      start: eye, end: desired,
      mins: [-radius, -radius, -radius], maxs: [radius, radius, radius],
      mask: 0x2810011, skipActors: true,
    });
    if (hit?.startSolid || hit?.allSolid) { travel = 0; collided = true; }
    else if (Number.isFinite(hit?.fraction) && hit.fraction < 1) {
      travel = Math.max(0, hit.fraction * length - radius - 1);
      collided = true;
    }
  } catch { /* A map with no camera volume keeps the free pose. */ }
  const scale = Math.min(1, Math.max(0, travel / length));
  return { position: eye.map((n, i) => n + delta[i] * scale), distance: scale * length, collided };
}

export function thirdPersonCameraPose({ eye, yaw = 0, pitch = 0, shoulder = 1, ads = 0, trace = null, settings = THIRD_PERSON_CAMERA } = {}) {
  if (!finitePoint(eye)) return null;
  const side = shoulder < 0 ? -1 : 1;
  const blend = Math.max(0, Math.min(1, Number.isFinite(ads) ? ads : 0));
  const standOff = lerp(settings.distance, settings.adsDistance, blend);
  const shoulderOffset = lerp(settings.shoulder, settings.adsShoulder, blend);
  const height = lerp(settings.height, settings.adsHeight, blend);
  const forward = viewForward(yaw, pitch);
  const basis = cameraBasis(forward);
  const origin = eye.slice(0, 3);
  const lookAt = add(add(origin, forward, settings.lookAhead), basis.up, height * 0.35);
  const desired = add(add(add(origin, forward, -standOff), basis.right, side * shoulderOffset), basis.up, height);
  const blocked = collide(origin, desired, trace, settings.radius);
  const look = lookAt.map((n, i) => n - blocked.position[i]);
  return {
    position: blocked.position,
    forward: norm(look),
    lookAt,
    eye: origin,
    shoulder: side,
    distance: blocked.distance,
    collided: blocked.collided,
    showBody: blocked.distance >= settings.bodyDistance,
  };
}

// Ray from the camera finds the point under the crosshair. The shot leaves
// the eye (or a muzzle that is only a presentation hint). The origin is never
// the camera, so a corner the camera can see is not a place the gun can fire from.
export function thirdPersonAim({ camera, forward, eye, muzzle = null, range = THIRD_PERSON_CAMERA.range, trace = null } = {}) {
  if (!finitePoint(camera) || !finitePoint(forward) || !finitePoint(eye)) return null;
  const origin = finitePoint(muzzle) ? muzzle.slice(0, 3) : eye.slice(0, 3);
  const dir = norm(forward);
  // Step past the shoulder so the aim ray does not stop on the player's own mesh.
  const start = add(camera, dir, 16);
  const end = add(start, dir, range);
  let aimPoint = end.slice();
  if (typeof trace === 'function') {
    try {
      const hit = trace({ start, end, mins: [0, 0, 0], maxs: [0, 0, 0], mask: 0x2802831, skipActors: false });
      if (hit && !hit.startSolid && !hit.allSolid && Number.isFinite(hit.fraction) && hit.fraction >= 0 && hit.fraction < 1) {
        aimPoint = start.map((n, i) => n + (end[i] - start[i]) * hit.fraction);
      }
    } catch { /* Misses stay at the far end of the camera ray. */ }
  }
  const fire = norm(aimPoint.map((n, i) => n - origin[i]));
  const angles = anglesFromDir(fire);
  return { origin, dir: fire, aimPoint, yaw: angles.yaw, pitch: angles.pitch };
}

// fireOnce uses (yaw - aimYaw, pitch + aimPitch). Keep the correction inside
// the dedicated wire clamp so a third-person offset cannot become a free look.
export function aimOffsets(facingYaw, facingPitch, aimYaw, aimPitch) {
  const wrap = value => Math.atan2(Math.sin(value), Math.cos(value));
  const clamp = value => Math.max(-AIM_LIMIT, Math.min(AIM_LIMIT, value));
  return {
    aimYaw: clamp(wrap(facingYaw - aimYaw)),
    aimPitch: clamp(aimPitch - facingPitch),
  };
}
