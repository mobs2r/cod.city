// Wire format for dedicated matches. Identity comes from the authenticated
// connection, never this packet. No positions, hits, damage or scores.
// viewTick is the server tick the client was drawing, not a client clock.
// `view` is a first/third preference. A camera or eye position is not a field.
import { inspectViewClaim } from '../../web/game/third-person-policy.mjs';

const buttons = ['sprint', 'ads', 'fire', 'reload', 'melee', 'jump', 'dive', 'slide', 'switchWeapon', 'use', 'drop', 'pickup', 'throwLethal', 'throwTactical', 'placeEquipment'];
const keys = new Set(['seq', 'moveX', 'moveY', 'yaw', 'pitch', 'aimYaw', 'aimPitch', 'stance', 'viewTick', 'view', ...buttons]);
export function dedicatedInput(value, { policy = { mode: 'allow' }, flags = null } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const claim = inspectViewClaim(value, policy);
  if (flags && claim.flags.length) flags.push(...claim.flags);
  if (claim.reject || Object.keys(value).some(k => !keys.has(k))) return null;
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
  // Server-accepted preference. A denied third-person claim is stored as first.
  out.view = claim.view;
  return out;
}

export { commandFor, idleInput } from '../../web/game/dedicated-edges.mjs';
