// Snapshot sampling shared by the client interpolator and the server's
// rewound hulls. Position is interpolated. Yaw and pitch take the short way
// around the circle. A large gap is a teleport or a respawn and is not blended.

import { EXTRAP_LIMIT_MS, SNAP_DISTANCE, DEDICATED_HZ } from './net-clock.mjs';

export const lerp = (a, b, t) => a + (b - a) * t;
export const lerpVec = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function lerpAngle(a, b, t) {
  const delta = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + delta * t;
}

export function finiteVec(value, fallback = [0, 0, 0]) {
  return Array.isArray(value) && value.length === 3 && value.every(n => Number.isFinite(n)) ? [value[0], value[1], value[2]] : fallback.slice();
}

const dead = sample => !!sample?.downed || (sample?.health ?? 100) <= 0;

export function discontinuous(from, to, snapDistance = SNAP_DISTANCE) {
  if (!from || !to) return false;
  if (Math.hypot(to.position[0] - from.position[0], to.position[1] - from.position[1], to.position[2] - from.position[2]) > snapDistance) return true;
  return dead(from) !== dead(to);
}

function copy(sample, tick, extra = {}) {
  return {
    tick,
    position: finiteVec(sample.position).slice(),
    velocity: finiteVec(sample.velocity).slice(),
    yaw: Number.isFinite(sample.yaw) ? sample.yaw : 0,
    pitch: Number.isFinite(sample.pitch) ? sample.pitch : 0,
    stance: sample.stance ?? 'stand',
    sprint: !!sample.sprint,
    downed: dead(sample),
    health: Number.isFinite(sample.health) ? sample.health : 100,
    snapped: false,
    extrapolated: false,
    ...extra,
  };
}

// `tick` is the server tick to draw, and may sit between two stored samples.
// Past the newest sample, velocity carries the body for at most extrapMs.
export function poseAt(samples, tick, { snapDistance = SNAP_DISTANCE, extrapMs = EXTRAP_LIMIT_MS, hz = DEDICATED_HZ } = {}) {
  if (!samples?.length || !Number.isFinite(tick)) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (tick <= first.tick) return copy(first, first.tick);
  if (tick >= last.tick) {
    const prev = samples.length > 1 ? samples[samples.length - 2] : null;
    const snapped = prev ? discontinuous(prev, last, snapDistance) : false;
    const seconds = snapped ? 0 : Math.min(extrapMs / 1000, Math.max(0, (tick - last.tick) / hz));
    const velocity = finiteVec(last.velocity);
    const position = finiteVec(last.position).map((n, i) => n + velocity[i] * seconds);
    const shown = snapped ? last.tick : Math.min(tick, last.tick + (extrapMs / 1000) * hz);
    return copy(last, shown, { position, extrapolated: seconds > 0, snapped });
  }
  let index = 1;
  while (index < samples.length && samples[index].tick < tick) index++;
  const to = samples[index];
  const from = samples[index - 1];
  if (discontinuous(from, to, snapDistance)) {
    const chosen = tick >= to.tick ? to : from;
    return copy(chosen, chosen.tick, { snapped: true });
  }
  const span = to.tick - from.tick || 1;
  const t = Math.min(1, Math.max(0, (tick - from.tick) / span));
  const discrete = t < 0.5 ? from : to;
  return copy(discrete, tick, {
    position: lerpVec(finiteVec(from.position), finiteVec(to.position), t),
    velocity: lerpVec(finiteVec(from.velocity), finiteVec(to.velocity), t),
    yaw: lerpAngle(from.yaw ?? 0, to.yaw ?? 0, t),
    pitch: lerpAngle(from.pitch ?? 0, to.pitch ?? 0, t),
  });
}
