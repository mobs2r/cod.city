// Survival attack chopper (enemy type 'chopper' in the Wii survival tables:
// health 1500, reward 600). The vehicle_cobra_helicopter_mp_dark model is
// static on the Wii MP stand-in, so the flight is scripted: fly in from the
// map edge, orbit the player at altitude, and fire minigun bursts (tracers
// through ai_fire) whenever it has a line of sight.
// BORROWED (PC MW3 so_survival attack heli, scripted): altitude, orbit radius
// and speed, burst cadence, per-round damage and spread.
export const CHOPPER = Object.freeze({
  altitude: 720, // above the player's floor
  orbitRadius: 1100, orbitSpeed: .16, // rad/s around the player
  flySpeed: 650, // u/s while flying in / repositioning
  bob: 18,
  // Tuned in the Nuketown playtest: two choppers at 20-round bursts / 30% hits
  // downed a full-health player in ~2 s. Now ~4 damage/s per chopper in the open.
  burst: Object.freeze({ shots: 12, rate: 10, rest: [4, 7] }), // 12 rounds at 10/s, then 4-7 s
  damage: 8, hitChance: .12, spread: 120,
  hitRadius: 140, hitCenterZ: 40, // hit sphere around the fuselage
  crash: 2.5, // seconds falling before it is removed
});

export function createChopper({ id, def, origin, yaw = 0 }) {
  return { id, def, kind: 'chopper', pos: origin.slice(), yaw, health: def.health, maxHealth: def.health, state: 'fly_in', angle: null, burstLeft: 0, nextBurst: 1.5, shotAt: 0, anim: {} };
}

// env: { time(), random(), target() -> { position, eyeHeight? } | null, trace(request) -> { fraction } | null, emit, damageTarget(amount, info) }
export function stepChopper(env, c, dt) {
  const time = env.time();
  if (c.state === 'dead') {
    // Spiral down and away.
    c.yaw += 240 * dt; c.pos[2] -= 380 * dt * Math.min(1, (time - c.diedAt) * 2);
    return;
  }
  const t = env.target(c); if (!t || t.targetable === false) return;
  const p = t.position;
  if (c.angle === null) c.angle = Math.atan2(c.pos[1] - p[1], c.pos[0] - p[0]);
  c.angle += CHOPPER.orbitSpeed * dt;
  const goal = [p[0] + Math.cos(c.angle) * CHOPPER.orbitRadius, p[1] + Math.sin(c.angle) * CHOPPER.orbitRadius, p[2] + CHOPPER.altitude + Math.sin(time * 1.3 + c.id) * CHOPPER.bob];
  const dx = goal[0] - c.pos[0], dy = goal[1] - c.pos[1], dz = goal[2] - c.pos[2], d = Math.hypot(dx, dy, dz);
  const step = Math.min(d, CHOPPER.flySpeed * dt);
  if (d > 1e-3) { c.pos[0] += dx / d * step; c.pos[1] += dy / d * step; c.pos[2] += dz / d * step; }
  if (c.state === 'fly_in' && d < 200) { c.state = 'attack'; env.emit('ai_chopper_arrived', { id: c.id }); }
  // Nose toward the player.
  c.yaw = Math.atan2(p[1] - c.pos[1], p[0] - c.pos[0]) * 180 / Math.PI;
  if (c.state !== 'attack') return;
  if (c.burstLeft <= 0) {
    if (time < c.nextBurst) return;
    c.burstLeft = CHOPPER.burst.shots; c.shotAt = time;
  }
  if (time < c.shotAt) return;
  c.shotAt = time + 1 / CHOPPER.burst.rate; c.burstLeft--;
  if (c.burstLeft <= 0) c.nextBurst = time + CHOPPER.burst.rest[0] + env.random() * (CHOPPER.burst.rest[1] - CHOPPER.burst.rest[0]);
  const from = [c.pos[0], c.pos[1], c.pos[2] - 30], eye = [p[0], p[1], p[2] + (t.eyeHeight ?? 60) * .8];
  const tr = env.trace({ start: from, end: eye, mask: 1 }), clear = !tr || tr.fraction >= .99;
  const hit = clear && env.random() < CHOPPER.hitChance * (c.def.accuracy ?? 1);
  const end = hit ? eye : [eye[0] + (env.random() - .5) * CHOPPER.spread * 2, eye[1] + (env.random() - .5) * CHOPPER.spread * 2, eye[2] - env.random() * 60];
  env.emit('ai_fire', { actorId: c.id, weapon: 'cobra_minigun', start: from, end, hit });
  if (hit) env.damageTarget(CHOPPER.damage, { attacker: 'chopper:' + c.id, mod: 'MOD_RIFLE_BULLET', point: from, direction: eye.map((v, k) => v - from[k]) }, t);
}

// Ray against the chopper's hit sphere; returns the fraction or null.
export function chopperHit(c, start, end) {
  const center = [c.pos[0], c.pos[1], c.pos[2] + CHOPPER.hitCenterZ], d = end.map((v, i) => v - start[i]), m = start.map((v, i) => v - center[i]);
  const a = d[0] ** 2 + d[1] ** 2 + d[2] ** 2, b = 2 * (m[0] * d[0] + m[1] * d[1] + m[2] * d[2]), cc = m[0] ** 2 + m[1] ** 2 + m[2] ** 2 - CHOPPER.hitRadius ** 2, disc = b * b - 4 * a * cc;
  if (!a || disc < 0) return null;
  const f = (-b - Math.sqrt(disc)) / (2 * a);
  return f >= 0 && f <= 1 ? f : null;
}
