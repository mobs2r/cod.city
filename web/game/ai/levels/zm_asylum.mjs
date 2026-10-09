// zm_asylum: BO-rules zombies on the WaW multiplayer map mp_asylum (the map Verrückt was
// built from), authored from the map's own data so the Kino zombie AI (zombies-ai.mjs) runs
// on it unchanged. Input: the parsed mp_asylum.mapEnts (node_pathnode, trigger_landmark,
// actor_enemy_dog); optional world-style trace(request) for line-of-sight link checks.
// Output, in the shapes of build/kino-paths.json, ai-kino-sources.json, ai-kino-blockers.json
// and kino-map.json: { paths, sources, blockers, map }.
//
// What is from the map, what is authored (Verrückt layout as the guide):
//   path nodes ............ mp_asylum.mapEnts node_pathnode (362) - original positions
//   links ................. APPROXIMATED: the MP zone's pathnode links live in the .ff
//                           (no T4 MP loader yet), so nodes are linked by distance/slope, and
//                           by trace line of sight when a trace is given
//   zones ................. the map's 10 trigger_landmark areas (asylum_area1-10): each
//                           node joins the nearest landmark; volumes are per-node boxes
//   start / doors ......... authored: start in asylum_area6 (the central courtyard, like
//                           Verrückt's middle start room); every other zone is bought open
//                           with one door flag 'enter_<zone>'; cost by depth (BO: 750/1000/1250)
//   windows ............... authored: per zone the 1-2 outermost nodes become "outside"
//                           exterior goals with a zombie_mantle_over_40 negotiation into the
//                           zone and six board chunks (models are the game side's)
//   spawners / risers ..... a window spawner on each window, one riser spawner per zone with
//                           4 rise spots; dog spots 3 per zone; the map's dog_spawner
//   box ................... authored: one start box (start zone) + the three deepest zones
//   rules ................. BO1 _zombiemode values (copied from the Kino sources by the builder)
export const ASYLUM = {
  level: 'mp_asylum',
  startArea: 'asylum_area6',
  doorCost: depth => depth <= 1 ? 750 : depth === 2 ? 1000 : 1250, // APPROXIMATED: Verrückt door prices
  link: { maxDist: 220, maxDz: 72, slope: .8, dzSlack: 18 }, // APPROXIMATED pathnode linker
  windowsPerZone: 2, riseSpots: 4, dogSpots: 3, boxes: 4,
  floorWeight: 3, // z distance counts 3x when picking a node's landmark (floors stacked ~190 apart)
};

const num = s => String(s ?? '0 0 0').trim().split(/\s+/).map(Number);
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const round = v => Math.round(v * 100) / 100;

export function buildAsylumZombies(ents, { trace = null, rules = {}, config = ASYLUM } = {}) {
  // ---- nodes + links --------------------------------------------------
  const raw = ents.filter(e => e.classname === 'node_pathnode').map(e => ({ origin: num(e.origin), angle: num(e.angles)[1] ?? 0 }));
  const nodes = raw.map(n => ({ origin: n.origin, angle: n.angle, classname: 'node_pathnode', targetname: null, target: null, animscript: null, links: [] }));
  const L = config.link;
  const los = (a, b) => {
    if (!trace) return true;
    try { const t = trace({ start: [a[0], a[1], a[2] + 32], end: [b[0], b[1], b[2] + 32], mins: [-8, -8, 0], maxs: [8, 8, 24], mask: 0x2810011 }); return !t || (!t.startSolid && t.fraction >= .99); } catch { return true; }
  };
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i].origin, b = nodes[j].origin, h = d2(a, b), dz = Math.abs(a[2] - b[2]);
    if (h > L.maxDist || dz > L.maxDz || dz > h * L.slope + L.dzSlack || !los(a, b)) continue;
    const d = round(Math.hypot(h, dz));
    nodes[i].links.push([j, d, 0]); nodes[j].links.push([i, d, 0]);
  }

  // Pockets the linker could not join to the main graph are dropped (no links: never a zone,
  // spawn, rise or dog spot), so nothing spawns where it cannot reach the players.
  { const seen = new Array(nodes.length).fill(-1), size = [];
    for (let i = 0; i < nodes.length; i++) { if (seen[i] >= 0) continue; const id = size.length, q = [i]; seen[i] = id; size.push(1); while (q.length) { const x = q.pop(); for (const [y] of nodes[x].links) if (seen[y] < 0) { seen[y] = id; size[id]++; q.push(y); } } }
    const main = size.indexOf(Math.max(...size)); nodes.forEach((n, i) => { if (seen[i] !== main) n.links = []; }); }

  // ---- zones from trigger_landmark ------------------------------------
  const marks = ents.filter(e => e.targetname === 'trigger_landmark').map(e => ({ area: e.script_trigger, origin: num(e.origin) }));
  const areaOf = p => marks.reduce((best, m) => { const d = Math.hypot(d2(p, m.origin), (p[2] - m.origin[2]) * config.floorWeight); return !best || d < best.d ? { d, area: m.area } : best; }, null).area;
  const nodeArea = nodes.map(n => areaOf(n.origin));
  // Zones must be connected inside themselves (a door cuts every link between areas): a node
  // cut off from its area's main piece joins the area it links to most.
  for (let pass = 0; pass < 12; pass++) {
    const comp = new Array(nodes.length).fill(-1), size = []; let changed = false;
    for (let i = 0; i < nodes.length; i++) { if (comp[i] >= 0) continue; const id = size.length, q = [i]; comp[i] = id; size.push(1);
      while (q.length) { const x = q.pop(); for (const [y] of nodes[x].links) if (comp[y] < 0 && nodeArea[y] === nodeArea[x]) { comp[y] = id; size[id]++; q.push(y); } } }
    const main = new Map(); nodes.forEach((n, i) => { const m = main.get(nodeArea[i]); if (m === undefined || size[comp[i]] > size[m]) main.set(nodeArea[i], comp[i]); });
    nodes.forEach((n, i) => { if (comp[i] === main.get(nodeArea[i])) return; const votes = {}; for (const [j] of n.links) if (nodeArea[j] !== nodeArea[i]) votes[nodeArea[j]] = (votes[nodeArea[j]] ?? 0) + 1; const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0]; if (best) { nodeArea[i] = best[0]; changed = true; } });
    if (!changed) break;
  }
  const areas = [...new Set(marks.map(m => m.area))].sort((a, b) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')));
  const zoneName = a => a.replace('asylum_', '') + '_zone';
  // adjacency between areas from links crossing them; depth by BFS from the start area
  const touching = new Map(areas.map(a => [a, new Set()]));
  nodes.forEach((n, i) => { for (const [j] of n.links) if (nodeArea[i] !== nodeArea[j]) touching.get(nodeArea[i]).add(nodeArea[j]); });
  const depth = new Map([[config.startArea, 0]]), queue = [config.startArea];
  while (queue.length) { const a = queue.shift(); for (const b of touching.get(a) ?? []) if (!depth.has(b)) { depth.set(b, depth.get(a) + 1); queue.push(b); } }
  const reachable = areas.filter(a => depth.has(a));
  const flagFor = (a, b) => { const far = depth.get(a) === depth.get(b) ? [a, b].sort().at(-1) : depth.get(a) > depth.get(b) ? a : b; return 'enter_' + zoneName(far); };

  // ---- windows: the outermost nodes of each zone become exterior goals ----
  const center = nodes.reduce((c, n) => [c[0] + n.origin[0] / nodes.length, c[1] + n.origin[1] / nodes.length, 0], [0, 0, 0]);
  const windows = [], mapWindows = [], used = new Set();
  for (const area of reachable) {
    const own = nodes.map((n, i) => i).filter(i => nodeArea[i] === area && nodes[i].links.length);
    const picked = [];
    for (const i of own.sort((a, b) => d2(nodes[b].origin, center) - d2(nodes[a].origin, center))) {
      if (picked.length >= config.windowsPerZone) break;
      if (used.has(i) || picked.some(k => d3(nodes[k].origin, nodes[i].origin) < 400)) continue;
      // inside: the linked same-area neighbour closest to the map centre (not another window)
      const inside = nodes[i].links.map(([j]) => j).filter(j => nodeArea[j] === area && !used.has(j)).sort((a, b) => d2(nodes[a].origin, center) - d2(nodes[b].origin, center))[0];
      if (inside === undefined) continue;
      picked.push(i); used.add(i); used.add(inside);
      // cut the outside node off: its only way in is the mantle (begin -> end)
      for (const [j] of nodes[i].links) nodes[j].links = nodes[j].links.filter(([k]) => k !== i);
      const d = round(d3(nodes[i].origin, nodes[inside].origin));
      nodes[i].links = [[inside, d, 1]]; nodes[i].animscript = 'zombie_mantle_over_40'; nodes[i].classname = 'node_negotiation_begin';
      nodes[inside].classname = 'node_negotiation_end';
      const o = nodes[i].origin, e = nodes[inside].origin, yaw = Math.atan2(e[1] - o[1], e[0] - o[0]) * 180 / Math.PI, f = [Math.cos(yaw * Math.PI / 180), Math.sin(yaw * Math.PI / 180)];
      const at = Math.min(72, d * .6), sill = [o[0] + f[0] * at, o[1] + f[1] * at, o[2]];
      const index = windows.length, name = `zm_asylum_window${index + 1}`;
      windows.push({ index, name, origin: o.slice(), angles: [0, round(yaw), 0], noteworthy: null, zone: zoneName(area), mantle: { begin: i, end: inside, animscript: 'zombie_mantle_over_40' } });
      mapWindows.push({ name, origin: o.slice(), angles: [0, round(yaw), 0], cost: 10, clip: null, trigger: { origin: [round(e[0] - f[0] * 8), round(e[1] - f[1] * 8), e[2]], radius: 36, height: 64 },
        // six boards across the opening, 40-74 above the floor (BO board stack heights), APPROXIMATED placement
        chunks: [0, 1, 2, 3, 4, 5].map(k => ({ model: null, origin: [round(sill[0]), round(sill[1]), round(sill[2] + 40 + k * 7)], angles: [0, round(yaw + 90), 0], noteworthy: String(k + 1), parameters: 'board' })) });
    }
  }

  // Cutting a window's outside node can strand a pocket behind it: keep only nodes that can
  // still reach the start area (all doors open); stranded nodes lose their links.
  { const rev = nodes.map(() => []); nodes.forEach((n, i) => { for (const [j] of n.links) rev[j].push(i); });
    const ok = new Array(nodes.length).fill(false), q = nodes.map((n, i) => i).filter(i => nodeArea[i] === config.startArea && nodes[i].links.length && !used.has(i)).slice(0, 1);
    for (const i of q) ok[i] = true;
    while (q.length) { const x = q.pop(); for (const y of rev[x]) if (!ok[y]) { ok[y] = true; q.push(y); } }
    nodes.forEach((n, i) => { n.links = ok[i] ? n.links.filter(([j]) => ok[j]) : []; });
    for (let k = windows.length - 1; k >= 0; k--) if (!ok[windows[k].mantle.begin]) { windows.splice(k, 1); mapWindows.splice(k, 1); }
    windows.forEach((w, k) => { w.index = k; }); }

  // ---- zones: per-node volumes, rise / dog spots, spawners -----------
  const spawners = [], zones = {};
  const spread = (ids, n) => { const out = []; for (const i of ids) { if (out.length >= n) break; if (out.every(k => d3(nodes[k].origin, nodes[i].origin) > 256)) out.push(i); } return out; };
  for (const area of reachable) {
    const name = zoneName(area), ids = nodes.map((n, i) => i).filter(i => nodeArea[i] === area && !used.has(i) && nodes[i].links.length);
    const zoneSpawners = [];
    for (const w of windows.filter(w => w.zone === name)) { zoneSpawners.push(spawners.length); spawners.push({ index: spawners.length, classname: 'actor_zombie_ger_zombie', targetname: name + '_spawners', noteworthy: 'zombie_spawner', scriptString: null, origin: w.origin.slice(), angles: w.angles.slice(), target: null, zone: name, count: 9999, spawnflags: 3, enabled: true }); }
    const byDist = ids.slice().sort((a, b) => d2(nodes[b].origin, center) - d2(nodes[a].origin, center));
    const rise = spread(byDist, config.riseSpots), dogs = spread(byDist.slice().reverse(), config.dogSpots);
    zoneSpawners.push(spawners.length); spawners.push({ index: spawners.length, classname: 'actor_zombie_ger_zombie', targetname: name + '_spawners', noteworthy: 'zombie_spawner', scriptString: 'riser', origin: nodes[rise[0] ?? ids[0]].origin.slice(), angles: [0, 0, 0], target: null, zone: name, count: 9999, spawnflags: 3, enabled: true });
    zones[name] = {
      volumes: ids.concat(windows.filter(w => w.zone === name).map(w => w.mantle.end)).map(i => { const o = nodes[i].origin; return { model: null, origin: o.slice(), mins: [o[0] - 96, o[1] - 96, o[2] - 24], maxs: [o[0] + 96, o[1] + 96, o[2] + 96] }; }),
      spawnerGroup: name + '_spawners', spawners: zoneSpawners,
      riseLocations: rise.map(i => ({ origin: nodes[i].origin.slice(), angles: [0, nodes[i].angle, 0], scriptString: null })),
      dogLocations: dogs.map(i => ({ origin: nodes[i].origin.slice(), angles: [0, nodes[i].angle, 0] })), barriers: [],
    };
  }
  const dogEnt = ents.find(e => e.targetname === 'dog_spawner');
  spawners.push({ index: spawners.length, classname: 'actor_zombie_dog', targetname: 'zombie_spawner_dog_init', noteworthy: 'zombie_dog_spawner', scriptString: null, origin: dogEnt ? num(dogEnt.origin) : nodes[0].origin.slice(), angles: [0, 0, 0], target: null, zone: null, count: 9999, spawnflags: 3, enabled: true });

  // ---- doors: adjacency flags + the links they cut --------------------
  const zoneAdjacency = [], blockers = new Map();
  for (const a of reachable) for (const b of touching.get(a)) if (a < b && depth.has(b)) {
    const flag = flagFor(a, b); zoneAdjacency.push({ a: zoneName(a), b: zoneName(b), flag, oneWay: false });
  }
  nodes.forEach((n, i) => { for (const [j, , neg] of n.links) if (!neg && i < j && nodeArea[i] !== nodeArea[j] && depth.has(nodeArea[i]) && depth.has(nodeArea[j])) {
    const flag = flagFor(nodeArea[i], nodeArea[j]); if (!blockers.has(flag)) blockers.set(flag, { id: 'door:' + flag, kind: 'door', flags: [flag], links: [] }); blockers.get(flag).links.push([i, j]);
  } });
  const doors = [...blockers.values()].map(b => { const far = b.flags[0].replace(/^enter_/, ''), area = 'asylum_' + far.replace(/_zone$/, ''); const [i, j] = b.links[0]; return { flag: b.flags[0], zone: far, cost: config.doorCost(depth.get(area)), origin: nodes[i].origin.map((v, k) => round((v + nodes[j].origin[k]) / 2)), links: b.links.length }; });

  // ---- box + respawn ----------------------------------------------------
  const centerNode = area => { const ids = nodes.map((n, i) => i).filter(i => nodeArea[i] === area && !used.has(i)); const c = ids.reduce((s, i) => [s[0] + nodes[i].origin[0] / ids.length, s[1] + nodes[i].origin[1] / ids.length], [0, 0]); return ids.sort((a, b) => d2(nodes[a].origin, c) - d2(nodes[b].origin, c))[0]; };
  const boxAreas = [config.startArea, ...reachable.filter(a => a !== config.startArea).sort((a, b) => depth.get(b) - depth.get(a)).slice(0, config.boxes - 1)];
  const box = boxAreas.map((a, k) => { const i = centerNode(a); return { origin: nodes[i].origin.slice(), angles: [0, nodes[i].angle, 0], zone: zoneName(a), start: k === 0 }; });
  const respawnPoints = reachable.map(a => { const i = centerNode(a); return { origin: nodes[i].origin.slice(), angles: [0, 0, 0], zone: zoneName(a) }; });

  const links = nodes.reduce((n, x) => n + x.links.length, 0);
  return {
    paths: { schemaVersion: 1, status: 'zm-asylum-paths-approximated', source: 'mp_asylum.mapEnts node_pathnode; links APPROXIMATED' + (trace ? ' + trace LOS' : ' (no collision)'), count: nodes.length, links, negotiationLinks: windows.length, nodes, gameplayReady: false },
    sources: { schemaVersion: 1, status: 'zm-asylum-zombies-ai-sources', level: config.level, ...rules, zoneAdjacency, initialZones: [zoneName(config.startArea)], zones, spawners, windows, respawnPoints, teleporterPois: [], traps: [], doors, box, unreachableAreas: areas.filter(a => !depth.has(a)), gameplayReady: false },
    blockers: { schemaVersion: 1, status: 'zm-asylum-path-blockers', method: 'links crossing landmark areas, closed until the door flag', blockers: [...blockers.values()] },
    map: { schemaVersion: 1, status: 'zm-asylum-map', windows: mapWindows, gameplayReady: false },
  };
}

// The game side opens doors through world.zoneFlags(); a soak or a test can walk them in BO order.
export function asylumDoorOrder(sources) { return sources.doors.slice().sort((a, b) => a.cost - b.cost).map(d => d.flag); }
export default buildAsylumZombies;
