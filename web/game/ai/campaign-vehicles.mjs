// Campaign vehicles as AI-side stand-ins (no vehicle physics): a scripted mover along the
// level's own vehicle path (info_vehicle_node / info_vehicle_node_rotate chains from the
// MapEnts, script_vehicle placements), with health, a turret for tanks that fires on a
// slow cadence at the nearest enemy (players or AI) and a timed or health-based destroy.
// Node keys honoured: speed (mph, the IW/Treyarch vehicle unit: 1 mph = 17.6 units/s),
// script_flag_set / script_flag_wait / script_noteworthy (reported to the level script),
// the end of the chain ("reached_end_node"). Values not on the disc are marked.
export const VEHICLE = Object.freeze({
  mph: 17.6, // units per second per mph (vehicle speed key)
  defaultMph: 8, // APPROXIMATED: a node without speed
  turret: { // APPROXIMATED: WaW tank main gun as a stand-in (no projectile physics)
    reload: [6, 9], range: 3000, hitChance: .35, radius: 256, inner: 160, outer: 30, aim: 1.5,
  },
  mg: { reload: [.12, .12], burst: [8, 16], rest: [2, 4], range: 1800, damage: 12, hitChance: .15 }, // APPROXIMATED: hull / turret MG
  health: { tiger: 10000, panther: 6000, t34: 4000, sherman: 4000, halftrack: 1500, opel: 600, amtank: 2500, buffalo: 2500, lvt: 2500, type97: 2500, truck: 600, default: 2000 }, // used when a placement has no script_startinghealth
});
const ALLIED = /t34|sherman|amtank|buffalo|lvt|jeep|willys|amtrac|m4/i, TANK = /tiger|panther|t34|sherman|type97|amtank|panzer|king|tank/i;
const vec = s => String(s ?? '0 0 0').trim().split(/\s+/).map(Number);
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const rnd = (r, [a, b]) => a + (b - a) * r();

// env: { entities, time(), random(), emit(e, p), trace(r) | null, enemiesOf(team) -> [{position, ...}], damage(target, amount, info) }
export function createVehicles(env) {
  const ents = env.entities ?? [], random = env.random ?? Math.random;
  const nodeByName = new Map(ents.filter(e => /^info_vehicle_node/.test(e.classname) && e.targetname).map(e => [e.targetname, e]));
  const placements = ents.filter(e => e.classname === 'script_vehicle');
  const list = new Map(); let nextId = 1;

  // The chain from a start node (targetname), following target until the end or a loop.
  function chain(start) {
    const out = [], seen = new Set(); let n = nodeByName.get(start);
    while (n && !seen.has(n.targetname)) { seen.add(n.targetname); out.push({ name: n.targetname, origin: vec(n.origin), mph: n.speed !== undefined ? Number(n.speed) : null, flagSet: n.script_flag_set ?? null, flagWait: n.script_flag_wait ?? null, noteworthy: n.script_noteworthy ?? null }); n = n.target ? nodeByName.get(n.target) : null; }
    return out;
  }
  const typeOf = e => e.vehicletype ?? e.model ?? 'vehicle';
  // waitAt(node) -> flag name | null: a level-script stop (veh_stop_at_node on a script_noteworthy) released by that flag.
  function spawn(targetname, { path = null, team = null, health = null, origin = null, turret = null, mph = null, waitAt = null, invulnerable = false, hitsToKill = 0, placement = null } = {}) {
    const e = placement ?? placements.find(p => p.targetname === targetname) ?? null;
    if (!e && !origin) return null;
    const type = e ? typeOf(e) : targetname, id = nextId++;
    const nodes = path ? chain(path) : e?.target ? chain(e.target) : [];
    const hp = health ?? Number(e?.script_startinghealth ?? VEHICLE.health[Object.keys(VEHICLE.health).find(k => type.includes(k)) ?? 'default'] ?? VEHICLE.health.default);
    const v = { id, targetname, type, model: e?.model ?? null, team: team ?? (ALLIED.test(type) ? 'allies' : 'axis'), pos: (origin ?? (e ? vec(e.origin) : nodes[0]?.origin ?? [0, 0, 0])).slice(), yaw: e ? vec(e.angles)[1] : 0,
      health: hp, maxHealth: hp, nodes, index: 0, mph: mph ?? nodes[0]?.mph ?? VEHICLE.defaultMph, state: nodes.length ? 'moving' : 'idle', waitFlag: null,
      waitAt, waitSince: 0, hitsToKill, tank: turret ?? TANK.test(type), fireAt: env.time() + rnd(random, VEHICLE.turret.reload), aimAt: 0, aimTarget: null, mgAt: 0, mgLeft: 0, invulnerable, destroyAt: null, rider: null };
    list.set(id, v); env.emit('vehicle_spawn', { id, targetname, type, team: v.team, origin: v.pos.slice(), nodes: nodes.length });
    return v;
  }
  function kill(v, info = {}) { if (v.state === 'dead') return; v.state = 'dead'; v.health = 0; env.emit('vehicle_death', { id: v.id, targetname: v.targetname, type: v.type, team: v.team, origin: v.pos.slice(), by: info.attacker ?? null, mod: info.mod ?? null }); }
  // hitsToKill: the level counts rocket hits instead of health (see1 check_for_panzershreck_hit(2): MOD_PROJECTILE(_SPLASH) only).
  function damage(id, amount, info = {}) { const v = typeof id === 'object' ? id : list.get(id); if (!v || v.state === 'dead' || v.invulnerable) return false;
    if (v.hitsToKill) { if (!/^MOD_PROJECTILE/.test(info.mod ?? '')) return false; v.hits = (v.hits ?? 0) + 1; env.emit('vehicle_hit', { id: v.id, targetname: v.targetname, hits: v.hits }); if (v.hits >= v.hitsToKill) { kill(v, info); return true; } return false; }
    v.health -= amount; if (v.health <= 0) { kill(v, info); return true; } return false; }

  function stepMove(v, dt, flags) {
    if (v.state !== 'moving') return;
    if (v.waitFlag) { if (!flags?.has(v.waitFlag)) return; v.waitFlag = null; }
    let budget = v.mph * VEHICLE.mph * dt;
    while (budget > 0 && v.index < v.nodes.length) {
      const n = v.nodes[v.index], d = d3(v.pos, n.origin);
      if (d <= budget) {
        v.pos = n.origin.slice(); budget -= d; v.index++;
        if (n.mph !== null) v.mph = n.mph;
        env.emit('vehicle_node', { id: v.id, targetname: v.targetname, node: n.name, flagSet: n.flagSet, noteworthy: n.noteworthy });
        const stop = n.flagWait ?? v.waitAt?.(n) ?? null;
        if (stop && !flags?.has(stop)) { v.waitFlag = stop; v.waitSince = env.time(); env.emit('vehicle_wait', { id: v.id, targetname: v.targetname, node: n.name, flag: stop }); return; }
        if (v.mph <= 0) { v.state = 'stopped'; env.emit('vehicle_stopped', { id: v.id, targetname: v.targetname, node: n.name }); return; }
      } else { const f = budget / d; v.yaw = Math.atan2(n.origin[1] - v.pos[1], n.origin[0] - v.pos[0]) * 180 / Math.PI; v.pos = v.pos.map((c, k) => c + (n.origin[k] - c) * f); budget = 0; }
    }
    if (v.index >= v.nodes.length) { v.state = 'arrived'; env.emit('vehicle_arrived', { id: v.id, targetname: v.targetname, origin: v.pos.slice() }); }
  }
  const visible = (from, to) => { const t = env.trace?.({ start: from, end: to, mask: 1 }); return t === null || t === undefined ? true : t.fraction >= .98 && !t.startSolid; };
  function stepTurret(v, time) {
    if (!v.tank || v.state === 'dead' || v.holdFire) return;
    const T = VEHICLE.turret, muzzle = [v.pos[0], v.pos[1], v.pos[2] + 80];
    if (!v.aimTarget || time >= v.fireAt + 2) {
      const cand = env.enemiesOf(v.team).filter(t => !t.downed && d2(t.position, v.pos) < T.range).sort((a, b) => d2(a.position, v.pos) - d2(b.position, v.pos)).slice(0, 3);
      v.aimTarget = cand.find(t => visible(muzzle, [t.position[0], t.position[1], t.position[2] + 40])) ?? null; if (v.aimTarget) v.aimAt = time;
    }
    if (!v.aimTarget || time < v.fireAt || time - v.aimAt < T.aim) return;
    v.fireAt = time + rnd(random, T.reload);
    const t = v.aimTarget, miss = random() >= T.hitChance;
    const impact = miss ? [t.position[0] + (random() - .5) * 400, t.position[1] + (random() - .5) * 400, t.position[2]] : t.position.slice();
    env.emit('vehicle_fire', { id: v.id, targetname: v.targetname, from: muzzle, to: impact, hit: !miss });
    // Shell splash: linear falloff over the radius on everyone the vehicle's team is fighting.
    for (const e of env.enemiesOf(v.team)) { const d = d3(e.position, impact); if (d > T.radius || e.downed) continue; env.damage(e, Math.round(T.inner + (T.outer - T.inner) * d / T.radius), { attacker: 'vehicle:' + v.targetname, mod: 'MOD_PROJECTILE_SPLASH', point: impact }); }
  }
  function step(dt, flags) {
    const time = env.time();
    for (const v of list.values()) {
      if (v.state === 'dead') continue;
      if (v.destroyAt !== null && time >= v.destroyAt) { kill(v, { attacker: 'script', mod: 'MOD_TIMED' }); continue; }
      stepMove(v, dt, flags); stepTurret(v, time);
      if (v.rider) v.rider(v); // a passenger (the player on a tank ride) follows the vehicle
    }
  }
  return {
    spawn, damage, kill, chain, step,
    // every placement sharing a targetname (pel1 event3_tanks x2), each on its own target path
    spawnAll: (targetname, opts = {}) => placements.filter(p => p.targetname === targetname).map(p => spawn(targetname, { ...opts, placement: p })),
    get: idOrName => typeof idOrName === 'number' ? list.get(idOrName) : [...list.values()].find(v => v.targetname === idOrName && v.state !== 'dead') ?? [...list.values()].find(v => v.targetname === idOrName),
    destroyAfter(v, seconds) { v.destroyAt = env.time() + seconds; },
    placements: () => placements.map(p => ({ targetname: p.targetname, type: typeOf(p), origin: vec(p.origin), target: p.target ?? null, group: p.script_vehiclespawngroup ?? null })),
    hasNode: name => nodeByName.has(name),
    get all() { return [...list.values()]; },
    snapshot: () => [...list.values()].map(v => ({ id: v.id, targetname: v.targetname, type: v.type, model: v.model, team: v.team, pos: v.pos.map(c => Math.round(c)), yaw: Math.round(v.yaw), health: Math.max(0, Math.round(v.health)), state: v.state })),
  };
}
