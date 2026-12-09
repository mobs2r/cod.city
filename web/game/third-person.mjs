// Third-person presentation for the browser shell. The camera may sit behind
// the player only after the server allows it. Shots, traces and replication
// stay on the player's eye, so the offset cannot register hits or ask the
// server for entities the eye cannot see.

import { viewForward } from './kino-weapon.mjs';

export const THIRD_PERSON_DISTANCE = 76;
export const THIRD_PERSON_SIDE = 18;
export const THIRD_PERSON_LIFT = 8;
export const THIRD_PERSON_FOCUS = 1024;

const VIEW_KEYS = Object.freeze(['thirdPerson', 'thirdperson', 'tp', 'camera', 'cam', 'view', 'viewOrigin', 'viewPos', 'eye', 'muzzle', 'shoulder']);

// Ranked and public matchmaking never allow the camera. A private or custom
// server has to set the switch itself (sv_thirdperson 1).
export function thirdPersonAllowed({ ranked = false, publicMatch = false, enabled = 0 } = {}) {
  if (ranked === true || publicMatch === true) return false;
  return Number(enabled) === 1;
}

// Drop a client's camera claim. Movement fields stay. The preference is kept
// only when this match already allows third person, and it never carries a position.
export function acceptClientView(data, { allowed = false } = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { data, rejected: false, preference: null };
  const out = { ...data };
  let rejected = false;
  let preference = null;
  for (const key of VIEW_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(out, key)) continue;
    if (key === 'thirdPerson' || key === 'thirdperson' || key === 'tp') {
      const raw = out[key];
      preference = raw === true || raw === 1 || raw === '1';
      if (!allowed) rejected = true;
    } else rejected = true;
    delete out[key];
  }
  if (!allowed) preference = null;
  return { data: out, rejected, preference };
}

// Hit registration uses the body eye. A render camera is not an input.
export function aimFromBody(body) {
  const position = body?.position ?? body?.pos;
  if (!Array.isArray(position) || position.length < 3 || !position.every(Number.isFinite)) return null;
  const eye = Number.isFinite(body.eyeHeight) ? body.eyeHeight : 60;
  return [position[0], position[1], position[2] + eye];
}

function rightOf(forward) {
  const flat = Math.hypot(forward[0], forward[1]) || 1;
  return [forward[1] / flat, -forward[0] / flat, 0];
}

// Over-the-shoulder pose. The trace starts at the eye, so a wall between the
// eyes and the camera pulls the camera in instead of letting it clip through.
export function overShoulderPose({
  eye, yaw = 0, pitch = 0, shoulder = 1, trace = null,
  distance = THIRD_PERSON_DISTANCE, side = THIRD_PERSON_SIDE, lift = THIRD_PERSON_LIFT, focus = THIRD_PERSON_FOCUS,
} = {}) {
  if (!Array.isArray(eye) || eye.length < 3 || !eye.every(Number.isFinite)) return null;
  const aim = viewForward(yaw, pitch);
  const right = rightOf(aim);
  const sign = shoulder < 0 ? -1 : 1;
  const desired = [
    eye[0] - aim[0] * distance + right[0] * side * sign,
    eye[1] - aim[1] * distance + right[1] * side * sign,
    eye[2] - aim[2] * distance + lift,
  ];
  let fraction = 1;
  if (typeof trace === 'function') {
    try {
      const hit = trace({ start: eye, end: desired, mins: [-4, -4, -4], maxs: [4, 4, 4], mask: 0x2810011, skipActors: true });
      if (hit?.startSolid) fraction = 0.05;
      else if (Number.isFinite(hit?.fraction)) fraction = Math.max(0, Math.min(1, hit.fraction - 0.06));
    } catch { /* A map with no camera trace keeps the desired pose. */ }
  }
  const position = eye.map((n, i) => n + (desired[i] - n) * fraction);
  const aimPoint = eye.map((n, i) => n + aim[i] * focus);
  const look = aimPoint.map((n, i) => n - position[i]);
  const length = Math.hypot(...look) || 1;
  return {
    position,
    forward: look.map(n => n / length),
    eye: eye.slice(),
    aimForward: aim.slice(),
    aimOrigin: eye.slice(),
    shoulder: sign,
    thirdPerson: true,
    hideViewmodel: true,
    distance: Math.hypot(position[0] - eye[0], position[1] - eye[1], position[2] - eye[2]),
  };
}

// Render camera. When the server has not allowed third person, the result is
// the eye, even if the caller left a peek offset on camera.position.
export function presentCamera(camera, { trace = null } = {}) {
  if (!camera || !Array.isArray(camera.position)) return camera;
  const eye = (Array.isArray(camera.eye) ? camera.eye : camera.position).slice();
  const aim = (Array.isArray(camera.aimForward) ? camera.aimForward : camera.forward).slice();
  const base = { ...camera, position: eye.slice(), forward: aim.slice(), eye: eye.slice(), aimForward: aim.slice(), thirdPerson: false };
  if (camera.thirdPerson !== true || camera.thirdPersonAllowed !== true) return base;
  const yaw = Number.isFinite(camera.yaw) ? camera.yaw : Math.atan2(aim[1], aim[0]);
  const pitch = Number.isFinite(camera.pitch) ? camera.pitch : Math.atan2(-aim[2], Math.hypot(aim[0], aim[1]) || 1);
  const pose = overShoulderPose({ eye, yaw, pitch, shoulder: camera.shoulder, trace });
  if (!pose) return base;
  return { ...camera, ...pose, eye: eye.slice(), aimForward: aim.slice(), thirdPerson: true, thirdPersonAllowed: true };
}

// Ids the server already chose to replicate. A camera position is not consulted.
export function replicatedIds(snapshot) {
  const players = Array.isArray(snapshot?.players) ? snapshot.players.map(player => player?.id).filter(Boolean) : [];
  const actors = Array.isArray(snapshot?.zombies?.actors) ? snapshot.zombies.actors.map(actor => actor?.id).filter(Boolean) : [];
  const drops = Array.isArray(snapshot?.gunDrops) ? snapshot.gunDrops.map(drop => drop?.id).filter(id => id != null) : [];
  return { players, actors, drops };
}
