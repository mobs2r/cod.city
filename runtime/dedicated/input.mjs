// Wire format for dedicated matches. Identity comes from the authenticated
// connection, never this packet. No positions, hits, damage or scores.
// viewTick is the server tick the client was drawing, not a client clock.
const buttons = ['sprint', 'ads', 'fire', 'reload', 'melee', 'jump', 'dive', 'slide', 'switchWeapon', 'use', 'throwLethal', 'throwTactical', 'placeEquipment'];
const keys = new Set(['seq', 'moveX', 'moveY', 'yaw', 'pitch', 'aimYaw', 'aimPitch', 'stance', 'viewTick', ...buttons]);
export function dedicatedInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.has(k))) return null;
  if (!Number.isSafeInteger(value.seq) || value.seq < 0 || value.seq > 0x7fffffff) return null;
  const out = { seq: value.seq };
  if (value.viewTick !== undefined) {
    // Server tick the client was drawing, possibly between two snapshots.
    if (typeof value.viewTick !== 'number' || !Number.isFinite(value.viewTick) || value.viewTick < 0 || value.viewTick > 1e9) return null;
    out.viewTick = value.viewTick;
  }
  for (const [key, limit] of [['moveX', 1], ['moveY', 1], ['yaw', Math.PI * 2], ['pitch', Math.PI / 2], ['aimYaw', Math.PI / 3], ['aimPitch', Math.PI / 3]]) {
    const n = value[key] ?? 0;
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > limit) return null;
    out[key] = n;
  }
  out.stance = value.stance ?? 'stand';
  if (!['stand', 'crouch', 'prone'].includes(out.stance)) return null;
  for (const key of buttons) {
    if (value[key] !== undefined && typeof value[key] !== 'boolean') return null;
    out[key] = value[key] === true;
  }
  return out;
}

export const idleInput = (seq = -1, yaw = 0, pitch = 0) => ({ seq, yaw, pitch, moveX: 0, moveY: 0, stance: 'stand', fire: false });

// Server derives button edges once per simulation tick. Packet flooding cannot
// create extra semi-auto shots or repeated jump/melee actions within a tick.
export function commandFor(current, previous) {
  const pressed = Object.fromEntries(['fire', 'reload', 'melee', 'switchWeapon', 'use', 'throwLethal', 'throwTactical', 'placeEquipment'].map(key => [key, !!current[key] && !previous[key]]));
  return { ...current, pressed, jumpRequested: !!current.jump && !previous.jump, diveRequested: !!current.dive && !previous.dive, slideRequested: !!current.slide && !previous.slide };
}
