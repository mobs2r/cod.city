// Combat Training movement for multiplayer bots. Campaign and Survival keep the
// shared infantry brain; only mp-bots.mjs installs these hooks.
// Hull and mask match the player (kino-pmove MASK_PLAYERSOLID / stand hull) so
// bots stop on the same brushes and props the player cannot walk through.
// Difficulty extras are APPROXIMATED from PC BO1 Combat Training: recruits
// strafe slowly and hold still longer; hardened bots snap between positions.

export const BOT_MASK = 0x2810011;
export const BOT_HULL = Object.freeze({
  stand: Object.freeze({ mins: Object.freeze([-15, -15, 0]), maxs: Object.freeze([15, 15, 70]) }),
  crouch: Object.freeze({ mins: Object.freeze([-15, -15, 0]), maxs: Object.freeze([15, 15, 50]) }),
});

const hullOf = stance => BOT_HULL[stance] ?? BOT_HULL.stand;

function boxTrace(trace, start, end, hull) {
  try { const hit = trace({ start, end, mins: hull.mins, maxs: hull.maxs, mask: BOT_MASK }); return Number.isFinite(hit?.fraction) && hit.fraction >= 0 && hit.fraction <= 1 ? hit : null; }
  catch { return null; }
}

// Sight-only stubs return fraction 0 without a normal. Those are not geometry.
function blocked(hit) {
  if (!hit) return false;
  if (hit.startSolid || hit.allSolid) return true;
  if (hit.fraction >= 0.999) return false;
  const n = hit.normal;
  return Array.isArray(n) && n[0] * n[0] + n[1] * n[1] + n[2] * n[2] > 0.25;
}

// Slide a wished step along the first solid plane. One step-up of sv_stepsize
// (default 18, the same curb the player uses), then back down onto a walkable
// surface. A clear step also snaps down by that height so a stair descent
// does not leave the bot floating. A failed collision query never authorizes
// walking through a solid prop.
const BOT_STEP = 18;
function snapDown(trace, pos, hull, step) {
  if (!(step > 0)) return pos;
  const end = [pos[0], pos[1], pos[2] - step];
  const down = boxTrace(trace, pos, end, hull);
  if (!down || down.startSolid || down.allSolid || down.fraction >= 1 || (down.normal?.[2] ?? 0) < 0.7) return pos;
  const z = pos[2] + (end[2] - pos[2]) * down.fraction;
  if (!(z < pos[2] - 0.5)) return pos;
  return [pos[0], pos[1], z];
}
export function slideBotMove(trace, from, to, stance = 'stand', stepping = false, stepSize = BOT_STEP) {
  if (!trace || !from || !to) return (to ?? from).slice();
  const step = Number.isFinite(stepSize) && stepSize >= 0 && stepSize <= 64 ? stepSize : BOT_STEP;
  const hull = hullOf(stance);
  const delta = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const dist = Math.hypot(delta[0], delta[1], delta[2]);
  if (dist < 1e-4) return from.slice();
  const hit = boxTrace(trace, from, to, hull);
  if (!hit) return from.slice();
  if (!blocked(hit)) return stepping ? to.slice() : snapDown(trace, to.slice(), hull, step);
  if (hit.startSolid || hit.allSolid) {
    if (stepping) return from.slice(); // Never climb repeatedly through embedded geometry.
    const up = [from[0], from[1], from[2] + step];
    const lift = boxTrace(trace, from, up, hull);
    if (lift && !lift.startSolid && !lift.allSolid && lift.fraction > 0.25) {
      const raised = from.map((n, i) => n + (up[i] - n) * Math.min(1, lift.fraction));
      return slideBotMove(trace, raised, [to[0], to[1], raised[2]], stance, true, step);
    }
    return from.slice();
  }
  if (!stepping) {
    const stepped = [from[0], from[1], from[2] + step];
    const up = boxTrace(trace, from, stepped, hull);
    if (up && !up.startSolid && !up.allSolid && up.fraction > 0.9) {
      const over = slideBotMove(trace, stepped, [to[0], to[1], stepped[2]], stance, true, step);
      if (Math.hypot(over[0] - from[0], over[1] - from[1]) > dist * hit.fraction + 1) {
        const end = [over[0], over[1], from[2] - step], down = boxTrace(trace, over, end, hull);
        if (down && !down.startSolid && !down.allSolid && down.fraction < 1 && down.normal?.[2] >= .7) return over.map((n, i) => n + (end[i] - n) * down.fraction);
      }
    }
  }
  const stop = from.map((n, i) => n + delta[i] * Math.max(0, hit.fraction - 0.02));
  const nx = hit.normal?.[0] ?? 0, ny = hit.normal?.[1] ?? 0;
  const remain = [to[0] - stop[0], to[1] - stop[1]];
  const along = remain[0] * nx + remain[1] * ny;
  const slide = [stop[0] + remain[0] - nx * along, stop[1] + remain[1] - ny * along, stop[2]];
  const second = boxTrace(trace, stop, slide, hull);
  if (!second || second.startSolid || second.allSolid) return stop;
  if (!blocked(second)) return slide;
  return stop.map((n, i) => n + (slide[i] - n) * Math.max(0, second.fraction - 0.02));
}

export function strafeWish(bot, dt) {
  const speed = bot.tier?.strafe ?? 0;
  if (!speed || !bot.pos) return null;
  const yaw = (bot.yaw ?? 0) * Math.PI / 180, dir = bot.strafeSide || 1;
  return [bot.pos[0] - Math.sin(yaw) * dir * speed * dt, bot.pos[1] + Math.cos(yaw) * dir * speed * dt, bot.pos[2]];
}

// Keep a strafe inside a capture radius. Hardened bots sidestep fast enough to
// walk off a hardpoint; clamping the wish is what lets them strafe on the point.
export function clampToDisc(pos, origin, radius) {
  if (!pos || !origin || !(radius > 0)) return pos ? pos.slice() : pos;
  const dx = pos[0] - origin[0], dy = pos[1] - origin[1], dist = Math.hypot(dx, dy);
  if (dist <= radius || dist < 1e-4) return pos.slice();
  const scale = radius / dist;
  return [origin[0] + dx * scale, origin[1] + dy * scale, pos[2]];
}

// A node counts as cover when a chest-height trace toward the enemy is blocked.
export function pickCoverNode(graph, trace, from, enemy, { stance = 'stand', maxDist = 520 } = {}) {
  if (!graph || !trace || !from || !enemy) return -1;
  const found = graph.nearest(from, { maxDist, maxDz: 140, limit: 10 });
  const indices = Array.isArray(found) ? found : [];
  const eye = stance === 'crouch' ? 40 : 36;
  let best = -1, bestScore = Infinity;
  for (const i of indices) {
    const o = graph.nodes[i].origin;
    if (Math.hypot(o[0] - enemy[0], o[1] - enemy[1]) < 90) continue;
    const hit = trace({ start: [o[0], o[1], o[2] + eye], end: [enemy[0], enemy[1], enemy[2] + 48], mask: 1 });
    if (!hit || hit.startSolid || hit.fraction >= 0.82) continue;
    const score = Math.hypot(o[0] - from[0], o[1] - from[1]) + hit.fraction * 200;
    if (score < bestScore) { best = i; bestScore = score; }
  }
  return best;
}

// A nearby path node whose straight line is not blocked, biased toward the enemy.
export function pickDetourNode(graph, trace, from, prefer, stance = 'stand') {
  if (!graph || !from) return -1;
  const found = graph.nearest(from, { maxDist: 900, maxDz: 180, limit: 18 });
  const indices = Array.isArray(found) ? found : [];
  const hull = hullOf(stance);
  let best = -1, score = Infinity;
  for (const i of indices) {
    const o = graph.nodes[i].origin;
    const dist = Math.hypot(o[0] - from[0], o[1] - from[1]);
    if (dist < 36) continue;
    if (trace) {
      const hit = trace({ start: [from[0], from[1], from[2] + 36], end: [o[0], o[1], o[2] + 36], mins: hull.mins, maxs: hull.maxs, mask: BOT_MASK });
      if (hit && (hit.startSolid || hit.fraction < 0.92)) continue;
    }
    const preferD = prefer ? Math.hypot(o[0] - prefer[0], o[1] - prefer[1]) : 0;
    const s = preferD + dist * 0.15;
    if (s < score) { score = s; best = i; }
  }
  return best;
}
