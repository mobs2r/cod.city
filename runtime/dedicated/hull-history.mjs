// Per-tick player hulls for lag-compensated hitscan. About one second is kept.
// A shot may rewind other players only as far as LAG_COMP_MS. The copies are
// what the raycast sees; the live movement state is never written, so the
// tick ends on the present pose without a separate restore step.

import { DEDICATED_HZ, HULL_HISTORY_MS, LAG_COMP_MS } from '../../web/game/net-clock.mjs';
import { poseAt } from '../../web/game/net-sample.mjs';

const vec = value => Array.isArray(value) && value.length === 3 ? value.slice() : [0, 0, 0];

// A player body has a health value and a position. A dropped gun has a weapon
// name, a clip and an origin. Recording one would put a loose prop into the
// rewind set, so those records are skipped even if a caller also sets health.
const isPlayerBody = p => p?.id != null && Number.isFinite(p.health) && Array.isArray(p.position) && p.position.length === 3
  && typeof p.weapon !== 'string' && p.clip == null && p.origin == null;

export function createHullHistory({ hz = DEDICATED_HZ, historyMs = HULL_HISTORY_MS, compensateMs = LAG_COMP_MS } = {}) {
  const depth = Math.max(1, Math.ceil(historyMs / 1000 * hz));
  const maxBack = compensateMs / 1000 * hz;
  const frames = [];

  return {
    get depth() { return depth; },
    get length() { return frames.length; },
    record(tick, players) {
      if (!Number.isInteger(tick) || tick < 0) return;
      const row = {
        tick,
        players: (players ?? []).filter(isPlayerBody).map(p => ({
          id: p.id,
          position: vec(p.position),
          velocity: vec(p.velocity),
          yaw: Number.isFinite(p.yaw) ? p.yaw : 0,
          pitch: Number.isFinite(p.pitch) ? p.pitch : 0,
          stance: p.stance ?? 'stand',
          health: Number.isFinite(p.health) ? p.health : 0,
          downed: !!p.downed || (p.health ?? 1) <= 0,
        })),
      };
      const last = frames[frames.length - 1];
      if (last?.tick === tick) frames[frames.length - 1] = row;
      else frames.push(row);
      while (frames.length > depth) frames.shift();
    },
    // Hulls at the shooter's render tick, clamped to the compensation window.
    // A missing view tick means the present server tick.
    targets({ tick, viewTick, skipId }) {
      if (!frames.length || !Number.isInteger(tick)) return [];
      let when = Number.isFinite(viewTick) ? viewTick : tick;
      if (when > tick) when = tick;
      if (when < tick - maxBack) when = tick - maxBack;
      const ids = new Set();
      for (const frame of frames) for (const player of frame.players) if (player.id !== skipId) ids.add(player.id);
      const out = [];
      for (const id of ids) {
        const samples = [];
        for (const frame of frames) {
          const player = frame.players.find(item => item.id === id);
          if (player) samples.push({ ...player, tick: frame.tick });
        }
        const pose = poseAt(samples, when, { extrapMs: 0, hz });
        if (!pose || pose.downed || pose.health <= 0) continue;
        out.push({ id, position: pose.position, stance: pose.stance, health: pose.health, velocity: pose.velocity });
      }
      return out;
    },
  };
}
