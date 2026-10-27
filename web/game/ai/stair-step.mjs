// Actor stair stepping. The height is the player cvar sv_stepsize (Pmove
// jumpStepSize). The registered fallback is 18; this is not a new cvar.
// Callers that have the live value pass it. Otherwise the fallback is used.
//
// A straight chord across a curved stair (the Kino lobby spirals) falls
// through the open well. Links can grow a polyline of floor samples, stored
// on the link object, not as new graph nodes — node indices are fixed for
// blockers and windows. Samples are baked a few traces at a time and shared
// by every actor that walks the link.

export const ACTOR_STEP_SIZE = 18;
const ACTOR_MINS = Object.freeze([-12, -12, 0]);
const ACTOR_MAXS = Object.freeze([12, 12, 48]);
const ACTOR_MASK = 0x2810011;
const WALK = 0.7;
// Lateral offsets from the chord, in units. 0 is the straight metal stair.
// The wider fans catch a spiral tread beside the well. Each bake call tries
// only a few, so a crowd does not spend the trace budget on one link.
const LATERAL = Object.freeze([0, 48, -48, 96, -96, 144, -144, 200, -200]);
const BAKES_PER_CALL = 3;

export function actorStepSize(source) {
  const n = Number(source?.sv_stepsize ?? source?.stepSize ?? source?.jumpStepSize);
  return Number.isFinite(n) && n >= 0 && n <= 64 ? n : ACTOR_STEP_SIZE;
}

// Spread stair traces across ticks. A quarter of the ids trace on a given
// tick, so two probes each stay inside a 24-trace crowd budget.
export function stairTraceTurn(id, tick) {
  const n = (Number(id) || 0) + (Number(tick) || 0);
  return ((n % 4) + 4) % 4 === 0;
}

function callTrace(trace, start, end) {
  if (typeof trace !== 'function') return null;
  let hit;
  try { hit = trace({ start, end, mins: ACTOR_MINS, maxs: ACTOR_MAXS, mask: ACTOR_MASK }); }
  catch { return null; }
  if (!hit || !Number.isFinite(hit.fraction)) return null;
  return hit;
}

// Down-trace. The reported z is the trace origin at contact, and mins.z is 0,
// so that z is the floor the actor's feet should stand on.
function floorProbe(trace, x, y, z, up, down) {
  const start = [x, y, z + up], end = [x, y, z - down];
  const hit = callTrace(trace, start, end);
  if (!hit) return { traced: false };
  if (hit.startSolid || hit.allSolid) return { traced: true, solid: true };
  if (hit.fraction >= 1) return { traced: true, miss: true };
  if ((hit.normal?.[2] ?? 0) < WALK) return { traced: true, steep: true };
  return { traced: true, z: start[2] + (end[2] - start[2]) * hit.fraction };
}

// Move horizontally by at most `distance`, then stand on a walkable floor
// within one step. A miss is a well or a cliff: stay put instead of falling
// through. Returns null when the trace budget is exhausted so the caller can
// keep its previous step. At most two traces.
export function stepOnStairs(trace, from, to, { stepSize = ACTOR_STEP_SIZE, distance } = {}) {
  if (!from || !to || typeof trace !== 'function') return null;
  const step = Number.isFinite(stepSize) && stepSize >= 0 ? stepSize : ACTOR_STEP_SIZE;
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const horiz = Math.hypot(dx, dy);
  const travel = Math.min(horiz, Math.max(0, distance ?? horiz));
  const f = horiz > 1e-4 ? travel / horiz : 0;
  const x = from[0] + dx * f, y = from[1] + dy * f;
  const probe = floorProbe(trace, x, y, from[2], step, step);
  if (!probe.traced) return null;
  if (probe.z !== undefined && probe.z <= from[2] + step + 0.5 && probe.z >= from[2] - step - 0.5) {
    return { position: [x, y, probe.z], blocked: false, traced: true };
  }
  if (probe.solid || probe.steep || probe.miss) {
    const raised = floorProbe(trace, x, y, from[2] + step, 1, step);
    if (!raised.traced) return null;
    if (raised.z !== undefined && raised.z <= from[2] + step + 0.5 && raised.z >= from[2] - 0.5) {
      return { position: [x, y, raised.z], blocked: false, traced: true, stepped: true };
    }
  }
  return { position: [from[0], from[1], from[2]], blocked: true, traced: true, fell: !probe.solid };
}

// A link that climbs or drops more than a step, but not a sheer traversal.
// Negotiation links (mantles, jump-downs) stay on their own animscripts.
export function stairCandidate(from, to, stepSize = ACTOR_STEP_SIZE) {
  if (!from || !to) return null;
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const horiz = Math.hypot(dx, dy), rise = Math.abs(dz);
  if (horiz < 28 || rise <= stepSize) return null;
  if (rise / horiz > 1.25 || rise > 420) return null;
  return { dx, dy, dz, horiz, steps: Math.max(2, Math.ceil(horiz / 32)) };
}

// One slice of a stair polyline. `link.steps` becomes the points, or false
// when the chord is not a walkable stair (so it is not retried). A null trace
// leaves the bake unfinished. Does not insert graph nodes.
export function advanceStairBake(trace, link, from, to, stepSize = ACTOR_STEP_SIZE) {
  if (!link || link.negotiation) return link?.steps ?? null;
  if (link.steps !== undefined) return link.steps;
  const plan = stairCandidate(from, to, stepSize);
  if (!plan) { link.steps = false; return false; }
  const job = link.bake ?? (link.bake = { sample: 1, lat: 0, best: null, points: [[from[0], from[1], from[2]]] });
  const t = job.sample / plan.steps;
  const baseX = from[0] + plan.dx * t, baseY = from[1] + plan.dy * t;
  const expectedZ = from[2] + plan.dz * t;
  const perpX = -plan.dy / plan.horiz, perpY = plan.dx / plan.horiz;
  const prev = job.points[job.points.length - 1];
  const commit = () => {
    const pick = job.best;
    job.points.push([pick.x, pick.y, pick.z]);
    job.sample += 1;
    job.lat = 0;
    job.best = null;
    if (job.sample > plan.steps) {
      const last = job.points[job.points.length - 1];
      if (Math.hypot(last[0] - to[0], last[1] - to[1]) > 8) job.points.push([to[0], to[1], to[2]]);
      link.steps = job.points;
      link.bake = null;
      return 'done';
    }
    return 'pending';
  };
  let tries = 0;
  let i = job.lat;
  while (i < LATERAL.length && tries < BAKES_PER_CALL) {
    const lat = LATERAL[i];
    const hit = floorProbe(trace, baseX + perpX * lat, baseY + perpY * lat, expectedZ, stepSize, stepSize * 2);
    if (!hit.traced) { job.lat = i; return 'budget'; }
    tries += 1;
    i += 1;
    if (hit.z === undefined) continue;
    if (hit.z < prev[2] - stepSize - 2 || hit.z > prev[2] + stepSize * 4) continue;
    if (Math.abs(hit.z - expectedZ) > stepSize * 3) continue;
    const err = Math.abs(hit.z - expectedZ);
    if (!job.best || err < job.best.err) job.best = { x: baseX + perpX * lat, y: baseY + perpY * lat, z: hit.z, err };
    // A center hit on a straight flight is already on the tread. A spiral
    // lip can be walkable but well off the chord height; keep looking.
    if (job.best.err <= stepSize * 0.35) { job.lat = 0; return commit(); }
  }
  if (i < LATERAL.length) { job.lat = i; return 'pending'; }
  if (job.best) return commit();
  link.steps = false;
  link.bake = null;
  return 'skip';
}

// Walk a baked polyline before the graph node. `linkId` resets the cursor
// when the actor changes links.
export function routePoint(actor, link, nodeOrigin, linkId) {
  if (actor && actor.routeLink !== linkId) { actor.routeLink = linkId; actor.routeVia = 0; }
  const steps = Array.isArray(link?.steps) ? link.steps : null;
  if (!actor || !steps || (actor.routeVia ?? 0) >= steps.length) return { point: nodeOrigin, via: false, steps };
  return { point: steps[actor.routeVia], via: true, steps };
}

export function arriveRoute(actor, steps) {
  if (!actor || !steps) return true;
  actor.routeVia = (actor.routeVia ?? 0) + 1;
  return actor.routeVia >= steps.length;
}

// True once when `actor` has not moved minMove units since the last interval.
// Callers drop the path and skip that link. Stagger the calls so a crowd
// does not all replan on the same tick.
export function noteActorStuck(actor, time, { interval = 0.5, minMove = 8 } = {}) {
  const pos = actor?.pos;
  if (!pos || !Number.isFinite(time)) return false;
  if (!actor.stuckMark) { actor.stuckMark = { at: time, pos: pos.slice() }; return false; }
  if (time - actor.stuckMark.at < interval) return false;
  const moved = Math.hypot(pos[0] - actor.stuckMark.pos[0], pos[1] - actor.stuckMark.pos[1]);
  actor.stuckMark = { at: time, pos: pos.slice() };
  return moved < minMove;
}
