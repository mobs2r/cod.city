// Z-up, full player-hull sweeps against the same collision used by Pmove.
// The lift and forward paths must both be clear, including headroom at the landing.
export function findMantle({ origin, forward, trace, mask, height = 60, reach = 48 }) {
  const mins = [-15, -15, 0], maxs = [15, 15, 70];
  const sweep = (start, end) => trace({ start, end, mins, maxs, mask });
  const clear = t => !t.startSolid && !t.allSolid && t.fraction >= .999;
  const across = [origin[0] + forward[0] * reach, origin[1] + forward[1] * reach, origin[2]];
  const wall = sweep(origin, across);
  if (clear(wall) || wall.startSolid || wall.allSolid || Math.abs(wall.normal[2]) > .3) return null;
  const lift = [origin[0], origin[1], origin[2] + height + 1];
  const above = [across[0], across[1], lift[2]];
  if (!clear(sweep(origin, lift)) || !clear(sweep(lift, above))) return null;
  const floor = sweep(above, across);
  if (floor.startSolid || floor.allSolid || floor.fraction >= 1 || floor.normal[2] < .7) return null;
  const end = above.map((n, i) => n + (across[i] - n) * floor.fraction);
  if (end[2] - origin[2] < 19 || end[2] - origin[2] > height || !clear(sweep(end, end))) return null;
  // Lift only as far as needed; a .25-unit separation keeps the top sweep clear.
  lift[2] = end[2] + .25;
  return { start: origin.slice(), lift, end, duration: .32 + (end[2] - origin[2]) / 200, elapsed: 0 };
}

export function mantlePosition(m, elapsed) {
  const t = Math.min(1, elapsed / m.duration);
  const phase = t < .55 ? t / .55 : (t - .55) / .45;
  const eased = phase * phase * (3 - 2 * phase);
  const a = t < .55 ? m.start : m.lift, b = t < .55 ? m.lift : m.end;
  return a.map((n, i) => n + (b[i] - n) * eased);
}
