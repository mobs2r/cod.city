// Client prediction for one local body. Each command is stepped as it is
// sent. A snapshot restores the server pose, drops commands the server has
// already applied (seq), and replays the ones still in flight. A small miss
// eases out; a respawn or teleport snaps.

import { DEDICATED_DT, RECONCILE_SMOOTH_MS, RECONCILE_SNAP_DISTANCE } from './net-clock.mjs';

const cloneCommand = command => ({ ...command, pressed: command.pressed ? { ...command.pressed } : undefined });

// Drop and pickup change the shared inventory. The server snapshot is the
// confirmation. The command stored for replay keeps movement and other edges,
// but a second pass over the same press must not drop or pick up again.
const SERVER_GUN_ACTIONS = ['drop', 'pickup'];
export function predictionMovementCommand(command) {
  if (!command || typeof command !== 'object') return command;
  const pressed = command.pressed ? { ...command.pressed } : undefined;
  const next = { ...command, pressed };
  for (const key of SERVER_GUN_ACTIONS) {
    next[key] = false;
    if (pressed) pressed[key] = false;
  }
  return next;
}

export function createClientPrediction({
  step,
  capture,
  restore,
  dt = DEDICATED_DT,
  smoothMs = RECONCILE_SMOOTH_MS,
  snapDistance = RECONCILE_SNAP_DISTANCE,
  blockReplay = server => !!(server?.downed || (server?.health ?? 1) <= 0),
} = {}) {
  if (typeof step !== 'function' || typeof capture !== 'function' || typeof restore !== 'function') throw new Error('Prediction needs step, capture and restore.');
  if (!(dt > 0 && dt <= 1 / 15)) throw new Error('Prediction step must match the server tick.');
  const pending = [];
  let ack = -1, error = [0, 0, 0], errorUntil = 0, held = false, reconciledTick = -1;

  return {
    get dt() { return dt; },
    get held() { return held; },
    get pending() { return pending.length; },
    push(seq, command) {
      if (!Number.isInteger(seq) || seq < 0 || held) return false;
      pending.push({ seq, command: cloneCommand(command) });
      step(command, dt);
      return true;
    },
    reconcile(server, now, snapshotTick = server?.tick) {
      const seq = server?.seq;
      if (!server || !Number.isInteger(seq) || seq < ack || !Number.isFinite(now)) return false;
      if (snapshotTick !== undefined && snapshotTick !== null && snapshotTick === reconciledTick) return false;
      const before = capture();
      const wasHeld = held;
      const keep = pending.filter(item => item.seq > seq);
      pending.length = 0;
      restore(server);
      held = !!blockReplay(server);
      if (held) pending.length = 0;
      else for (const item of keep) { pending.push(item); step(item.command, dt); }
      const after = capture();
      const delta = [0, 1, 2].map(i => before.position[i] - after.position[i]);
      const miss = Math.hypot(delta[0], delta[1], delta[2]);
      if (miss > snapDistance || held !== wasHeld) { error = [0, 0, 0]; errorUntil = now; }
      else { error = delta; errorUntil = now + smoothMs; }
      ack = seq;
      if (Number.isInteger(snapshotTick)) reconciledTick = snapshotTick;
      return true;
    },
    offset(now) {
      if (!Number.isFinite(now) || !(smoothMs > 0) || now >= errorUntil) return [0, 0, 0];
      const scale = (errorUntil - now) / smoothMs;
      return error.map(n => n * scale);
    },
  };
}
