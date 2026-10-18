// BO2-style Nuketown Zombies flow on BO1 mp_nuked path nodes.
//
// mp_nuked has multiplayer spawns and a path graph. It has no zombie zone
// volumes, boarded windows, door brushes, a power switch, or a Pack-a-Punch.
// The numbers below are the tuning surface: change them here, then walk the
// map. They are stand-ins for the retail BO2 layout, seeded from path nodes.
//
// Green is the house that holds the player spawn. Yellow is the house across
// the street. The names follow the flow, and they are not sampled from the
// roof textures. Pack-a-Punch sits in the yellow yard. The BO2 bunker,
// mannequins, and bus mesh are still absent, so gameplayReady stays false.

export const NUKETOWN_LAYOUT = Object.freeze({
  // A graph this small on either ground axis keeps the single open zone
  // (the perk-fit line fixture, and any map whose paths have not spread out).
  minSpan: 700,
  // Half-width of the street band, in units, along the house-to-house axis.
  streetHalf: 220,
  // A node this far past its house's mean, away from the street, is yard.
  yardPastMean: 160,
  minZoneNodes: 4,
  // How far stations must sit from each other. Perk fitting nudges machines
  // off the node afterwards; these seeds are what you tune first.
  separation: 110,
  windowsPerHouse: 2,
  windowsPerYard: 1,
  boardCost: 10,
  // BO2-like prices. Debris closes a yard; doors close the street and the
  // far house. A pair with no crossing link is skipped.
  doors: Object.freeze([
    Object.freeze({ a: 'green_house', b: 'green_yard', flag: 'enter_green_yard', cost: 750, prompt: 'Press E to clear debris', kind: 'debris' }),
    Object.freeze({ a: 'green_house', b: 'street', flag: 'enter_street', cost: 1000, prompt: 'Press E to open the door', kind: 'door' }),
    Object.freeze({ a: 'street', b: 'yellow_house', flag: 'enter_yellow_house', cost: 1000, prompt: 'Press E to open the door', kind: 'door' }),
    Object.freeze({ a: 'yellow_house', b: 'yellow_yard', flag: 'enter_yellow_yard', cost: 750, prompt: 'Press E to clear debris', kind: 'debris' }),
  ]),
  // Perk cabinets. Solo Quick Revive already runs before power; the others
  // wait for the yellow-yard switch. A missing zone falls through the list.
  perks: Object.freeze([
    Object.freeze({ perk: 'specialty_quickrevive', zones: Object.freeze(['green_house', 'street', 'yellow_house']) }),
    Object.freeze({ perk: 'specialty_fastreload', zones: Object.freeze(['green_yard', 'green_house', 'street']) }),
    Object.freeze({ perk: 'specialty_armorvest', zones: Object.freeze(['yellow_house', 'street', 'green_yard']) }),
    Object.freeze({ perk: 'specialty_rof', zones: Object.freeze(['yellow_yard', 'yellow_house', 'street']) }),
  ]),
  // Chalk. Costs are the fallback when the Kino weapon table has no row.
  // The adapter drops a buy whose weapon cannot be equipped.
  wallBuys: Object.freeze([
    Object.freeze({ id: 'green-m14', weapon: 'm14_zm', kind: 'weapon', cost: 500, ammoCost: 250, chalk: 'M14', zones: Object.freeze(['green_house']) }),
    Object.freeze({ id: 'green-olympia', weapon: 'rottweil72_zm', kind: 'weapon', cost: 500, ammoCost: 250, chalk: 'OLYMPIA', zones: Object.freeze(['green_house', 'green_yard']) }),
    Object.freeze({ id: 'street-mp5k', weapon: 'mp5k_zm', kind: 'weapon', cost: 1000, ammoCost: 500, chalk: 'MP5K', zones: Object.freeze(['street', 'green_yard']) }),
    Object.freeze({ id: 'yellow-ak74u', weapon: 'ak74u_zm', kind: 'weapon', cost: 1200, ammoCost: 600, chalk: 'AK74U', zones: Object.freeze(['yellow_house', 'street']) }),
    Object.freeze({ id: 'yellow-bowie', weapon: 'bowie_knife_zm', kind: 'melee', cost: 3000, ammoCost: 0, chalk: 'BOWIE', zones: Object.freeze(['yellow_yard', 'yellow_house']) }),
  ]),
});

const ZONE_LABEL = Object.freeze({
  green_house: 'Green House', green_yard: 'Green Yard', street: 'Street', yellow_house: 'Yellow House', yellow_yard: 'Yellow Yard',
});

const round = n => Math.round(n * 10) / 10;
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function axisOf(points) {
  let mx = 0, my = 0;
  for (const p of points) { mx += p.x; my += p.y; }
  mx /= points.length; my /= points.length;
  let xx = 0, yy = 0, xy = 0;
  for (const p of points) { const x = p.x - mx, y = p.y - my; xx += x * x; yy += y * y; xy += x * y; }
  const tr = xx + yy, det = xx * yy - xy * xy, disc = Math.sqrt(Math.max(0, tr * tr * .25 - det)), l1 = tr * .5 + disc;
  let ax, ay;
  if (Math.abs(xy) > 1e-3) { ax = l1 - yy; ay = xy; }
  else if (xx >= yy) { ax = 1; ay = 0; }
  else { ax = 0; ay = 1; }
  const len = Math.hypot(ax, ay) || 1;
  return { ax: ax / len, ay: ay / len };
}

function twoMeans(proj) {
  let a = Math.min(...proj), b = Math.max(...proj), left = [], right = [];
  for (let iter = 0; iter < 12; iter++) {
    left = []; right = [];
    for (let i = 0; i < proj.length; i++) (Math.abs(proj[i] - a) <= Math.abs(proj[i] - b) ? left : right).push(i);
    if (!left.length || !right.length) return null;
    const mean = ids => ids.reduce((s, i) => s + proj[i], 0) / ids.length;
    const na = mean(left), nb = mean(right);
    if (na <= nb) { a = na; b = nb; }
    else { a = nb; b = na; const swap = left; left = right; right = swap; }
  }
  return { a, b, left, right, mid: (a + b) / 2 };
}

// null when the graph cannot hold two houses and a street. The caller keeps
// the single-zone remix in that case, and the path nodes stay unchanged.
export function authorNuketownZones({ nodes, connected, floor, picked, layout = NUKETOWN_LAYOUT }) {
  const ids = [...connected];
  if (ids.length < 12 || picked.length < 6) return null;
  const at = i => [nodes[i].origin[0], nodes[i].origin[1], floor(i)];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const i of ids) { const o = nodes[i].origin; minX = Math.min(minX, o[0]); maxX = Math.max(maxX, o[0]); minY = Math.min(minY, o[1]); maxY = Math.max(maxY, o[1]); }
  if (maxX - minX < layout.minSpan || maxY - minY < layout.minSpan) return null;

  const points = ids.map(i => ({ i, x: nodes[i].origin[0], y: nodes[i].origin[1] }));
  const axis = axisOf(points);
  const proj = points.map(p => (p.x * axis.ax + p.y * axis.ay));
  const split = twoMeans(proj);
  if (!split) return null;
  const street = new Set();
  for (let k = 0; k < points.length; k++) if (Math.abs(proj[k] - split.mid) <= layout.streetHalf) street.add(points[k].i);
  const sideNodes = (members, sign) => {
    const rest = members.map(k => points[k].i).filter(i => !street.has(i));
    if (rest.length < layout.minZoneNodes) return null;
    const mean = rest.reduce((s, i) => s + (nodes[i].origin[0] * axis.ax + nodes[i].origin[1] * axis.ay), 0) / rest.length;
    const yard = rest.filter(i => sign * ((nodes[i].origin[0] * axis.ax + nodes[i].origin[1] * axis.ay) - mean) >= layout.yardPastMean);
    const house = rest.filter(i => !yard.includes(i));
    return { house, yard: yard.length >= layout.minZoneNodes ? yard : [] };
  };
  const low = sideNodes(split.left, -1), high = sideNodes(split.right, 1);
  if (!low || !high || low.house.length < layout.minZoneNodes || high.house.length < layout.minZoneNodes) return null;

  const startNode = picked[0].node;
  const startProj = nodes[startNode].origin[0] * axis.ax + nodes[startNode].origin[1] * axis.ay;
  const green = startProj <= split.mid ? low : high, yellow = green === low ? high : low;
  const buckets = new Map([
    ['green_house', green.house], ['green_yard', green.yard], ['street', [...street]], ['yellow_house', yellow.house], ['yellow_yard', yellow.yard],
  ]);
  for (const [name, list] of [...buckets]) if (!list.length) buckets.delete(name);
  if (!buckets.has('green_house') || !buckets.has('yellow_house') || !buckets.has('street')) return null;

  const centroid = list => {
    const c = [0, 0];
    for (const i of list) { c[0] += nodes[i].origin[0]; c[1] += nodes[i].origin[1]; }
    return [c[0] / list.length, c[1] / list.length];
  };
  const centers = new Map([...buckets].map(([name, list]) => [name, centroid(list)]));
  const zoneOf = new Map();
  for (const i of ids) {
    let best = null, bestD = Infinity;
    for (const [name, c] of centers) { const d = Math.hypot(nodes[i].origin[0] - c[0], nodes[i].origin[1] - c[1]); if (d < bestD) { bestD = d; best = name; } }
    zoneOf.set(i, best);
  }
  const members = name => ids.filter(i => zoneOf.get(i) === name);
  if (members('street').length < layout.minZoneNodes || members('yellow_house').length < layout.minZoneNodes || members('green_house').length < layout.minZoneNodes) return null;
  for (const name of ['green_yard', 'yellow_yard']) {
    if (!buckets.has(name) || members(name).length >= layout.minZoneNodes) continue;
    const host = name.replace('_yard', '_house');
    for (const i of members(name)) zoneOf.set(i, buckets.has(host) ? host : 'green_house');
    buckets.delete(name); centers.delete(name);
  }
  const zones = [...buckets.keys()].filter(name => members(name).length >= layout.minZoneNodes);
  if (!zones.includes('green_house') || !zones.includes('street') || !zones.includes('yellow_house')) return null;

  const taken = [], reserved = new Set();
  const claim = (pool, prefer) => {
    const ranked = pool.filter(i => !reserved.has(i) && taken.every(p => d2(at(i), p) >= layout.separation));
    if (!ranked.length) return null;
    const goal = prefer ?? centroid(ranked);
    const i = ranked.slice().sort((a, b) => d2(at(a), goal) - d2(at(b), goal))[0];
    const origin = at(i).map(round);
    taken.push(origin); reserved.add(i);
    return { node: i, origin };
  };
  const inZone = name => ids.filter(i => zoneOf.get(i) === name);
  const spawn = claim(inZone('green_house'), centers.get('green_house'));
  const boxNode = claim(inZone('green_house'), null);
  if (!spawn || !boxNode) return null;
  const boxSpots = [{ node: boxNode.node, origin: boxNode.origin, zone: 'green_house', start: true }];
  for (const zone of ['street', 'yellow_house']) {
    if (!zones.includes(zone)) continue;
    const spot = claim(inZone(zone));
    if (spot) boxSpots.push({ ...spot, zone, start: false });
  }
  const perks = [];
  for (const spec of layout.perks) {
    let spot = null, zone = null;
    for (const name of spec.zones) { if (!zones.includes(name)) continue; spot = claim(inZone(name)); if (spot) { zone = name; break; } }
    if (!spot) return null;
    const yaw = Math.atan2(centers.get('street')[1] - spot.origin[1], centers.get('street')[0] - spot.origin[0]) * 180 / Math.PI;
    perks.push({ perk: spec.perk, zone, origin: [spot.origin[0], spot.origin[1], round(spot.origin[2] + 27)], machine: { origin: spot.origin.slice(), angles: [0, round(yaw), 0] } });
  }

  const powerZone = zones.includes('yellow_yard') ? 'yellow_yard' : 'yellow_house';
  const powerSpot = claim(inZone(powerZone));
  const papSpot = claim(inZone(powerZone)) ?? claim(inZone('yellow_house'));
  const yawToward = origin => round(Math.atan2((centers.get('street')?.[1] ?? origin[1]) - origin[1], (centers.get('street')?.[0] ?? origin[0]) - origin[0]) * 180 / Math.PI);
  const power = powerSpot ? { zone: powerZone, origin: powerSpot.origin.slice(), angles: [0, yawToward(powerSpot.origin), 0], handle: { origin: powerSpot.origin.slice(), angles: [0, yawToward(powerSpot.origin), 0] }, note: 'Yellow-yard switch. Perks other than solo Quick Revive, and Pack-a-Punch, wait on this.' } : null;
  const packAPunch = papSpot ? {
    zone: zoneOf.get(papSpot.node), origin: papSpot.origin.slice(), cost: 5000, timeout: 15,
    machine: { origin: papSpot.origin.slice(), angles: [0, yawToward(papSpot.origin), 0] },
    note: 'Fixed cabinet beside the power yard. The randomized BO2 bunker is not in this geometry.',
  } : null;

  const wallBuys = [];
  for (const buy of layout.wallBuys) {
    let spot = null, zone = null;
    for (const name of buy.zones) { if (!zones.includes(name)) continue; spot = claim(inZone(name)); if (spot) { zone = name; break; } }
    if (!spot) continue;
    wallBuys.push({ id: buy.id, weapon: buy.weapon, kind: buy.kind, cost: buy.cost, ammoCost: buy.ammoCost, chalk: buy.chalk, zone, origin: spot.origin.slice(), angles: [0, yawToward(spot.origin), 0] });
  }

  const touching = new Map(zones.map(name => [name, new Set()]));
  const cross = [];
  for (const i of ids) for (const [j] of nodes[i].links) {
    if (i >= j) continue;
    const za = zoneOf.get(i), zb = zoneOf.get(j);
    if (!za || !zb || za === zb || !zones.includes(za) || !zones.includes(zb)) continue;
    touching.get(za).add(zb); touching.get(zb).add(za);
    cross.push([i, j, za, zb]);
  }
  const doorEndpoint = new Set(cross.flatMap(([i, j]) => [i, j]));
  const doors = [];
  const zoneAdjacency = [];
  const blockers = [];
  const addDoor = (spec, a, b) => {
    const links = cross.filter(([, , za, zb]) => (za === a && zb === b) || (za === b && zb === a)).map(([i, j]) => [i, j]);
    if (!links.length) return;
    const [i, j] = links[0];
    const origin = at(i).map((v, k) => round((v + at(j)[k]) / 2));
    doors.push({ flag: spec.flag, zone: b, cost: spec.cost, origin, links: links.length, kind: spec.kind, prompt: spec.prompt, label: `${spec.kind === 'debris' ? 'Debris' : 'Door'} (${ZONE_LABEL[b] ?? b})` });
    zoneAdjacency.push({ a, b, flag: spec.flag, oneWay: false });
    blockers.push({ id: 'door:' + spec.flag, kind: spec.kind, flags: [spec.flag], links });
  };
  for (const spec of layout.doors) if (zones.includes(spec.a) && zones.includes(spec.b)) addDoor(spec, spec.a, spec.b);
  // Any other shared edge still needs a purchase, or that yard never opens.
  let extra = 0;
  for (const a of zones) for (const b of touching.get(a) ?? []) if (a < b && !zoneAdjacency.some(link => (link.a === a && link.b === b) || (link.a === b && link.b === a))) {
    extra++;
    addDoor({ flag: `enter_${a}__${b}`, cost: 1000, prompt: 'Press E to open the door', kind: 'door' }, a, b);
  }
  if (!zoneAdjacency.some(link => link.a === 'green_house' || link.b === 'green_house')) return null;

  const center = centroid(ids);
  const linkCopy = nodes.map(n => n.links.map(link => link.slice()));
  const windows = [], mapWindows = [];
  const used = new Set();
  const quota = name => name.endsWith('_house') ? layout.windowsPerHouse : name.endsWith('_yard') ? layout.windowsPerYard : 0;
  for (const name of zones) {
    const own = inZone(name).filter(i => linkCopy[i].length && !reserved.has(i) && !doorEndpoint.has(i));
    const pickedWindows = [];
    for (const i of own.slice().sort((a, b) => d2(at(b), center) - d2(at(a), center))) {
      if (pickedWindows.length >= quota(name)) break;
      if (used.has(i) || pickedWindows.some(k => Math.hypot(...at(k).map((v, n) => v - at(i)[n])) < 280)) continue;
      const inside = linkCopy[i].map(([j]) => j).filter(j => zoneOf.get(j) === name && !used.has(j) && !reserved.has(j)).sort((a, b) => d2(at(a), center) - d2(at(b), center))[0];
      if (inside === undefined) continue;
      pickedWindows.push(i); used.add(i); used.add(inside);
      for (const [j] of linkCopy[i]) linkCopy[j] = linkCopy[j].filter(([k]) => k !== i);
      const dist = round(Math.hypot(...at(i).map((v, n) => v - at(inside)[n])));
      linkCopy[i] = [[inside, dist, 1]];
      const o = at(i), e = at(inside), yaw = Math.atan2(e[1] - o[1], e[0] - o[0]) * 180 / Math.PI;
      const f = [Math.cos(yaw * Math.PI / 180), Math.sin(yaw * Math.PI / 180)];
      const along = Math.min(72, dist * .6);
      const sill = [o[0] + f[0] * along, o[1] + f[1] * along, o[2]];
      const index = windows.length;
      windows.push({ index, name: `zm_nuketown_window${index + 1}`, origin: o.map(round), angles: [0, round(yaw), 0], noteworthy: null, zone: name, mantle: { begin: i, end: inside, animscript: 'zombie_mantle_over_40' } });
      mapWindows.push({
        name: `zm_nuketown_window${index + 1}`, origin: o.map(round), angles: [0, round(yaw), 0], cost: layout.boardCost, clip: null,
        trigger: { origin: [round(e[0] - f[0] * 8), round(e[1] - f[1] * 8), round(e[2])], radius: 36, height: 64 },
        // Six planks, 40 to 75 above the floor. Heights match the Kino board stack; the opening is the path link.
        chunks: [0, 1, 2, 3, 4, 5].map(k => ({ model: null, origin: [round(sill[0]), round(sill[1]), round(sill[2] + 40 + k * 7)], angles: [0, round(yaw + 90), 0], noteworthy: String(k + 1), parameters: 'board' })),
      });
    }
  }
  if (!windows.some(w => w.zone === 'green_house')) return null;

  const spawners = [];
  const zonesOut = {};
  const spread = (list, n, apart) => { const out = []; for (const i of list) { if (out.length >= n) break; if (out.every(k => d2(at(k), at(i)) > apart)) out.push(i); } return out; };
  for (const name of zones) {
    const pool = inZone(name).filter(i => !used.has(i) && linkCopy[i].length);
    const zoneSpawners = [];
    for (const w of windows.filter(w => w.zone === name)) {
      zoneSpawners.push(spawners.length);
      spawners.push({ index: spawners.length, classname: 'actor_zombie_ger_zombie', targetname: name + '_spawners', noteworthy: 'zombie_spawner', scriptString: null, origin: w.origin.slice(), angles: w.angles.slice(), target: null, zone: name, count: 9999, spawnflags: 3, enabled: true });
    }
    const rise = name === 'green_house' ? [] : spread(pool, 3, 200);
    if (rise.length) {
      zoneSpawners.push(spawners.length);
      spawners.push({ index: spawners.length, classname: 'actor_zombie_ger_zombie', targetname: name + '_spawners', noteworthy: 'zombie_spawner', scriptString: 'riser', origin: at(rise[0]).map(round), angles: [0, 0, 0], target: null, zone: name, count: 9999, spawnflags: 3, enabled: true });
    }
    const dogs = spread(pool.length ? pool : inZone(name), 2, 180);
    zonesOut[name] = {
      volumes: inZone(name).map(i => { const o = at(i); return { model: null, origin: o.map(round), mins: o.map((v, k) => round(v - (k === 2 ? 48 : 140))), maxs: o.map((v, k) => round(v + (k === 2 ? 160 : 140))) }; }),
      spawnerGroup: name + '_spawners', spawners: zoneSpawners,
      riseLocations: rise.map(i => ({ origin: at(i).map(round), angles: [0, 0, 0], scriptString: null })),
      dogLocations: dogs.map(i => ({ origin: at(i).map(round), angles: [0, 0, 0] })),
      barriers: windows.filter(w => w.zone === name).map(w => w.index),
    };
  }
  if (!spawners.some(s => s.zone === 'green_house')) return null;
  for (let i = 0; i < nodes.length; i++) nodes[i].links = linkCopy[i];
  for (const w of windows) {
    nodes[w.mantle.begin].animscript = 'zombie_mantle_over_40'; nodes[w.mantle.begin].classname = 'node_negotiation_begin';
    nodes[w.mantle.end].classname = 'node_negotiation_end';
  }

  const spawnAngles = picked.find(s => s.node === spawn.node)?.angles ?? picked[0].angles ?? [0, yawToward(spawn.origin), 0];
  return {
    spawn: { origin: spawn.origin.slice(), angles: spawnAngles.slice?.() ?? [0, 0, 0] },
    blockers,
    sources: {
      initialZones: ['green_house'], zoneAdjacency, zones: zonesOut, spawners, windows,
      respawnPoints: zones.map(name => { const i = inZone(name)[0]; return { origin: at(i).map(round), angles: [0, 0, 0], zone: name }; }),
      teleporterPois: [], traps: [], doors, box: boxSpots.map(s => ({ origin: s.origin.slice(), angles: [0, yawToward(s.origin), 0], zone: s.zone, start: s.start })),
      layout: {
        id: 'bo2-zones', tunable: 'NUKETOWN_LAYOUT in web/game/nuketown-zombies-layout.mjs',
        zones: zones.map(name => ({ id: name, label: ZONE_LABEL[name] ?? name, nodes: members(name).length })),
        extraDoors: extra,
        notes: [
          'Green is the house that contains the player spawn. Yellow is the house across the street.',
          'Tune streetHalf, yardPastMean, door costs, and wall-buy zones in NUKETOWN_LAYOUT.',
          'Boards and debris sit on path links. mp_nuked has no zombie brushes, so walk the openings and move the constants.',
          'Pack-a-Punch is the yellow-yard cabinet. The BO2 bunker, mannequins, and bus are still absent.',
        ],
      },
    },
    map: { windows: mapWindows, perks, power, packAPunch, wallBuys },
  };
}
