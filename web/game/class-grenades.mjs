// Create-a-Class lethal and tactical grenades. Counts and fuses are cod.city
// prototypes in the Black Ops shape (one lethal, one tactical), not a retail table.

export const CLASS_LETHALS = Object.freeze([
  { id: 'frag', name: 'Frag', count: 1, effect: 'damage', fuse: 3.2, radius: 220, sticky: false },
  { id: 'semtex', name: 'Semtex', count: 1, effect: 'damage', fuse: 1.5, radius: 210, sticky: true },
  { id: 'none', name: 'None', count: 0, effect: 'none', fuse: 0, radius: 0, sticky: false },
]);
export const CLASS_TACTICALS = Object.freeze([
  { id: 'concussion', name: 'Concussion', count: 1, effect: 'concussion', fuse: 2.1, radius: 280, sticky: false },
  { id: 'flash', name: 'Flashbang', count: 1, effect: 'flash', fuse: 1.7, radius: 300, sticky: false },
  { id: 'smoke', name: 'Smoke', count: 1, effect: 'smoke', fuse: 1.3, radius: 240, sticky: false },
  { id: 'none', name: 'None', count: 0, effect: 'none', fuse: 0, radius: 0, sticky: false },
]);

const lists = { lethal: CLASS_LETHALS, tactical: CLASS_TACTICALS };
export function grenadeChoice(slot, id) {
  const list = lists[slot] ?? CLASS_LETHALS;
  return list.find(entry => entry.id === id) ?? list[0];
}
export function grenadeName(slot, id) { return grenadeChoice(slot, id).name; }

import { grenadeRelease, integrateGrenade, predictGrenadeArc } from './grenade-physics.mjs';

export { grenadeRelease, throwMode, predictGrenadeArc } from './grenade-physics.mjs';

export function createGrenadeSim({ lethal = 'frag', tactical = 'concussion' } = {}) {
  const lethalDef = grenadeChoice('lethal', lethal);
  const tacticalDef = grenadeChoice('tactical', tactical);
  const stock = { lethal: lethalDef.count, tactical: tacticalDef.count };
  const live = [];
  const smokes = [];
  const trails = [];
  let serial = 0;
  return {
    defs: { lethal: lethalDef, tactical: tacticalDef },
    stock: () => ({ ...stock }),
    smokes: () => smokes.filter(s => s.until > 0).map(s => ({ x: s.pos[0], z: s.pos[1], radius: s.radius, until: s.until })),
    get projectiles() { return live.map(p => ({ id: p.id, slot: p.slot, pos: p.pos.slice(), vel: p.vel.slice(), name: p.def.name, fuse: p.fuse, effect: p.def.effect })); },
    throw(slot, { origin, velocity, mode = 'overhand' }) {
      const def = slot === 'tactical' ? tacticalDef : lethalDef;
      if (!def || def.count <= 0 || stock[slot] <= 0 || !origin || !velocity) return null;
      stock[slot]--;
      const grenade = { id: ++serial, slot, def, pos: origin.slice(), vel: velocity.slice(), fuse: def.fuse, stuck: false, alive: true, sticky: !!def.sticky, normal: [0, 0, 1], motion: 'fly', mode, path: [origin.slice()] };
      live.push(grenade);
      return grenade.id;
    },
    step(dt, { trace, onExplode = () => {}, time = 0 } = {}) {
      if (!(dt > 0)) return [];
      const events = [];
      for (const smoke of smokes) smoke.until -= dt;
      for (let i = smokes.length - 1; i >= 0; i--) if (smokes[i].until <= 0) smokes.splice(i, 1);
      for (let i = live.length - 1; i >= 0; i--) {
        const g = live[i];
        g.fuse -= dt;
        if (!g.stuck) integrateGrenade(g, dt, trace);
        const last = g.path[g.path.length - 1];
        if (!last || Math.hypot(g.pos[0] - last[0], g.pos[1] - last[1], g.pos[2] - last[2]) > 8) g.path.push(g.pos.slice());
        if (g.fuse <= 0) {
          live.splice(i, 1);
          const event = { id: g.id, slot: g.slot, name: g.def.name, effect: g.def.effect, origin: g.pos.slice(), radius: g.def.radius, time };
          if (g.def.effect === 'smoke') smokes.push({ pos: g.pos.slice(), radius: g.def.radius, until: 8 });
          trails.push({ id: g.id, path: g.path.slice(), until: 20, effect: g.def.effect });
          events.push(event);
          onExplode(event);
        }
      }
      for (let i = trails.length - 1; i >= 0; i--) { trails[i].until -= dt; if (trails[i].until <= 0) trails.splice(i, 1); }
      return events;
    },
    trails: () => trails.filter(t => t.until > 0).map(t => ({ id: t.id, path: t.path.map(p => p.slice()), until: t.until, effect: t.effect })),
    preview(flight, trace) {
      if (!flight?.origin || !flight?.velocity) return null;
      const def = flight.slot === 'tactical' ? tacticalDef : lethalDef;
      return predictGrenadeArc({ origin: flight.origin, velocity: flight.velocity, fuse: def?.fuse || 3, sticky: !!def?.sticky, trace });
    },
  };
}
