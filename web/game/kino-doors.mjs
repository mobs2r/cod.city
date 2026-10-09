// Kino doors following maps/_zombiemode_blockers.gsc (Wii revision):
// door_init / door_think / door_buy (single player pays zombie_cost from the
// MapEnts trigger) / door_activate: every piece goes NotSolid; clips stay
// that way; "rotate" pieces RotateTo(script_angles, 1 s, no easing) and
// "move" pieces MoveTo(origin + script_vector, ease 25%/25% when >= 0.5 s),
// then door_solid_thread makes them Solid again once no player touches them.
// The trigger's script_flag tokens are set (zone flags, used once zombies
// exist) and every trigger sharing the target turns off. electric_door
// triggers open when power_on is set. Sounds are not reproduced.
import { easedFraction } from './kino-box.mjs';

// RotateTo interpolates each angle by its shortest signed delta.
const angleDelta = (to, from) => { let d = (to - from) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; };

export function createDoors({ doors, power = null }) {
  const flags = new Set();
  const groups = doors.map((d, index) => ({ ...d, index, open: false, t: 0,
    pieces: d.pieces.map(p => ({ ...p, id: `door:${d.target}:${p.model}`, pose: { origin: p.origin, angles: p.angles }, solid: true, moving: false, settled: false })) }));
  const listeners = [];

  function activate(group) {
    if (group.open) return false;
    group.open = true; group.t = 0;
    for (const p of group.pieces) { p.solid = false; p.moving = p.kind === 'rotate' || p.kind === 'move'; }
    for (const t of group.triggers) for (const f of t.flags) flags.add(f);
    listeners.forEach(fn => fn(group));
    return true;
  }
  power?.onPower(() => { for (const g of groups) if (g.triggers.some(t => t.kind === 'electric_door')) activate(g); });

  function step(dt, { touching = () => false } = {}) {
    for (const g of groups) {
      if (!g.open) continue;
      g.t += dt;
      for (const p of g.pieces) {
        if (p.kind === 'rotate' && p.scriptAngles) {
          const f = Math.min(1, g.t / p.time);
          p.pose = { origin: p.origin, angles: p.angles.map((a, i) => a + angleDelta(p.scriptAngles[i], a) * f) };
        } else if (p.kind === 'move' && p.scriptVector) {
          const f = p.time >= .5 ? easedFraction(g.t, p.time, p.time * .25, p.time * .25) : Math.min(1, g.t / p.time);
          p.pose = { origin: p.origin.map((n, i) => n + p.scriptVector[i] * f), angles: p.angles };
        }
        if (p.moving && g.t >= p.time) { p.moving = false; p.lastCheck = -Infinity; }
        // door_solid_thread: Solid once no player touches it (checked each second).
        if (!p.moving && !p.solid && !p.settled && (p.kind === 'rotate' || p.kind === 'move') && g.t - p.lastCheck >= 1) {
          p.lastCheck = g.t;
          if (!touching(p)) { p.solid = true; p.settled = true; }
        }
      }
    }
  }

  const interactables = groups.flatMap(g => g.triggers.map(t => ({
    kind: 'door', label: `Door (${g.target})`, origin: t.origin, triggerModel: t.model, radius: 128, minFacing: .5, // trigger_use: use radius + look (128 = IW default player_useRadius; Wii value not recovered)
    enabled: () => !g.open,
    hint() { return t.kind === 'electric_door' ? 'You must turn on the power first!' : `Press E to open Door [Cost: ${t.cost}]`; },
    use({ economy }) {
      if (g.open) return { bought: false, reason: 'busy' };
      if (t.kind === 'electric_door') return { bought: false, reason: 'need_power' };
      if (!economy.spend(t.cost)) return { bought: false, reason: 'no_money' };
      activate(g); return { bought: true, kind: 'door', cost: t.cost, target: g.target };
    },
  })));

  return {
    groups, interactables, step, flags,
    onOpen(fn) { listeners.push(fn); },
    open(target) { const g = groups.find(x => x.target === target); return g ? activate(g) : false; },
    get state() { return groups.map(g => ({ target: g.target, open: g.open, pieces: g.pieces.map(p => ({ model: p.model, kind: p.kind, solid: p.solid, angles: p.pose.angles })) })); },
  };
}
