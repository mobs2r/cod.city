// maps/_zombiemode_zone_manager.gsc (Wii) over build/ai-kino-sources.json:
// zone_init / add_adjacent_zone / zone_flag_wait / manage_zones /
// create_spawner_list. Zones are info_volume brushes (GfxWorld bounds);
// adjacency and flags come from zombie_theater.gsc theater_zone_init with
// init_zones foyer_zone + foyer2_zone. theater_ignore_spawner drops quad
// spawners until curtains_done; dog spawners are kept separately.
export function createZoneManager(sources, { ignoreSpawner = null, levelFlags = ['always_on'] } = {}) {
  const zones = new Map(Object.entries(sources.zones).map(([name, z]) => [name, { name, ...z, enabled: false, occupied: false, active: false, adjacent: new Map() }]));
  for (const a of sources.zoneAdjacency) {
    const link = (from, to) => {
      const z = zones.get(from), existing = z.adjacent.get(to);
      if (!existing) z.adjacent.set(to, { connected: false, flags: [a.flag], orCheck: false });
      else { existing.orCheck = true; existing.flags.push(a.flag); } // make_zone_adjacent: second flag -> OR
    };
    link(a.a, a.b); if (!a.oneWay) link(a.b, a.a);
  }
  const initial = sources.initialZones;
  for (const name of initial) zones.get(name).enabled = true;
  const spawners = sources.spawners;
  // applyFlags runs at init (setup_zone_flag_waits after always_on is set).
  const ignore = ignoreSpawner ?? (s => s.noteworthy === 'quad_zombie_spawner'); // !flag("curtains_done")

  // zone_flag_wait for every flag now set: connect + enable both zones.
  function applyFlags(input = new Set()) {
    const flags = new Set([...input, ...levelFlags]); // theater_zone_init: flag_set("always_on")
    let changed = false;
    for (const [name, zone] of zones) for (const [adjName, adj] of zone.adjacent) {
      if (adj.connected) continue;
      const set = adj.orCheck ? adj.flags.some(f => flags.has(f)) : adj.flags.every(f => flags.has(f));
      if (!set) continue;
      adj.connected = true; changed = true;
      zone.enabled = true; zones.get(adjName).enabled = true;
    }
    return changed;
  }

  const inside = (p, v) => p[0] >= v.mins[0] && p[0] <= v.maxs[0] && p[1] >= v.mins[1] && p[1] <= v.maxs[1] && p[2] >= v.mins[2] && p[2] <= v.maxs[2];
  // IsTouching(volume) for the player: test the feet and the eye.
  function zoneAt(position, height = 60) {
    const eye = [position[0], position[1], position[2] + height];
    for (const z of zones.values()) if (z.volumes.some(v => inside(position, v) || inside(eye, v))) return z.name;
    return null;
  }

  // manage_zones loop body (once per second in the original).
  function update(playerPositions) {
    for (const z of zones.values()) { z.active = false; z.occupied = false; }
    let any = false;
    for (const z of zones.values()) {
      if (!z.enabled) continue;
      z.occupied = playerPositions.some(p => z.volumes.some(v => inside(p, v) || inside([p[0], p[1], p[2] + 60], v)));
      if (!z.occupied) continue;
      z.active = true; any = true;
      for (const [adjName, adj] of z.adjacent) if (adj.connected && zones.get(adjName).enabled) zones.get(adjName).active = true;
    }
    if (!any) { const z = zones.get(initial[0]); z.active = true; z.occupied = true; }
    return spawnerList();
  }

  // create_spawner_list: enabled + active zones contribute spawners, dog
  // locations and rise locations.
  function spawnerList() {
    const enemy = [], dogs = [], rise = [];
    for (const z of zones.values()) {
      if (!z.enabled || !z.active) continue;
      for (const i of z.spawners) { const s = spawners[i]; if (s.enabled && s.classname !== 'actor_zombie_dog' && !ignore(s)) enemy.push(s); }
      dogs.push(...z.dogLocations); rise.push(...z.riseLocations.map(r => ({ ...r, zone: z.name })));
    }
    return { enemy, dogs, rise };
  }

  applyFlags(); // setup_zone_flag_waits with always_on already set
  return {
    zones, applyFlags, update, zoneAt, spawnerList,
    get state() { return [...zones.values()].map(z => ({ name: z.name, enabled: z.enabled, active: z.active, occupied: z.occupied })); },
  };
}

// zombie_think: the 3 exterior goals closest to the spawner (or its target),
// cut where the next one is more than 500 farther than the previous.
export function entranceCandidates(spawner, windows, maxDist = 500) {
  const origin = spawner.targetOrigin ?? spawner.origin, d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const sorted = windows.map(w => ({ w, d: d3(origin, w.origin) })).sort((a, b) => a.d - b.d).slice(0, 3).map(x => x.w);
  const out = [sorted[0]]; let prev = d3(spawner.origin, sorted[0].origin);
  for (let i = 1; i < sorted.length; i++) { const d = d3(spawner.origin, sorted[i].origin); if (d - prev > maxDist) break; prev = d; out.push(sorted[i]); }
  return out;
}

// blocker_attack_spots: spot 0 in front of the goal at (dist to the nearest
// chunk - 36), spots 1/2 at +/-28 to the right; groundpos is applied by the AI.
export function attackSpots(window) {
  const yaw = window.angles[1] * Math.PI / 180, fwd = [Math.cos(yaw), Math.sin(yaw)], right = [Math.sin(yaw), -Math.cos(yaw)];
  const chunk = window.chunks.reduce((best, c) => { const d = Math.hypot(c.origin[0] - window.origin[0], c.origin[1] - window.origin[1], c.origin[2] - window.origin[2]); return !best || d < best.d ? { c, d } : best; }, null).c;
  const dist = Math.hypot(chunk.origin[0] - window.origin[0], chunk.origin[1] - window.origin[1]) - 36;
  const s0 = [window.origin[0] + fwd[0] * dist, window.origin[1] + fwd[1] * dist, window.origin[2]];
  return [s0, [s0[0] + right[0] * 28, s0[1] + right[1] * 28, s0[2]], [s0[0] - right[0] * 28, s0[1] - right[1] * 28, s0[2]]];
}
