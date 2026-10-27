// Shared stair stepping for zombies and NPCs. Players climb with the same
// sv_stepsize in kino-pmove (jumpStepSize). The cvar name stays sv_stepsize
// because other games reuse that pmove; this is only the fallback.
export const SV_STEPSIZE = 18;

const MASK = 0x2810011; // MASK_PLAYERSOLID: solid, glass, playerclip, monsterclip, body
const FEET = Object.freeze({ mins: [-15, -15, 0], maxs: [15, 15, 18] });
const SOLE = Object.freeze({ mins: [-15, -15, 0], maxs: [15, 15, 4] });
const WALK = 0.7;

const hypot2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function turnRadians(a, b, c) {
  const incoming = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const outgoing = Math.atan2(c[1] - b[1], c[0] - b[0]);
  let d = outgoing - incoming;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// A 2D shortcut is safe only on flat, gentle bends. Stairs and sharp corners
// have to be walked, or the chord cuts the banister.
export function canCutCorner(prev, corner, next) {
  if (!prev || !corner || !next) return false;
  if (Math.abs(corner[2] - prev[2]) > 6 || Math.abs(next[2] - corner[2]) > 6) return false;
  return Math.abs(turnRadians(prev, corner, next)) < 25 * Math.PI / 180;
}

// Skip a path node only when the actor is already past it along that link.
// Closer-in-XY is not enough: a spiral stair's next tread can be nearer
// across the well without being along the step, and the chord cuts the rail.
export function shouldSkipNode(pos, corner, next) {
  if (!pos || !corner || !next) return false;
  if (hypot2(pos, next) >= hypot2(corner, next)) return false;
  if (Math.abs(next[2] - corner[2]) > 6 || Math.abs(pos[2] - corner[2]) > 6) return false;
  const dx = next[0] - corner[0], dy = next[1] - corner[1];
  const h2 = dx * dx + dy * dy;
  if (h2 < 1) return false;
  const along = ((pos[0] - corner[0]) * dx + (pos[1] - corner[1]) * dy) / h2;
  return along > 0.5;
}

// Height of the tread along segment a -> b at world x/y. Climbing rounds onto
// the riser above the chord; descending stays on the upper tread until the
// run is covered. The result is stable for a fixed segment, so a walker does
// not sink into the step and does not gain a riser every tick.
export function treadHeight(a, b, x, y, stepSize = SV_STEPSIZE) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const h2 = dx * dx + dy * dy;
  const t = h2 < 1e-6 ? 1 : Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / h2));
  const dz = b[2] - a[2];
  if (Math.abs(dz) <= 6) return a[2] + dz * t;
  const slope = Math.abs(dz) / Math.max(Math.sqrt(h2), 1e-4);
  if (slope < 0.35) return a[2] + dz * t;
  const riser = Math.min(8, stepSize);
  const steps = Math.max(1, Math.round(Math.abs(dz) / riser));
  const actual = Math.abs(dz) / steps;
  if (dz > 0) return a[2] + actual * Math.min(steps, Math.max(0, Math.ceil(t * steps - 1e-6)));
  return a[2] - actual * Math.min(steps, Math.floor(t * steps + 1e-6));
}

function callTrace(trace, budget, request) {
  if (!trace || budget.left <= 0) return null;
  budget.left--;
  try { return trace(request) ?? null; } catch { return null; }
}

function walkable(hit) {
  return !!hit && !hit.startSolid && !hit.allSolid && hit.fraction < 1 && (hit.normal?.[2] ?? 0) >= WALK;
}

// Drop onto a tread within sv_stepsize. A hull that starts inside the step
// retries from one step up, matching the player's riser settle. A miss keeps
// the geometric height so a failed trace cannot drop the actor through the map.
function probeDown(trace, budget, pos, fromZ, stepSize) {
  const hit = callTrace(trace, budget, {
    start: [pos[0], pos[1], fromZ], end: [pos[0], pos[1], fromZ - stepSize - 1],
    mins: SOLE.mins, maxs: SOLE.maxs, mask: MASK,
  });
  if (!walkable(hit)) return { hit, z: null };
  const z = fromZ + ((fromZ - stepSize - 1) - fromZ) * hit.fraction;
  if (Math.abs(z - pos[2]) > stepSize + 1) return { hit, z: null };
  return { hit, z };
}

function groundSnap(trace, budget, pos, stepSize) {
  let probed = probeDown(trace, budget, pos, pos[2] + 1, stepSize);
  if (probed.hit?.startSolid || probed.hit?.allSolid) probed = probeDown(trace, budget, pos, pos[2] + stepSize, stepSize);
  return probed.z;
}

// Player step-up: rise sv_stepsize, move, settle onto a walkable plane.
// A vertical face that is not a step (banister) stays blocked.
function stepUp(trace, budget, from, wish, stepSize) {
  const upZ = from[2] + stepSize;
  const lift = callTrace(trace, budget, {
    start: [from[0], from[1], from[2] + 1], end: [from[0], from[1], upZ],
    mins: FEET.mins, maxs: FEET.maxs, mask: MASK,
  });
  if (!lift || lift.startSolid || lift.allSolid || lift.fraction < 0.95) return null;
  const over = callTrace(trace, budget, {
    start: [from[0], from[1], upZ], end: [wish[0], wish[1], upZ],
    mins: FEET.mins, maxs: FEET.maxs, mask: MASK,
  });
  const frac = over && !over.startSolid ? Math.max(0, over.fraction) : 0;
  if (frac < 0.2) return null;
  const landed = [from[0] + (wish[0] - from[0]) * frac, from[1] + (wish[1] - from[1]) * frac, upZ];
  const down = probeDown(trace, budget, landed, upZ, stepSize + 1);
  if (down.z === null || (down.hit?.normal?.[2] ?? 0) < WALK) return null;
  if (down.z > from[2] + stepSize + 1) return null;
  return [landed[0], landed[1], down.z];
}

/**
 * Walk from `from` toward `to` one tick.
 * `anchor` is the stable start of this path sample (not the actor). Tread
 * height is measured on anchor -> to so the body stays on the step.
 * `trace` is optional and budgeted; without it the geometric tread is used.
 */
export function stepOnStairs(from, to, { speed = 0, dt = 0, stepSize = SV_STEPSIZE, trace = null, anchor = null, maxTraces = 4 } = {}) {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-4) return { pos: from.slice(), remaining: 0, moved: 0, blocked: false };
  const travel = speed > 0 ? Math.min(dist, Math.max(0, speed * dt)) : dist;
  const f = travel / dist;
  const wish = [from[0] + dx * f, from[1] + dy * f, from[2]];
  const base = anchor ?? from;
  const stair = Math.abs(to[2] - base[2]) > 6 || Math.abs(to[2] - from[2]) > 6;
  let z = stair ? treadHeight(base, to, wish[0], wish[1], stepSize) : from[2] + (to[2] - from[2]) * f;
  if (z > from[2] + stepSize) z = from[2] + stepSize;
  if (z < from[2] - stepSize) z = from[2] - stepSize;
  wish[2] = z;
  const budget = { left: trace ? maxTraces : 0 };
  let blocked = false;
  const pos = wish.slice();
  if (trace && dist > 1) {
    const hit = callTrace(trace, budget, {
      start: [from[0], from[1], from[2] + 1], end: [pos[0], pos[1], from[2] + 1],
      mins: FEET.mins, maxs: FEET.maxs, mask: MASK,
    });
    const wall = hit && !hit.startSolid && !hit.allSolid && hit.fraction < 0.95 && (hit.normal?.[2] ?? 1) < 0.3;
    if (wall) {
      const stepped = stepUp(trace, budget, from, pos, stepSize);
      if (stepped) { pos[0] = stepped[0]; pos[1] = stepped[1]; pos[2] = stepped[2]; }
      else {
        const stop = Math.max(0, hit.fraction);
        pos[0] = from[0] + (pos[0] - from[0]) * stop;
        pos[1] = from[1] + (pos[1] - from[1]) * stop;
        pos[2] = from[2];
        blocked = true;
      }
    }
  }
  if (!blocked && trace && stair) {
    const landed = groundSnap(trace, budget, pos, stepSize);
    if (landed !== null) pos[2] = landed;
  }
  const moved = Math.hypot(pos[0] - from[0], pos[1] - from[1]);
  return { pos, remaining: Math.max(0, dist - travel), moved, blocked };
}

function lineSamples(a, b, spacing, stepSize) {
  const h = hypot2(a, b);
  const n = Math.max(1, Math.ceil(h / spacing));
  const out = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    p[2] = treadHeight(a, b, p[0], p[1], stepSize);
    out.push(p);
  }
  return out;
}

function spiralBend(prev, a, b, next) {
  const dz = Math.abs(b[2] - a[2]);
  const h = hypot2(a, b);
  if (dz < 6 || h < 36) return 0;
  const turn = prev ? turnRadians(prev, a, b) : next ? turnRadians(a, b, next) : 0;
  return Math.abs(turn) > 0.4 ? turn : 0;
}

function spiralSamples(prev, a, b, next, spacing, stepSize) {
  const turn = spiralBend(prev, a, b, next);
  if (!turn) return lineSamples(a, b, spacing, stepSize);
  const dx = b[0] - a[0], dy = b[1] - a[1], h = Math.hypot(dx, dy) || 1;
  const sag = Math.min(36, Math.abs(Math.tan(turn / 2)) * h * 0.25);
  const px = -dy / h, py = dx / h;
  const side = -Math.sign(turn);
  const ctrl = [(a[0] + b[0]) / 2 + px * sag * side, (a[1] + b[1]) / 2 + py * sag * side];
  const n = Math.max(2, Math.ceil(h / spacing));
  const out = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const omt = 1 - t;
    const p = [
      omt * omt * a[0] + 2 * omt * t * ctrl[0] + t * t * b[0],
      omt * omt * a[1] + 2 * omt * t * ctrl[1] + t * t * b[1],
      0,
    ];
    p[2] = treadHeight(a, b, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, stepSize);
    out.push(p);
  }
  return out;
}

function chestClear(trace, a, b) {
  if (!trace) return true;
  let hit = null;
  try {
    hit = trace({
      start: [a[0], a[1], a[2] + 36], end: [b[0], b[1], b[2] + 36],
      mins: [-8, -8, -8], maxs: [8, 8, 8], mask: MASK,
    });
  } catch { return true; }
  if (!hit) return true;
  return !hit.startSolid && !hit.allSolid && hit.fraction >= 0.92;
}

function detour(a, b, trace, spacing, stepSize) {
  const dx = b[0] - a[0], dy = b[1] - a[1], h = Math.hypot(dx, dy) || 1;
  const px = -dy / h, py = dx / h;
  for (const mag of [18, 32, -18, -32]) {
    const mid = [(a[0] + b[0]) / 2 + px * mag, (a[1] + b[1]) / 2 + py * mag, (a[2] + b[2]) / 2];
    if (!chestClear(trace, a, mid) || !chestClear(trace, mid, b)) continue;
    return lineSamples(a, mid, spacing, stepSize).concat(lineSamples(mid, b, spacing, stepSize));
  }
  return null;
}

// Runtime waypoints. Map path JSON is left alone; callers follow this polyline
// while negotiation links stay on the original node graph.
export function densifyRoute(points, { spacing = 22, stepSize = SV_STEPSIZE, trace = null } = {}) {
  if (!points?.length) return [];
  const out = [points[0].slice()];
  for (let i = 0; i < points.length - 1; i++) {
    const prev = i > 0 ? points[i - 1] : null;
    const a = points[i], b = points[i + 1], next = points[i + 2];
    let samples;
    if (trace && !chestClear(trace, a, b)) samples = detour(a, b, trace, spacing, stepSize);
    if (!samples) samples = spiralBend(prev, a, b, next) ? spiralSamples(prev, a, b, next, spacing, stepSize) : lineSamples(a, b, spacing, stepSize);
    for (const p of samples) out.push(p);
  }
  return out;
}

// Stuck on a stair or banister: after a short time, step sideways and repath.
// No trace. Callers clear their path when `repath` is set.
export function noteStuck(actor, moved, dt, { limit = 0.45, nudge = 14 } = {}) {
  if (!actor) return null;
  if (moved >= 1.25) { actor.stuck = Math.max(0, (actor.stuck ?? 0) - dt); return null; }
  actor.stuck = (actor.stuck ?? 0) + dt;
  if (actor.stuck < limit) return null;
  actor.stuck = 0;
  actor.nudgeSide = -(actor.nudgeSide || 1);
  const yaw = (actor.yaw ?? 0) * Math.PI / 180 + actor.nudgeSide * Math.PI / 2;
  return { repath: true, offset: [Math.cos(yaw) * nudge, Math.sin(yaw) * nudge, 0] };
}
