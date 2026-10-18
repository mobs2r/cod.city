// Loose set dressing (chairs, crates, barrels, bins) can be shoved and falls
// back to the floor. Houses, vehicles and other structural static models stay
// fixed. Simulation is separate from rendering: each placement may carry a
// `place(origin)` that moves the already-built mesh.

const LOOSE = /(?:chair|stool|bench|barrel|crate|cardboard|box|trash|garbage|bin|bottle|cone|tyre|tire|bucket|pot|pan|kettle|radio|cooler|picnic|pallet|drum|extinguisher|hydrant|lawnchair|barbecue|grill)/i;
const STRUCTURAL = /(?:building|house|wall|fence|vehicle|veh_|truck|car_|bus_|tree|cliff|sky|pole|door|window|ladder|stair)/i;

export function isLooseProp(placement) {
  const name = String(placement?.name ?? placement?.model ?? '');
  if (!name || STRUCTURAL.test(name) || !LOOSE.test(name)) return false;
  const scale = Number(placement.scale ?? 1);
  return Number.isFinite(scale) && scale > 0.15 && scale < 6;
}

function groundZ(trace, origin, radius) {
  const start = [origin[0], origin[1], origin[2] + 8];
  const end = [origin[0], origin[1], origin[2] - 160];
  let hit = null;
  try { hit = trace?.({ start, end, mins: [-radius, -radius, 0], maxs: [radius, radius, radius], mask: 0x2810011 }); }
  catch { hit = null; }
  if (!hit || hit.startSolid || hit.fraction >= 1) return origin[2];
  return start[2] + (end[2] - start[2]) * hit.fraction;
}

export function createLooseProps({ trace = null, placements = [], radius = 14 } = {}) {
  const bodies = [];
  for (const placement of placements) {
    if (!isLooseProp(placement) || !Array.isArray(placement.origin) || placement.origin.length < 3) continue;
    const origin = placement.origin.slice(0, 3);
    if (!origin.every(Number.isFinite)) continue;
    bodies.push({
      id: bodies.length,
      name: placement.name ?? placement.model,
      origin,
      velocity: [0, 0, 0],
      rest: groundZ(trace, origin, radius),
      radius,
      asleep: false,
      place: typeof placement.place === 'function' ? placement.place : null,
    });
  }
  function move(body, next) {
    let hit = null;
    try {
      hit = trace?.({ start: body.origin, end: next, mins: [-body.radius, -body.radius, 0], maxs: [body.radius, body.radius, body.radius * 2], mask: 0x2810011 });
    } catch { hit = null; }
    if (!hit || hit.startSolid) return body.origin.slice();
    if (hit.fraction >= 1) return next;
    return body.origin.map((n, i) => n + (next[i] - n) * Math.max(0, hit.fraction - 0.02));
  }
  return {
    get count() { return bodies.length; },
    get bodies() { return bodies; },
    step(dt, players = []) {
      const stepDt = Math.min(0.05, Math.max(0, Number(dt) || 0));
      if (!stepDt) return;
      for (const body of bodies) {
        for (const player of players) {
          const pos = player?.position ?? player;
          if (!Array.isArray(pos) || pos.length < 3) continue;
          const dx = body.origin[0] - pos[0], dy = body.origin[1] - pos[1];
          const d = Math.hypot(dx, dy);
          if (d > body.radius + 20 || Math.abs((pos[2] ?? 0) - body.origin[2]) > 90) continue;
          const n = d < 1 ? 0 : d;
          body.velocity[0] += (n ? dx / n : 1) * 220;
          body.velocity[1] += (n ? dy / n : 0) * 220;
          body.velocity[2] = Math.max(body.velocity[2], 40);
          body.asleep = false;
        }
        if (body.asleep) continue;
        body.velocity[2] -= 800 * stepDt;
        body.velocity[0] *= Math.max(0, 1 - 3.2 * stepDt);
        body.velocity[1] *= Math.max(0, 1 - 3.2 * stepDt);
        const wished = body.origin.map((n, i) => n + body.velocity[i] * stepDt);
        const moved = move(body, wished);
        if (Math.abs(moved[0] - wished[0]) > 0.4) body.velocity[0] *= -0.25;
        if (Math.abs(moved[1] - wished[1]) > 0.4) body.velocity[1] *= -0.25;
        if (body.velocity[2] <= 0 && moved[2] <= body.rest + 1.5) { moved[2] = body.rest; body.velocity[2] = 0; }
        body.origin = moved;
        const speed = Math.hypot(body.velocity[0], body.velocity[1], body.velocity[2]);
        if (speed < 6 && Math.abs(body.origin[2] - body.rest) < 0.8) {
          body.asleep = true;
          body.velocity = [0, 0, 0];
          body.origin[2] = body.rest;
        }
        try { body.place?.(body.origin); } catch { /* a missing mesh does not stop the sim */ }
      }
      for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i], b = bodies[j];
        if (Math.abs(a.origin[2] - b.origin[2]) > 40) continue;
        let dx = b.origin[0] - a.origin[0], dy = b.origin[1] - a.origin[1], d = Math.hypot(dx, dy);
        const min = a.radius + b.radius;
        if (d >= min) continue;
        if (d < 1e-3) { dx = 1; dy = 0; d = 1; }
        const push = (min - d) / 2;
        a.origin[0] -= dx / d * push; a.origin[1] -= dy / d * push;
        b.origin[0] += dx / d * push; b.origin[1] += dy / d * push;
        a.asleep = b.asleep = false;
      }
    },
  };
}
