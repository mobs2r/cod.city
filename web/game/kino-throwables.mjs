// Thrown offhands for Kino (frag grenade, cymbal monkey): ballistic flight
// through the original collision (bg_gravity 800), bounces off the hit
// normal, comes to rest, then detonates after its fuse. Blast numbers are the
// original WeaponDefs (build/kino-weapons.json: explosionRadius /
// explosionInnerDamage / explosionOuterDamage / projectileSpeed); damage goes
// through the caller's radius-damage hook (the AI's damageActor path).
// The fuse and monkey timings are listed in THROWABLES with their sources.
const GRAVITY = 800; // bg_gravity
const BOX = Object.freeze({ mins: [-2, -2, -2], maxs: [2, 2, 2] });
export const THROWABLES = Object.freeze({
  // Native WeaponDef fuseTime takes priority. Only bounce/friction remain
  // borrowed presentation values (PLAYABLE-MILESTONE.md).
  frag_grenade_zm: Object.freeze({ slot: 'lethal', fuseFrom: 'throw', fuse: 3.5, bounce: .3, friction: .6 }),
  zombie_cymbal_monkey: Object.freeze({ slot: 'tactical', fuseFrom: 'land', fuse: 8, bounce: .2, friction: .5 }),
  claymore_zm: Object.freeze({ slot: 'equipment', fuseFrom: 'proximity', fuse: Infinity, bounce: .05, friction: .5 }),
});

export function createThrowables({ stats, trace, targets = () => [], onBounce = () => {}, onLand = () => {}, onTrigger = () => {}, onExplode = () => {}, radiusDamage = () => {}, random = Math.random }) {
  let nextId = 1;
  const live = new Map();
  function throwOffhand(name, { origin, forward, velocity = [0, 0, 0], cooked = 0, inHand = false, owner = null }) {
    const def = THROWABLES[name], s = stats[name];
    if (!def || !s) throw new Error(`${name} is not a throwable offhand.`);
    if (![origin, forward, velocity].every(v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))) throw new Error('Throw needs a finite origin, forward and velocity.');
    if (!Number.isFinite(cooked) || cooked < 0) throw new Error('Invalid grenade cooking time.');
    const speed = name === 'claymore_zm' ? Math.min(s.projectileSpeed || 80, 80) : s.projectileSpeed || 800, id = nextId++;
    // Retail launch speed/upward component, plus the thrower's motion.
    const v = inHand ? [0, 0, 0] : [forward[0] * speed + velocity[0], forward[1] * speed + velocity[1], forward[2] * speed + velocity[2] + (s.projectileSpeedUp ?? 0)];
    const fuse = s.fuseTime > 0 ? s.fuseTime / 1000 : def.fuse;
    const p = { id, name, def, stats: s, owner, fuse, cooked: Math.max(0, Math.min(fuse, cooked)), origin: origin.slice(), velocity: v, angles: [0, Math.atan2(forward[1], forward[0]) * 180 / Math.PI, 0], spin: 360 + random() * 360, resting: inHand, landedAt: inHand ? 0 : null, t: 0, exploded: false };
    live.set(id, p);
    return id;
  }
  function explode(p) {
    p.exploded = true; live.delete(p.id);
    radiusDamage({ id: p.id, owner: p.owner, weapon: p.name, origin: p.origin.slice(), radius: p.stats.explosionRadius, inner: p.stats.explosionInnerDamage, outer: p.stats.explosionOuterDamage, mod: 'MOD_GRENADE_SPLASH' });
    onExplode({ id: p.id, name: p.name, origin: p.origin.slice() });
  }
  function step(dt) {
    for (const p of [...live.values()]) {
      p.t += dt;
      if (p.def.fuseFrom === 'proximity' && p.resting) {
        if (p.triggerAt !== undefined) { if (p.t - p.triggerAt + 1e-8 >= .4) explode(p); continue; }
        for (const target of targets()) {
          if (target.state === 'dead' || target.id === p.owner) continue;
          const position = target.pos ?? target.position;
          if (!position || Math.hypot(position[0] - p.origin[0], position[1] - p.origin[1]) > 96 || Math.abs(position[2] - p.origin[2]) > 96) continue;
          const end = position.map((v, i) => v + (i === 2 ? 24 : 0));
          const sight = trace({ start: p.origin.map((v, i) => v + (i === 2 ? 4 : 0)), end, mask: 1 });
          if (sight.startSolid || sight.fraction < .99) continue;
          p.triggerAt = p.t; onTrigger({ id: p.id, name: p.name, origin: p.origin.slice() }); break;
        }
        continue;
      }
      if (p.def.fuseFrom === 'throw' && p.t + p.cooked + 1e-8 >= p.fuse) { explode(p); continue; }
      if (!p.resting) {
        p.velocity[2] -= GRAVITY * dt;
        const end = p.origin.map((n, i) => n + p.velocity[i] * dt), t = trace({ start: p.origin, end, ...BOX, mask: 0x2810011 });
        if (t.startSolid) { p.velocity = [0, 0, 0]; p.resting = true; }
        else if (t.fraction < 1) {
          p.origin = p.origin.map((n, i) => n + (end[i] - n) * t.fraction + t.normal[i] * .25);
          const dot = p.velocity.reduce((n, v, i) => n + v * t.normal[i], 0);
          if (Math.abs(dot) > 40) onBounce({ id: p.id, name: p.name, origin: p.origin.slice(), surfaceFlags: t.surfaceFlags ?? 0 });
          p.velocity = p.velocity.map((v, i) => (v - 2 * dot * t.normal[i]) * p.def.bounce);
          if (t.normal[2] > .7) { p.velocity[0] *= p.def.friction; p.velocity[1] *= p.def.friction; }
          if (t.normal[2] > .7 && Math.hypot(...p.velocity) < 40) { p.velocity = [0, 0, 0]; p.resting = true; }
        } else p.origin = end;
        if (!p.resting) p.angles[0] = (p.angles[0] + p.spin * dt) % 360; else p.angles[0] = 0;
        if (p.resting && p.landedAt === null) { p.landedAt = p.t; onLand({ id: p.id, name: p.name, origin: p.origin.slice() }); }
      }
      if (p.def.fuseFrom === 'proximity') { if (!p.resting && p.t > 30) live.delete(p.id); continue; }
      const fuseStart = p.def.fuseFrom === 'land' ? p.landedAt : 0;
      if (fuseStart !== null && p.t - fuseStart + p.cooked + 1e-8 >= p.fuse) explode(p);
      else if (p.t > 30) explode(p); // never orbit forever (fell out of the map)
    }
  }
  return {
    throw: throwOffhand, step,
    get live() { return [...live.values()].map(p => ({ id: p.id, name: p.name, origin: p.origin.slice(), angles: p.angles.slice(), resting: p.resting })); },
    clear() { live.clear(); },
  };
}

// Original RadiusDamage falloff: inner damage at the centre to outer at the radius edge.
export function radiusDamageAt(distance, { radius, inner, outer }) {
  if (!(distance <= radius)) return 0;
  return Math.round(inner + (outer - inner) * (distance / radius));
}
