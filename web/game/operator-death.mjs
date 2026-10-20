// Visual death simulation. Positions are feet positions in the map's Z-up
// coordinates; game damage and respawn remain authoritative elsewhere.
const GRAVITY = 800;
export const DEATH_DISSOLVE_START = 3.5;
export const DEATH_DISSOLVE_DURATION = 1.8;
export const deathDissolve = age => age>=DEATH_DISSOLVE_START+DEATH_DISSOLVE_DURATION ? 1 : Math.max(0,(age-DEATH_DISSOLVE_START)/DEATH_DISSOLVE_DURATION);
const finite = (n, fallback = 0) => Number.isFinite(n) ? n : fallback;
const vector = value => Array.isArray(value) ? [0, 1, 2].map(i => finite(value[i])) : [0, 0, 0];

export function groundBelow(position, trace) {
  if (typeof trace !== 'function') return null;
  const start = [position[0], position[1], position[2] + 8];
  const end = [position[0], position[1], position[2] - 192];
  try {
    const hit = trace({ start, end, mask: 1 });
    return hit && !hit.startSolid && Number.isFinite(hit.fraction) && hit.fraction < 1
      ? start[2] - 200 * hit.fraction : null;
  } catch { return null; }
}

export function createOperatorDeath(state, trace) {
  const pos = vector(state.pos ?? state.position), vel = vector(state.vel ?? state.velocity);
  const floor = groundBelow(pos, trace);
  // A direct movement-grounded flag is best for the local player. For a
  // networked actor we also accept a nearby collision plane as support.
  const grounded = state.grounded === true || (state.grounded !== false && floor !== null && pos[2] - floor <= 14 && vel[2] <= 80);
  return {
    mode: grounded ? 'animation' : 'ragdoll', pos, vel,
    yaw: finite(state.yaw), floor, age: 0, impactAge: null,
    stance: ['crouch', 'prone'].includes(state.stance) ? state.stance : 'stand',
    speed: Math.hypot(vel[0], vel[1]),
    deathIndex: Math.abs(Math.round(pos[0] * 3)) % 8,
  };
}

export function stepOperatorDeath(death, dt, trace) {
  const step = Math.max(0, Math.min(.05, finite(dt)));
  death.age += step;
  if (death.mode !== 'ragdoll') return death;
  if (death.impactAge !== null) { death.impactAge += step; return death; }
  const next = death.pos.map((n, i) => n + death.vel[i] * step);
  death.vel[2] -= GRAVITY * step;
  const floor = groundBelow(next, trace) ?? death.floor;
  if (floor !== null && next[2] <= floor) {
    next[2] = floor;
    death.vel = [0, 0, 0];
    death.impactAge = 0;
  } else {
    death.vel[0] *= Math.exp(-.8 * step);
    death.vel[1] *= Math.exp(-.8 * step);
  }
  death.pos = next;
  return death;
}
