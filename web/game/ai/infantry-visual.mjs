// world.infantry handles take setAnim({ move: [vx, vy, vz], stance, aim, fire,
// reload, throwGrenade, melee, pain, death }): move is a velocity in units/s,
// not a move name. This turns an AI actor's state into that shape.
export function infantryAnimState(a, dt) {
  const last = a.visualPos ?? a.pos, k = dt > 0 ? 1 / dt : 0;
  let vel = [(a.pos[0] - last[0]) * k, (a.pos[1] - last[1]) * k, (a.pos[2] - last[2]) * k];
  // Teleports and first frames read as standing still.
  if (!vel.every(Number.isFinite) || Math.hypot(vel[0], vel[1]) > 1200) vel = [0, 0, 0];
  // Smooth over the 60 Hz step / render beat so the clip does not flicker.
  const prev = a.visualVel ?? vel, s = Math.min(1, dt * 12);
  a.visualVel = vel = vel.map((v, i) => prev[i] + (v - prev[i]) * s);
  a.visualPos = a.pos.slice();
  const dead = a.state === 'dead';
  if (a.kind === 'dog') return { move: dead ? [0, 0, 0] : vel, melee: !dead && !!a.biting, pain: false, death: dead ? { yaw: a.yaw } : null };
  const anim = a.anim ?? {};
  return { move: dead ? [0, 0, 0] : vel, stance: anim.stance ?? 'stand', aim: anim.aim ?? null, fire: !!anim.fire, reload: !!anim.reload, throwGrenade: !!anim.throwGrenade,
    melee: !!anim.melee, pain: !!anim.pain, traverse: anim.traverse ?? null, death: dead ? anim.death ?? { yaw: a.yaw } : null };
}
