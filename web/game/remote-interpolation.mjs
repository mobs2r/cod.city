// Remote-player presentation buffer. Bodies are drawn about 100 ms behind the
// newest dedicated snapshot so a tick that arrives a little late is already
// in hand, and the picture does not pop to each 20 Hz update.

import { DEDICATED_HZ, EXTRAP_LIMIT_MS, INTERP_DELAY_MS } from './net-clock.mjs';
import { finiteVec, poseAt } from './net-sample.mjs';

const KEEP_S = 1.5;

function sampleOf(player, tick) {
  return {
    tick,
    position: finiteVec(player.position).slice(),
    velocity: finiteVec(player.velocity).slice(),
    yaw: Number.isFinite(player.yaw) ? player.yaw : 0,
    pitch: Number.isFinite(player.pitch) ? player.pitch : 0,
    stance: player.stance ?? 'stand',
    sprint: !!player.sprint,
    downed: !!player.downed || (player.health ?? 1) <= 0,
    health: Number.isFinite(player.health) ? player.health : 100,
  };
}

export function createRemoteInterpolation({ hz = DEDICATED_HZ, delayMs = INTERP_DELAY_MS, extrapMs = EXTRAP_LIMIT_MS } = {}) {
  const buffers = new Map();
  let latestTick = -1, anchorTick = 0, anchorAt = 0, primed = false, renderTick = 0;

  function desired(at) {
    if (!primed) return 0;
    const estimated = anchorTick + (at - anchorAt) / 1000 * hz;
    let tick = estimated - (delayMs / 1000) * hz;
    const cap = latestTick + (extrapMs / 1000) * hz;
    if (tick > cap) tick = cap;
    return tick;
  }

  return {
    observe(snapshot, at) {
      if (!snapshot || !Number.isFinite(snapshot.tick) || !Number.isFinite(at)) return renderTick;
      if (!primed || snapshot.tick > latestTick) {
        latestTick = snapshot.tick;
        anchorTick = snapshot.tick;
        anchorAt = at;
        primed = true;
        const seen = new Set();
        for (const player of snapshot.players ?? []) {
          if (!player?.id || player.hidden) continue;
          seen.add(player.id);
          const row = buffers.get(player.id) ?? [];
          const sample = sampleOf(player, snapshot.tick);
          const prev = row[row.length - 1];
          if (prev?.tick === snapshot.tick) row[row.length - 1] = sample;
          else row.push(sample);
          const keep = snapshot.tick - KEEP_S * hz;
          while (row.length > 1 && row[0].tick < keep) row.shift();
          buffers.set(player.id, row);
        }
        for (const id of [...buffers.keys()]) if (!seen.has(id)) buffers.delete(id);
      }
      renderTick = desired(at);
      return renderTick;
    },
    pose(id, at) {
      if (Number.isFinite(at)) renderTick = desired(at);
      const row = buffers.get(id);
      if (!row?.length) return null;
      return poseAt(row, renderTick, { extrapMs, hz });
    },
    get renderTick() { return renderTick; },
    forget() { buffers.clear(); primed = false; latestTick = -1; renderTick = 0; },
  };
}
