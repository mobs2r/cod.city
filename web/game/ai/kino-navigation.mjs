// Path-graph state for Kino: closed doors and the stage curtain clip cut the
// links listed in build/ai-kino-blockers.json (found offline with the
// original CM_TransformedBoxTrace) until their flag is set; window mantle
// negotiations (zombie_mantle_over_40 at each exterior_goal) are only used by
// the zombie that has torn that window open (tear_into_building ->
// clip connectpaths), never by pathing outside or chasing inside.
export function applyBlockers(graph, blockerReport, sources) {
  const blockers = blockerReport.blockers.map(b => ({ ...b, closed: false }));
  const mantle = new Set(sources.windows.map(w => w.mantle.begin * 65536 + w.mantle.end));
  function update(flags) {
    let changed = false;
    for (const b of blockers) {
      const closed = !b.flags.some(f => flags.has(f));
      if (closed === b.closed) continue;
      changed = true; b.closed = closed;
      for (const [a, c] of b.links) { graph.setBlocked(a, c, b.id, closed); graph.setBlocked(c, a, b.id, closed); }
    }
    return changed;
  }
  return { update, isMantle: (from, to) => mantle.has(from * 65536 + to), get state() { return blockers.map(b => ({ id: b.id, closed: b.closed })); } };
}

export const windowAllow = (graph, nav) => (from, link) => !nav.isMantle(from, link.to);
export const chaseAllow = (graph, nav) => (from, link) => !nav.isMantle(from, link.to);
