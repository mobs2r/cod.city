// CS:GO-style grenade throw and bounce, from published behavior (not Source
// code). Units match this game: gravity 800, speeds in units per second.
// Overhand is primary, underhand is secondary, both buttons is the medium throw.
// The throw adds the player's velocity. The fuse runs from release.

export const GRENADE_GRAVITY = 800;
export const GRENADE_RESTITUTION = 0.45;
export const GRENADE_TANGENT_KEEP = 0.78;
export const GRENADE_SLIDE_FRICTION = 220;
export const GRENADE_ROLL_FRICTION = 380;
export const GRENADE_STOP_SPEED = 18;
export const GRENADE_SKIN = 0.75;
export const GRENADE_MAX_STEP = 4;

// Public throw speeds. A full throw at these units lands on a long arc inside
// a typical fuse; the lob dies in front of the player.
export const GRENADE_THROWS = Object.freeze({
  overhand: { speed: 1100, up: 70, drop: 0 },
  medium: { speed: 720, up: 150, drop: 8 },
  underhand: { speed: 430, up: 210, drop: 24 },
});

const hypot = v => Math.hypot(v[0], v[1], v[2]);

export function throwMode({ primary = false, secondary = false } = {}) {
  if (primary && secondary) return 'medium';
  if (secondary) return 'underhand';
  return 'overhand';
}

export function viewDirection(yaw = 0, pitch = 0) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  return [cp * Math.cos(yaw), cp * Math.sin(yaw), -sp];
}

// origin/velocity for a release. Player velocity is added in full.
export function grenadeRelease({ yaw = 0, pitch = 0, eye, playerVelocity = [0, 0, 0], primary = false, secondary = false, mode = null } = {}) {
  if (!eye || eye.length !== 3 || !eye.every(Number.isFinite)) throw new Error('Grenade release needs an eye position.');
  const style = mode && GRENADE_THROWS[mode] ? mode : throwMode({ primary, secondary });
  const spec = GRENADE_THROWS[style];
  const forward = viewDirection(yaw, pitch);
  const inherit = [0, 1, 2].map(i => Number.isFinite(playerVelocity[i]) ? playerVelocity[i] : 0);
  return {
    mode: style,
    origin: [eye[0], eye[1], eye[2] - spec.drop],
    velocity: [
      forward[0] * spec.speed + inherit[0],
      forward[1] * spec.speed + inherit[1],
      forward[2] * spec.speed + spec.up + inherit[2],
    ],
  };
}

function miss() {
  return { fraction: 1, normal: [0, 0, 1], startSolid: false, allSolid: false };
}

// One swept move. Substeps stay shorter than a thin brush so the grenade
// cannot skip a wall between samples. Floors slide and roll; hard hits bounce.
export function integrateGrenade(body, dt, trace) {
  if (!(dt > 0) || body.stuck || body.alive === false) return body;
  let left = Math.min(dt, 0.1);
  let guard = 0;
  while (left > 1e-5 && guard++ < 24) {
    const speed = hypot(body.vel);
    const slice = Math.min(left, speed > 1 ? Math.min(left, GRENADE_MAX_STEP / speed) : left);
    body.vel[2] -= GRENADE_GRAVITY * slice;
    const next = body.pos.map((p, i) => p + body.vel[i] * slice);
    let hit = miss();
    try { hit = trace?.({ start: body.pos, end: next, mins: [-2.5, -2.5, -2.5], maxs: [2.5, 2.5, 2.5], mask: 0x2810011, skipActors: true }) ?? miss(); }
    catch { hit = miss(); }
    if (hit.startSolid || hit.allSolid) {
      const n = body.normal ?? [0, 0, 1];
      for (let k = 0; k < 3; k++) body.pos[k] += n[k] * (GRENADE_SKIN + 0.5);
      body.vel = body.vel.map((v, k) => v * 0.5 + n[k] * 40);
      left -= slice;
      continue;
    }
    if (hit.fraction < 1) {
      const n = hit.normal?.length === 3 ? hit.normal : [0, 0, 1];
      const point = body.pos.map((p, i) => p + (next[i] - body.pos[i]) * Math.max(0, hit.fraction));
      body.pos = point.map((p, k) => p + n[k] * GRENADE_SKIN);
      body.normal = n.slice();
      if (body.sticky) {
        body.stuck = true; body.vel = [0, 0, 0]; body.motion = 'stuck';
        return body;
      }
      const vn = body.vel[0] * n[0] + body.vel[1] * n[1] + body.vel[2] * n[2];
      const tangent = body.vel.map((v, k) => v - vn * n[k]);
      const impact = Math.max(0, -vn);
      const floor = n[2] > 0.7;
      if (floor && impact < 110) {
        const tSpeed = hypot(tangent);
        const mu = tSpeed < 160 ? GRENADE_ROLL_FRICTION : GRENADE_SLIDE_FRICTION;
        const drop = Math.min(tSpeed, mu * slice);
        const scale = tSpeed > 1 ? Math.max(0, tSpeed - drop) / tSpeed : 0;
        body.vel = tangent.map(v => v * scale);
        body.motion = tSpeed < 160 ? 'roll' : 'slide';
        if (hypot(body.vel) < GRENADE_STOP_SPEED) { body.vel = [0, 0, 0]; body.motion = 'rest'; }
      } else {
        const rest = floor && impact < 50 ? 0.15 : GRENADE_RESTITUTION;
        const bounce = vn < 0 ? -vn * rest : 0;
        body.vel = tangent.map((v, k) => v * GRENADE_TANGENT_KEEP + n[k] * bounce);
        body.motion = 'bounce';
        if (floor && hypot(body.vel) < GRENADE_STOP_SPEED) { body.vel = [0, 0, 0]; body.motion = 'rest'; }
      }
      left -= slice * Math.max(0.08, hit.fraction);
      continue;
    }
    body.pos = next;
    if (body.motion !== 'rest') body.motion = 'fly';
    left -= slice;
  }
  return body;
}

// Predict an arc without mutating the caller. Stops at the fuse or a rest.
export function predictGrenadeArc({ origin, velocity, fuse = 3.2, sticky = false, trace, maxPoints = 48 } = {}) {
  const body = { pos: origin.slice(), vel: velocity.slice(), sticky, stuck: false, alive: true, motion: 'fly', normal: [0, 0, 1] };
  const points = [origin.slice()];
  const step = 1 / 30;
  let time = 0;
  let landing = null;
  while (time < fuse && points.length < maxPoints && body.alive && !body.stuck) {
    integrateGrenade(body, step, trace);
    time += step;
    const last = points[points.length - 1];
    if (Math.hypot(body.pos[0] - last[0], body.pos[1] - last[1], body.pos[2] - last[2]) > 8) points.push(body.pos.slice());
    if (!landing && (body.motion === 'rest' || body.motion === 'stuck' || body.motion === 'slide' || body.motion === 'roll')) landing = body.pos.slice();
  }
  if (!landing) landing = body.pos.slice();
  points.push(body.pos.slice());
  return { points, landing, time };
}

export function createGrenadeWorld() {
  const live = [];
  const trails = [];
  let serial = 1;
  return {
    get list() { return live; },
    throw({ owner, slot = 'lethal', name = 'Frag', origin, velocity, fuse = 3.2, radius = 220, damage = 150, sticky = false, effect = 'damage' }) {
      if (!origin || !velocity) return null;
      const grenade = {
        id: serial++, owner, slot, name, effect, radius, damage, sticky, stuck: false, alive: true,
        fuse, pos: origin.slice(), vel: velocity.slice(), normal: [0, 0, 1], motion: 'fly',
        path: [origin.slice()],
      };
      live.push(grenade);
      return grenade.id;
    },
    step(dt, trace) {
      const events = [];
      if (!(dt > 0)) return events;
      for (let i = live.length - 1; i >= 0; i--) {
        const g = live[i];
        g.fuse -= dt;
        if (!g.stuck) integrateGrenade(g, dt, trace);
        const last = g.path[g.path.length - 1];
        if (!last || Math.hypot(g.pos[0] - last[0], g.pos[1] - last[1], g.pos[2] - last[2]) > 6) {
          g.path.push(g.pos.slice());
          if (g.path.length > 64) g.path.shift();
        }
        if (g.fuse <= 0) {
          live.splice(i, 1);
          const event = { id: g.id, owner: g.owner, slot: g.slot, name: g.name, effect: g.effect, origin: g.pos.slice(), radius: g.radius, damage: g.damage, path: g.path.slice() };
          trails.push({ ...event, until: 20 });
          events.push(event);
        }
      }
      for (let i = trails.length - 1; i >= 0; i--) {
        trails[i].until -= dt;
        if (trails[i].until <= 0) trails.splice(i, 1);
      }
      return events;
    },
    snapshot() {
      return live.map(g => ({ id: g.id, owner: g.owner, slot: g.slot, name: g.name, effect: g.effect, pos: g.pos.slice(), vel: g.vel.slice(), fuse: g.fuse, stuck: g.stuck }));
    },
    trails(nowSeconds = 20) {
      return trails.filter(t => t.until > 0 && t.until <= nowSeconds).map(t => ({ id: t.id, path: t.path, until: t.until, effect: t.effect }));
    },
  };
}
