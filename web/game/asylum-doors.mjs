// Asylum zombies doors (zm_asylum, web/game/ai/levels/zm_asylum.mjs): each authored door
// opens one 'enter_<zone>' flag (world.zoneFlags for the zombies AI) for its cost, like a
// Kino zombie_door trigger_use. mp_asylum has no zombie door brushes, so a closed door is a
// blocker slab across the doorway (between the two path nodes the door cuts) that stops the
// player until it is bought. APPROXIMATED: slab size 112 wide, 16 deep, 104 high.
export const DOOR_SLAB = Object.freeze({ width: 112, depth: 16, height: 104 });

// Slab pose for one path link the door cuts: centred between the nodes, across the link.
export function doorSlab([i, j], nodes) {
  const a = nodes[i].origin, b = nodes[j].origin;
  return { origin: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.min(a[2], b[2])], yaw: Math.atan2(b[1] - a[1], b[0] - a[0]), ...DOOR_SLAB };
}
// Every crossing the door cuts (blockers 'door:<flag>' links), close ones merged.
export function doorSlabs(links, nodes, merge = 80) {
  const out = [];
  for (const link of links ?? []) { if (!nodes[link[0]] || !nodes[link[1]]) continue; const s = doorSlab(link, nodes); if (out.every(o => Math.hypot(o.origin[0] - s.origin[0], o.origin[1] - s.origin[1], o.origin[2] - s.origin[2]) > merge)) out.push(s); }
  return out;
}

// Swept player box (mins/maxs) against a z-rotated slab, in the slab's frame: the slab grows
// by the hull's half extents (exact for axis-aligned slabs, slightly generous on diagonals).
export function traceSlab(request, slab) {
  const { start, end, mins = [0, 0, 0], maxs = [0, 0, 0] } = request;
  const c = Math.cos(-slab.yaw), s = Math.sin(-slab.yaw), r = Math.max(Math.abs(mins[0]), Math.abs(maxs[0]), Math.abs(mins[1]), Math.abs(maxs[1]));
  const local = p => { const x = p[0] - slab.origin[0], y = p[1] - slab.origin[1]; return [x * c - y * s, x * s + y * c, p[2] - slab.origin[2]]; };
  const a = local(start), b = local(end);
  const lo = [-slab.depth / 2 - r, -slab.width / 2 - r, -maxs[2]], hi = [slab.depth / 2 + r, slab.width / 2 + r, slab.height - mins[2]];
  let enter = -Infinity, exit = Infinity, axis = -1, sign = 0;
  for (let k = 0; k < 3; k++) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-9) { if (a[k] <= lo[k] || a[k] >= hi[k]) return null; continue; }
    let t0 = (lo[k] - a[k]) / d, t1 = (hi[k] - a[k]) / d, sg = -1;
    if (t0 > t1) { [t0, t1] = [t1, t0]; sg = 1; }
    if (t0 > enter) { enter = t0; axis = k; sign = sg; }
    exit = Math.min(exit, t1);
  }
  if (enter > exit || exit <= 0 || enter >= 1) return null;
  if (enter < 0) return { fraction: 0, startSolid: true, allSolid: exit >= 1, normal: [0, 0, 1] };
  // back to world space (z rotation by +yaw)
  const n = [0, 0, 0]; n[axis] = sign; const cy = Math.cos(slab.yaw), sy = Math.sin(slab.yaw);
  return { fraction: Math.max(0, enter - .001), startSolid: false, allSolid: false, normal: [n[0] * cy - n[1] * sy, n[0] * sy + n[1] * cy, n[2]] };
}

// blockers: build/ai-asylum-blockers.json (the links each door cuts).
export function createAsylumDoors({ doors, blockers = { blockers: [] }, nodes = [], flags = new Set(), onOpen = () => {} }) {
  const linksOf = flag => blockers.blockers.find(b => b.id === 'door:' + flag)?.links ?? [];
  const list = doors.map((d, index) => ({ ...d, index, open: false, slabs: doorSlabs(linksOf(d.flag), nodes) }));
  const interactables = list.flatMap(d => d.slabs.map(slab => ({
    kind: 'door', label: d.label ?? `Door (${d.zone})`, origin: [slab.origin[0], slab.origin[1], slab.origin[2] + 56], radius: 128, minFacing: .3,
    enabled: () => !d.open,
    hint: () => `${d.prompt ?? 'Press E to open Door'} [Cost: ${d.cost}]`,
    use({ economy }) {
      if (d.open) return { bought: false, reason: 'busy' };
      if (!economy.spend(d.cost)) return { bought: false, reason: 'no_money' };
      open(d); return { bought: true, kind: 'door', flag: d.flag };
    },
  })));
  function open(d) { if (d.open) return false; d.open = true; flags.add(d.flag); onOpen(d); return true; }
  return {
    doors: list, interactables, flags,
    open: flag => { const d = list.find(x => x.flag === flag); return d ? open(d) : false; },
    // Closed slabs on top of a world trace: the nearer hit wins (startsolid sticks).
    trace(request, hit) {
      let best = hit;
      for (const d of list) for (const slab of d.open ? [] : d.slabs) {
        const r = traceSlab(request, slab); if (!r) continue;
        if (r.startSolid) { best = { ...best, ...r, fraction: Math.min(best.fraction, r.fraction), startSolid: true, entity: 'door:' + d.flag }; continue; }
        if (r.fraction < best.fraction) best = { ...best, ...r, contents: 1, entity: 'door:' + d.flag };
      }
      return best;
    },
    get state() { return list.map(d => ({ flag: d.flag, zone: d.zone, cost: d.cost, open: d.open })); },
  };
}
