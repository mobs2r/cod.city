// Z-up, full player-hull sweeps against the same collision used by Pmove.
// Ledge mantles keep the standing hull. Window mantles use a shrunk hull so a
// jump carries the player through openings a crouch can enter, including a
// raised sill: up into the hole, through, then down on the far side.
const STAND = Object.freeze({ mins: [-15, -15, 0], maxs: [15, 15, 70] });
const CROUCH = Object.freeze({ mins: [-15, -15, 0], maxs: [15, 15, 50] });
// Narrower and shorter than crouch so the body clears the frame on the way through.
export const WINDOW_HULL = Object.freeze({ mins: [-12, -12, 0], maxs: [12, 12, 42] });
const WINDOW_RISES = Object.freeze([0, 16, 24, 32, 40, 48, 54, 60, 66]);

const clear = t => !t.startSolid && !t.allSolid && t.fraction >= .999;
const lerp = (a, b, t) => a.map((n, i) => n + (b[i] - n) * t);
const smooth = phase => { const p = Math.max(0, Math.min(1, phase)); return p * p * (3 - 2 * p); };

function probeLedge({ origin, forward, trace, mask, hull, height, reach, minRise }) {
  const sweep = (start, end) => trace({ start, end, mins: hull.mins, maxs: hull.maxs, mask });
  const across = [origin[0] + forward[0] * reach, origin[1] + forward[1] * reach, origin[2]];
  const wall = sweep(origin, across);
  if (clear(wall) || wall.startSolid || wall.allSolid || Math.abs(wall.normal[2]) > .3) return null;
  const lift = [origin[0], origin[1], origin[2] + height + 1];
  const above = [across[0], across[1], lift[2]];
  if (!clear(sweep(origin, lift)) || !clear(sweep(lift, above))) return null;
  const floor = sweep(above, across);
  if (floor.startSolid || floor.allSolid || floor.fraction >= 1 || floor.normal[2] < .7) return null;
  const end = above.map((n, i) => n + (across[i] - n) * floor.fraction);
  if (end[2] - origin[2] < minRise || end[2] - origin[2] > height || !clear(sweep(end, end))) return null;
  lift[2] = end[2] + .25;
  return { start: origin.slice(), lift: lift.slice(), end, duration: .32 + (end[2] - origin[2]) / 200, elapsed: 0 };
}

// A hole the standing hull cannot walk through, but the shrunk hull can, with
// floor on the far side. Floor-level gaps and raised sills both count.
function probeWindow({ origin, forward, trace, mask, reach = 120 }) {
  const flat = Math.hypot(forward[0], forward[1]) || 1;
  const fx = forward[0] / flat, fy = forward[1] / flat;
  const hull = (start, end) => trace({ start, end, mins: WINDOW_HULL.mins, maxs: WINDOW_HULL.maxs, mask });
  const stand = (start, end) => trace({ start, end, mins: STAND.mins, maxs: STAND.maxs, mask });
  const at = (dist, z) => [origin[0] + fx * dist, origin[1] + fy * dist, z];
  for (const rise of WINDOW_RISES) {
    const z = origin[2] + rise;
    const far = at(reach, z);
    const pass = hull([origin[0], origin[1], z], far);
    if (!clear(pass)) continue;
    const blocked = stand([origin[0], origin[1], z], far);
    if (clear(blocked) || blocked.startSolid || blocked.allSolid || Math.abs(blocked.normal?.[2] ?? 1) > .3) continue;
    const face = blocked.fraction * reach;
    if (face < 12 || face > reach - 24) continue;
    let exitDist = 0;
    for (let dist = face + 4; dist <= Math.min(reach - 2, face + 96); dist += 4) {
      const solid = stand(at(dist, z), at(dist, z));
      if (!solid.startSolid && !solid.allSolid) { exitDist = dist; break; }
    }
    if (!exitDist) continue;
    const inWall = stand(at(face + 6, z), at(face + 6, z));
    if (!inWall.startSolid && !inWall.allSolid) continue;
    const through = at(exitDist, z);
    const dropFrom = [through[0], through[1], z + 4];
    const dropTo = [through[0], through[1], origin[2] - 80];
    const floor = hull(dropFrom, dropTo);
    if (floor.startSolid || floor.allSolid || floor.fraction >= 1 || (floor.normal?.[2] ?? 0) < .7) continue;
    const end = dropFrom.map((n, i) => n + (dropTo[i] - n) * floor.fraction);
    if (end[2] - origin[2] > 10 || origin[2] - end[2] > 80) continue;
    const up = [origin[0], origin[1], z];
    const lip = at(Math.max(0, face - 10), z);
    if ((rise > 0 && !clear(hull(origin, up))) || !clear(hull(up, lip)) || !clear(hull(lip, through)) || !clear(hull(through, end)) || !clear(hull(end, end))) continue;
    return { start: origin.slice(), rise: up, lip, through, end, duration: .46, elapsed: 0, window: true, hull: WINDOW_HULL.maxs, hullMins: WINDOW_HULL.mins };
  }
  return null;
}

export function findMantle({ origin, forward, trace, mask, height = 78, reach = 68 }) {
  // Prefer a passable window over climbing onto its header.
  const opening = probeWindow({ origin, forward, trace, mask });
  if (opening) return opening;
  const ledge = probeLedge({ origin, forward, trace, mask, hull: STAND, height, reach, minRise: 19 });
  if (ledge) return ledge;
  // Sills and headers a crouch fits, where the standing headroom check fails.
  const crouched = probeLedge({ origin, forward, trace, mask, hull: CROUCH, height: Math.min(height, 70), reach, minRise: 12 });
  if (!crouched) return null;
  return { ...crouched, hull: WINDOW_HULL.maxs, hullMins: WINDOW_HULL.mins };
}

export function mantlePosition(m, elapsed) {
  const t = Math.min(1, elapsed / m.duration);
  if (m.window) {
    const marks = [0, .24, .4, .74, 1];
    const pts = [m.start, m.rise, m.lip, m.through, m.end];
    let i = 1;
    while (i < marks.length - 1 && t > marks[i]) i++;
    const span = marks[i] - marks[i - 1] || 1;
    return lerp(pts[i - 1], pts[i], smooth((t - marks[i - 1]) / span));
  }
  const phase = t < .55 ? t / .55 : (t - .55) / .45;
  const eased = phase * phase * (3 - 2 * phase);
  const a = t < .55 ? m.start : m.lift, b = t < .55 ? m.lift : m.end;
  return a.map((n, i) => n + (b[i] - n) * eased);
}
