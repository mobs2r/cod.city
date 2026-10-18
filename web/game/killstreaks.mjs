// Multiplayer killstreak prototypes. UAV is a timed radar sweep. RC-XD is a
// driven charge that explodes on command, contact or timeout. Predator is a
// falling missile steered on the horizontal axes. Neither is a retail script port.

export const STREAKS = Object.freeze([
  { id: 'uav', kills: 3, name: 'UAV', auto: true, seconds: 30 },
  { id: 'rcxd', kills: 4, name: 'RC-XD' },
  { id: 'predator', kills: 5, name: 'Predator Missile' },
]);

export function createStreaks({ now = () => 0 } = {}) {
  let kills = 0, uavUntil = 0;
  const ready = new Set();
  return {
    award() {
      kills++;
      const earned = [];
      for (const streak of STREAKS) if (kills === streak.kills) {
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
    take(id) { if (!ready.has(id)) return false; ready.delete(id); return true; },
  };
}

export function createRcXd({ origin, yaw = 0 }) {
  return { kind: 'rcxd', pos: origin.slice(), yaw, speed: 0, age: 0, alive: true, exploded: false };
}

export function stepRcXd(car, dt, { forward = 0, turn = 0, speed = 260, turnRate = 2.4, contacts = [], radius = 42 } = {}) {
  if (!car.alive) return car;
  car.age += dt;
  car.yaw += turn * turnRate * dt;
  car.speed += ((forward * speed) - car.speed) * Math.min(1, dt * 6);
  car.pos[0] += Math.cos(car.yaw) * car.speed * dt;
  car.pos[1] += Math.sin(car.yaw) * car.speed * dt;
  const hit = contacts.some(c => !c.dead && Math.hypot(c.position[0] - car.pos[0], c.position[1] - car.pos[1]) < radius && Math.abs((c.position[2] ?? 0) - car.pos[2]) < 80);
  if (hit || car.age > 22) { car.alive = false; car.exploded = true; }
  return car;
}

export function createPredator({ aim, height = 2200 }) {
  return { kind: 'predator', pos: [aim[0], aim[1], (aim[2] ?? 0) + height], vel: [0, 0, -520], age: 0, alive: true, exploded: false };
}

export function stepPredator(missile, dt, { steerX = 0, steerY = 0, trace, accel = 900 } = {}) {
  if (!missile.alive) return missile;
  missile.age += dt;
  missile.vel[0] = Math.max(-420, Math.min(420, missile.vel[0] + steerX * accel * dt));
  missile.vel[1] = Math.max(-420, Math.min(420, missile.vel[1] + steerY * accel * dt));
  missile.vel[2] -= 280 * dt;
  const next = missile.pos.map((n, i) => n + missile.vel[i] * dt);
  let exploded = next[2] <= 8 || missile.age > 12;
  if (trace && !exploded) {
    const hit = trace({ start: missile.pos, end: next, mask: 1, skipActors: true });
    if (hit && !hit.startSolid && hit.fraction < 1) {
      missile.pos = missile.pos.map((n, i) => n + (next[i] - missile.pos[i]) * hit.fraction);
      exploded = true;
    }
  }
  if (!exploded) missile.pos = next;
  if (exploded) { missile.alive = false; missile.exploded = true; }
  return missile;
}

export function blastTargets(origin, radius, targets, { amount = 200, min = 40 } = {}) {
  const hits = [];
  for (const target of targets) {
    if (!target || target.dead || !target.position) continue;
    const d = Math.hypot(target.position[0] - origin[0], target.position[1] - origin[1], (target.position[2] ?? 0) - (origin[2] ?? 0));
    if (d > radius) continue;
    const damage = Math.round(amount - (amount - min) * (d / radius));
    hits.push({ id: target.id, handle: target.handle, position: target.position, distance: d, damage });
  }
  return hits;
}

export function vehicleCamera(body) {
  if (!body?.alive) return null;
  if (body.kind === 'rcxd') {
    const back = 90, up = 55;
    const pos = [body.pos[0] - Math.cos(body.yaw) * back, body.pos[1] - Math.sin(body.yaw) * back, body.pos[2] + up];
    const dx = body.pos[0] - pos[0], dy = body.pos[1] - pos[1], dz = (body.pos[2] + 12) - pos[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    return { position: pos, forward: [dx / len, dy / len, dz / len], fov: 70, hideViewmodel: true, yaw: body.yaw, pitch: -0.35 };
  }
  const pos = body.pos.slice();
  const len = Math.hypot(body.vel[0], body.vel[1], body.vel[2]) || 1;
  return { position: pos, forward: [body.vel[0] / len, body.vel[1] / len, body.vel[2] / len], fov: 62, hideViewmodel: true, yaw: Math.atan2(body.vel[1], body.vel[0]), pitch: 0.8 };
}
