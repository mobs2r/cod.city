// Multiplayer killstreaks. UAV is a timed radar sweep. RC-XD is a driven
// charge: its own camera, world collision, click / contact / timeout
// detonation, and it can be shot down. Predator is a high-altitude missile
// steered on the horizontal axes, with a boost and an impact blast.
// Neither is a retail script port. The host client is the authority, matching
// the rest of this multiplayer loop.

export const STREAKS = Object.freeze([
  { id: 'uav', kills: 3, name: 'UAV', auto: true, seconds: 30 },
  { id: 'rcxd', kills: 4, name: 'RC-XD' },
  { id: 'predator', kills: 5, name: 'Predator Missile' },
]);

export const STREAK_CHOICES = Object.freeze([
  { id: 'uav', name: 'UAV' },
  { id: 'rcxd', name: 'RC-XD' },
  { id: 'predator', name: 'Predator Missile' },
  { id: 'none', name: 'None' },
]);

export const STREAK_SLOTS = Object.freeze([3, 4, 5]);
const DEFAULT_STREAK_IDS = Object.freeze(['uav', 'rcxd', 'predator']);

export const RCXD = Object.freeze({ health: 150, lifetime: 22, radius: 260, damage: 180, speed: 280, turnRate: 2.5 });
export const PREDATOR = Object.freeze({ height: 2800, radius: 360, damage: 250, lifetime: 12, boost: 700 });

export const streakLabel = id => STREAK_CHOICES.find(entry => entry.id === id)?.name ?? 'None';

export function streakWeapon(kind) {
  return kind === 'predator' ? 'predator_missile' : 'rcxd';
}

// Three slots, at 3 / 4 / 5 kills. Unknown ids fall back to the default package.
// A streak can only be equipped once; a duplicate becomes the next free default, or None.
export function normalizeStreakLoadout(value) {
  const used = new Set();
  return STREAK_SLOTS.map((_, index) => {
    const raw = Array.isArray(value) ? value[index] : undefined;
    const known = raw === 'none' || STREAKS.some(streak => streak.id === raw);
    let id = known ? raw : DEFAULT_STREAK_IDS[index];
    if (id !== 'none' && used.has(id)) id = DEFAULT_STREAK_IDS.find(streak => !used.has(streak)) ?? 'none';
    if (id !== 'none') used.add(id);
    return id;
  });
}

export function streakTable(ids) {
  return normalizeStreakLoadout(ids).map((id, index) => {
    if (id === 'none') return null;
    const base = STREAKS.find(streak => streak.id === id);
    return base ? { ...base, kills: STREAK_SLOTS[index] } : null;
  }).filter(Boolean);
}

export function canonTeam(team) {
  if (team === 0 || team === 'allies' || team === '0') return 'allies';
  if (team === 1 || team === 'axis' || team === '1') return 'axis';
  if (team == null) return null;
  return String(team);
}

export function sameTeam(a, b) {
  const left = canonTeam(a), right = canonTeam(b);
  if (left == null || right == null || left === 'ffa' || right === 'ffa') return false;
  return left === right;
}

export function createStreaks({ now = () => 0, list = null } = {}) {
  const table = list ?? STREAKS;
  let kills = 0, uavUntil = 0;
  const ready = new Set();
  return {
    award() {
      kills++;
      const earned = [];
      for (const streak of table) if (kills === streak.kills) {
        earned.push(streak.id);
        if (streak.auto) uavUntil = Math.max(uavUntil, now() + streak.seconds);
        else ready.add(streak.id);
      }
      return { kills, earned, uav: uavUntil > now() };
    },
    break() { kills = 0; ready.clear(); },
    get kills() { return kills; },
    get uav() { return uavUntil > now(); },
    get uavUntil() { return uavUntil; },
    ready: () => [...ready],
    has: id => ready.has(id),
    take(id) { if (!ready.has(id)) return false; ready.delete(id); return true; },
  };
}

export function createRcXd({ origin, yaw = 0, owner = null, team = null } = {}) {
  return {
    kind: 'rcxd', id: `${owner ?? 'local'}:rcxd`, owner, team: canonTeam(team),
    pos: origin.slice(), yaw, speed: 0, age: 0, alive: true, exploded: false, destroyed: false,
    health: RCXD.health, maxHealth: RCXD.health,
  };
}

const CAR_HULL = Object.freeze({ mins: [-14, -10, 2], maxs: [14, 10, 16] });

function moveCar(car, next, trace) {
  const lifted = z => [0, 0, z];
  const start = car.pos.map((n, i) => n + lifted(8)[i]);
  const end = [next[0], next[1], car.pos[2] + 8];
  let hit = null;
  try { hit = trace({ start, end, mins: CAR_HULL.mins, maxs: CAR_HULL.maxs, mask: 0x2810011, skipActors: true }); }
  catch { hit = null; }
  if (!hit || hit.startSolid || hit.allSolid) { car.speed = 0; return; }
  if (hit.fraction >= 0.999) {
    car.pos[0] = next[0]; car.pos[1] = next[1];
  } else {
    const stopAt = Math.max(0, hit.fraction - 0.08);
    const stop = [start[0] + (end[0] - start[0]) * stopAt, start[1] + (end[1] - start[1]) * stopAt, car.pos[2]];
    const nx = hit.normal?.[0] ?? 0, ny = hit.normal?.[1] ?? 0;
    const remain = [next[0] - stop[0], next[1] - stop[1]];
    const along = remain[0] * nx + remain[1] * ny;
    const slide = [stop[0] + remain[0] - nx * along, stop[1] + remain[1] - ny * along, car.pos[2]];
    let second = null;
    try { second = trace({ start: [stop[0], stop[1], stop[2] + 8], end: [slide[0], slide[1], slide[2] + 8], mins: CAR_HULL.mins, maxs: CAR_HULL.maxs, mask: 0x2810011, skipActors: true }); }
    catch { second = null; }
    const landed = !second || second.startSolid ? stop : second.fraction >= 0.999 ? slide : stop.map((n, i) => n + (slide[i] - n) * Math.max(0, second.fraction - 0.08));
    car.pos[0] = landed[0]; car.pos[1] = landed[1];
    car.speed *= 0.35;
  }
  try {
    const from = [car.pos[0], car.pos[1], car.pos[2] + 36];
    const to = [car.pos[0], car.pos[1], car.pos[2] - 720];
    const ground = trace({ start: from, end: to, mask: 0x2810011, skipActors: true });
    if (ground && !ground.startSolid && ground.fraction < 1 && ground.fraction > 0) car.pos[2] = from[2] + (to[2] - from[2]) * ground.fraction;
  } catch { /* keep the last height */ }
}

function hostile(car, contact) {
  if (!contact || contact.dead || contact.id === car.owner) return false;
  if (sameTeam(car.team, contact.team)) return false;
  return true;
}

export function stepRcXd(car, dt, { forward = 0, turn = 0, speed = RCXD.speed, turnRate = RCXD.turnRate, contacts = [], radius = 42, trace = null, detonate = false } = {}) {
  if (!car.alive) return car;
  car.age += dt;
  car.yaw += turn * turnRate * dt;
  car.speed += ((forward * speed) - car.speed) * Math.min(1, dt * 6);
  const next = [car.pos[0] + Math.cos(car.yaw) * car.speed * dt, car.pos[1] + Math.sin(car.yaw) * car.speed * dt, car.pos[2]];
  if (trace) moveCar(car, next, trace);
  else car.pos = next;
  const bumped = contacts.some(contact => hostile(car, contact) && Math.hypot((contact.position?.[0] ?? 0) - car.pos[0], (contact.position?.[1] ?? 0) - car.pos[1]) < radius && Math.abs((contact.position?.[2] ?? 0) - car.pos[2]) < 80);
  if (detonate || bumped || car.age > RCXD.lifetime || car.health <= 0) {
    car.alive = false; car.exploded = true;
    if (car.health <= 0) car.destroyed = true;
  }
  return car;
}

// A bullet segment against the car's body. Fraction matches a world trace (0 at the muzzle, 1 at the end).
export function rcxdRay(car, start, end) {
  if (!car?.alive || car.kind !== 'rcxd' || !start || !end) return null;
  const dx = end[0] - start[0], dy = end[1] - start[1], dz = end[2] - start[2];
  const mx = start[0] - car.pos[0], my = start[1] - car.pos[1];
  const reach = 20, A = dx * dx + dy * dy;
  if (A < 1e-6) return null;
  const B = 2 * (mx * dx + my * dy), C = mx * mx + my * my - reach * reach, disc = B * B - 4 * A * C;
  if (disc < 0) return null;
  const fraction = (-B - Math.sqrt(disc)) / (2 * A);
  if (fraction < 0 || fraction > 1) return null;
  const z = start[2] + dz * fraction;
  if (z < car.pos[2] - 2 || z > car.pos[2] + 26) return null;
  return { fraction, point: [start[0] + dx * fraction, start[1] + dy * fraction, z], normal: [0, 0, 1] };
}

export function damageRcXd(car, amount) {
  if (!car?.alive || car.kind !== 'rcxd') return false;
  car.health -= Math.max(0, Math.min(200, Number(amount) || 0));
  if (car.health > 0) return false;
  car.health = 0; car.alive = false; car.exploded = true; car.destroyed = true;
  return true;
}

// Point the nose at a target. Detonate when the contact radius would already explode it.
export function driveRcXd(car, target) {
  if (!target?.position) return { forward: 1, turn: 0, detonate: false };
  const dx = target.position[0] - car.pos[0], dy = target.position[1] - car.pos[1];
  const want = Math.atan2(dy, dx);
  let diff = want - car.yaw;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const dist = Math.hypot(dx, dy);
  return { forward: Math.abs(diff) > 1.15 ? 0.45 : 1, turn: Math.max(-1, Math.min(1, diff / 0.55)), detonate: dist < 78 };
}

export function createPredator({ aim, height = PREDATOR.height, yaw = 0, owner = null, team = null } = {}) {
  const cruise = 160;
  return {
    kind: 'predator', id: `${owner ?? 'local'}:predator`, owner, team: canonTeam(team),
    pos: [aim[0], aim[1], (aim[2] ?? 0) + height],
    vel: [Math.cos(yaw) * cruise, Math.sin(yaw) * cruise, -640],
    age: 0, alive: true, exploded: false, boosting: false,
  };
}

export function stepPredator(missile, dt, { steerX = 0, steerY = 0, trace, accel = 900, boost = false } = {}) {
  if (!missile.alive) return missile;
  missile.age += dt;
  const limit = boost ? 860 : 480;
  missile.vel[0] = Math.max(-limit, Math.min(limit, missile.vel[0] + steerX * accel * dt));
  missile.vel[1] = Math.max(-limit, Math.min(limit, missile.vel[1] + steerY * accel * dt));
  missile.vel[2] -= (boost ? 980 : 280) * dt;
  if (boost && missile.age > 0.25) {
    const horiz = Math.hypot(missile.vel[0], missile.vel[1]) || 1;
    missile.vel[0] += missile.vel[0] / horiz * PREDATOR.boost * dt;
    missile.vel[1] += missile.vel[1] / horiz * PREDATOR.boost * dt;
    missile.boosting = true;
  } else missile.boosting = false;
  const next = missile.pos.map((n, i) => n + missile.vel[i] * dt);
  let exploded = (!trace && next[2] <= 8) || missile.age > PREDATOR.lifetime;
  if (trace && !exploded) {
    let hit = null;
    try { hit = trace({ start: missile.pos, end: next, mask: 1, skipActors: true }); }
    catch { hit = null; }
    if (hit && !hit.startSolid && hit.fraction < 1) {
      missile.pos = missile.pos.map((n, i) => n + (next[i] - missile.pos[i]) * hit.fraction);
      exploded = true;
    }
  }
  if (!exploded) missile.pos = next;
  if (exploded) { missile.alive = false; missile.exploded = true; }
  return missile;
}

// Steer the horizontal velocity toward a target and boost once the missile is committed.
export function steerPredator(missile, target) {
  if (!target?.position) return { steerX: 0, steerY: 0, boost: missile.age > 1.4 };
  const dx = target.position[0] - missile.pos[0], dy = target.position[1] - missile.pos[1];
  const dist = Math.hypot(dx, dy) || 1;
  const desired = 420;
  return {
    steerX: Math.max(-1, Math.min(1, (dx / dist) * desired - missile.vel[0]) / desired),
    steerY: Math.max(-1, Math.min(1, (dy / dist) * desired - missile.vel[1]) / desired),
    boost: dist < 700 || missile.age > 1.6,
  };
}

export function blastTargets(origin, radius, targets, { amount = 200, min = 40, trace = null } = {}) {
  const hits = [];
  for (const target of targets) {
    if (!target || target.dead || !target.position) continue;
    const d = Math.hypot(target.position[0] - origin[0], target.position[1] - origin[1], (target.position[2] ?? 0) - (origin[2] ?? 0));
    if (d > radius) continue;
    if (trace) {
      let wall = null;
      const start = [origin[0], origin[1], (origin[2] ?? 0) + 16];
      const end = [target.position[0], target.position[1], (target.position[2] ?? 0) + 42];
      try { wall = trace({ start, end, mask: 1, skipActors: true }); }
      catch { continue; }
      if (!wall || wall.startSolid || wall.allSolid || wall.fraction < 0.9999) continue;
    }
    const damage = Math.round(amount - (amount - min) * (d / radius));
    hits.push({ id: target.id, handle: target.handle, position: target.position, distance: d, damage, team: target.team ?? null });
  }
  return hits;
}

export function vehicleCamera(body) {
  if (!body?.pos || (!body.alive && !body.exploded)) return null;
  if (body.kind === 'rcxd') {
    const back = 110, up = 48;
    const pos = [body.pos[0] - Math.cos(body.yaw) * back, body.pos[1] - Math.sin(body.yaw) * back, body.pos[2] + up];
    const look = [body.pos[0] + Math.cos(body.yaw) * 40, body.pos[1] + Math.sin(body.yaw) * 40, body.pos[2] + 10];
    const dx = look[0] - pos[0], dy = look[1] - pos[1], dz = look[2] - pos[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    return { position: pos, forward: [dx / len, dy / len, dz / len], fov: 68, hideViewmodel: true, yaw: body.yaw, pitch: 0.42 };
  }
  const vel = body.vel ?? [0, 0, -1];
  const len = Math.hypot(vel[0], vel[1], vel[2]) || 1;
  const forward = [vel[0] / len, vel[1] / len, vel[2] / len];
  const pos = [body.pos[0] - forward[0] * 22, body.pos[1] - forward[1] * 22, body.pos[2] - forward[2] * 22];
  const horiz = Math.hypot(forward[0], forward[1]) || 1;
  return { position: pos, forward, fov: 66, hideViewmodel: true, yaw: Math.atan2(forward[1], forward[0]), pitch: Math.atan2(-forward[2], horiz) };
}
