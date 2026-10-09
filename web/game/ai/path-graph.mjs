// The original Kino AI path graph (build/kino-paths.json: GameWorldSp
// PathData joined to MapEnts nodes) with A*, nearest-node lookup and link
// blocking. Links are directed [to, dist, negotiation]; a negotiation link
// runs node_negotiation_begin -> node_negotiation_end and is traversed with
// the begin node's animscript (zombie_mantle_over_40, zombie_jump_down_N,
// zombie_wall_crawl_drop[_quick]).
const CELL = 256;

// ground: optional per-node floor heights (build/ai-kino-blockers.json
// nodeGround); a node's movement origin uses it when the drop is <= 72.
export function createPathGraph(paths, { ground = null } = {}) {
  if (!paths?.nodes?.length) throw new Error('The original path graph is required.');
  const floor = (n, i) => { const g = ground?.[i]; return Number.isFinite(g) && n.origin[2] - g >= 0 && n.origin[2] - g <= 72 ? [n.origin[0], n.origin[1], g] : n.origin; };
  const nodes = paths.nodes.map((n, index) => ({ index, origin: floor(n, index), raw: n.origin, classname: n.classname, targetname: n.targetname, animscript: n.animscript,
    links: n.links.map(([to, dist, negotiation]) => ({ to, dist, negotiation: !!negotiation })) }));
  const count = nodes.length;
  // 2D spatial hash for nearest-node queries.
  const grid = new Map(), key = (x, y) => x * 73856093 ^ y * 19349663;
  for (const n of nodes) {
    const k = key(Math.floor(n.origin[0] / CELL), Math.floor(n.origin[1] / CELL));
    if (!grid.has(k)) grid.set(k, []); grid.get(k).push(n.index);
  }
  // Blocked directed links, keyed "from:to"; owners let several blockers share a link.
  const blocked = new Map();
  const linkKey = (a, b) => a * 65536 + b;

  function nearest(position, { maxDist = 512, maxDz = 96, filter = null, limit = 1 } = {}) {
    const cx = Math.floor(position[0] / CELL), cy = Math.floor(position[1] / CELL), r = Math.ceil(maxDist / CELL), found = [];
    for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) for (const i of grid.get(key(x, y)) ?? []) {
      const o = nodes[i].origin, dz = Math.abs(o[2] - position[2]);
      if (dz > maxDz) continue;
      const d = Math.hypot(o[0] - position[0], o[1] - position[1], dz * 2); // favour the same floor
      if (d > maxDist || (filter && !filter(nodes[i]))) continue;
      found.push({ index: i, dist: d });
    }
    found.sort((a, b) => a.dist - b.dist);
    return limit === 1 ? found[0]?.index ?? -1 : found.slice(0, limit).map(f => f.index);
  }

  function setBlocked(from, to, owner, on) {
    const k = linkKey(from, to); let set = blocked.get(k);
    if (on) { if (!set) blocked.set(k, set = new Set()); set.add(owner); }
    else if (set) { set.delete(owner); if (!set.size) blocked.delete(k); }
  }
  const isBlocked = (from, to) => blocked.has(linkKey(from, to));

  // A* (binary heap). allow(from, link) can veto links for this query.
  const g = new Float64Array(count), f = new Float64Array(count), came = new Int32Array(count), stamp = new Uint32Array(count), closed = new Uint32Array(count);
  let generation = 0;
  function findPath(start, goal, { allow = null, maxExpand = 4000 } = {}) {
    if (start < 0 || goal < 0) return null;
    if (start === goal) return [start];
    generation++;
    const goalO = nodes[goal].origin, h = i => { const o = nodes[i].origin; return Math.hypot(o[0] - goalO[0], o[1] - goalO[1], o[2] - goalO[2]); };
    const heap = [];
    const push = i => { heap.push(i); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (f[heap[p]] <= f[heap[c]]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let c = 0; for (;;) { const l = c * 2 + 1, r = l + 1; let m = c; if (l < heap.length && f[heap[l]] < f[heap[m]]) m = l; if (r < heap.length && f[heap[r]] < f[heap[m]]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return top; };
    stamp[start] = generation; g[start] = 0; f[start] = h(start); came[start] = -1; push(start);
    let expanded = 0;
    while (heap.length) {
      const cur = pop();
      if (closed[cur] === generation) continue;
      closed[cur] = generation;
      if (cur === goal) { const path = [goal]; let c = goal; while (came[c] >= 0) { c = came[c]; path.push(c); } return path.reverse(); }
      if (++expanded > maxExpand) return null;
      for (const link of nodes[cur].links) {
        const to = link.to;
        if (closed[to] === generation || isBlocked(cur, to) || (allow && !allow(cur, link))) continue;
        const cost = g[cur] + link.dist;
        if (stamp[to] !== generation || cost < g[to]) { stamp[to] = generation; g[to] = cost; f[to] = cost + h(to); came[to] = cur; push(to); }
      }
    }
    return null;
  }

  // Nodes reachable from start under the current blocks (BFS).
  function reachable(start, { allow = null } = {}) {
    const seen = new Uint8Array(count), queue = [start]; seen[start] = 1;
    while (queue.length) { const cur = queue.pop(); for (const l of nodes[cur].links) if (!seen[l.to] && !isBlocked(cur, l.to) && (!allow || allow(cur, l))) { seen[l.to] = 1; queue.push(l.to); } }
    return seen;
  }

  const linkTo = (from, to) => nodes[from].links.find(l => l.to === to) ?? null;
  return { nodes, count, nearest, findPath, reachable, setBlocked, isBlocked, linkTo, get blockedCount() { return blocked.size; } };
}

// Traversal timings per animscript (animscripts/traverse/*.gsc on the Wii
// zone). Durations are the anim lengths at 30 fps where the clip is known;
// BORROWED (estimate, PC BO1 anim lengths) until the Wii xanim lengths are
// read: mantle 1.6 s, jump_down 1.1-1.6 s, wall_crawl_drop 2.6 s / quick 1.6 s.
export const TRAVERSALS = Object.freeze({
  zombie_mantle_over_40: { time: 1.6, arc: 24 },
  zombie_jump_down_40: { time: 1.0, arc: 8 }, zombie_jump_down_72: { time: 1.1, arc: 8 }, zombie_jump_down_120: { time: 1.3, arc: 8 },
  zombie_jump_down_127: { time: 1.3, arc: 8 }, zombie_jump_down_190: { time: 1.5, arc: 8 }, zombie_jump_down_240: { time: 1.6, arc: 8 },
  zombie_jump_down_286: { time: 1.7, arc: 8 },
  zombie_wall_crawl_drop: { time: 2.6, arc: 0 }, zombie_wall_crawl_drop_quick: { time: 1.6, arc: 0 },
});
export function traversalFor(animscript) { return TRAVERSALS[animscript] ?? { time: 1.2, arc: 8 }; }
