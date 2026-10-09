// World at War campaign AI (mode 'campaign') on the shared infantry brain,
// following the Wii WaW scripts (common_level_temp.ff: maps/_spawner.gsc,
// maps/_colors.gsc, animscripts/banzai.gsc) and a level pack built from the
// retail level zone + MapEnts (tools/ai-build-waw-campaign-pack.mjs):
//  - trigger_spawn: a trigger spawns every spawner whose targetname equals the
//    trigger's target ("count" guys each, default 1), script_killspawner on a
//    trigger kills every spawner with the same number, script_forcespawn
//    ignores the AI cap;
//  - colors: a trigger's script_color_allies "r1 b2" sends each friendly whose
//    script_forcecolor is that color to a free node coded with that color code
//    (cover nodes first), same for axis with script_color_axis;
//  - spawned guys go to their target node (go_to_node) or, with
//    script_playerseek, hunt the player; banzai guys (script_banzai_spawn /
//    katana officers) charge and melee;
//  - aitypes give accuracy, health, weapon, grenades and engagement distances.
// Brush trigger volumes need the WaW clip map, so the game (or a level
// script) fires them by name through fireTrigger(); trigger_radius fire on
// their own.
import { infantryAnimState } from './infantry-visual.mjs';
import { createPathGraph } from './path-graph.mjs';
import { createInfantry, stepInfantry, killInfantry, stepGrenades, separateInfantry, INFANTRY } from './infantry-core.mjs';
import { BANZAI, resolveAiBanzai, createBanzaiPlayerSequence } from './waw-banzai.mjs';
import { createVehicles } from './campaign-vehicles.mjs';
import createMakScript from './levels/mak.mjs';
import createOki2Script from './levels/oki2.mjs';
import createSniperScript from './levels/sniper.mjs';
import createSee1Script from './levels/see1.mjs';
import createBer1Script from './levels/ber1.mjs';
import createPel1Script from './levels/pel1.mjs';
import createFullaheadBScript from './levels/fullahead_b.mjs';
import createKowloonScript from './levels/kowloon.mjs';
import createUnderwaterbaseBScript from './levels/underwaterbase_b.mjs';
import createVorkutaAScript from './levels/vorkuta_a.mjs';
import createRebirthAScript from './levels/rebirth_a.mjs';
import createHueCityAScript from './levels/hue_city_a.mjs';
import createWmdScript from './levels/wmd.mjs';
// Per-level "script lite" (web/game/ai/levels/<level>.mjs): the few level-script beats needed to finish a mission.
const LEVEL_SCRIPTS = { mak: createMakScript, oki2: createOki2Script, sniper: createSniperScript, see1: createSee1Script, pel1: createPel1Script, ber1: createBer1Script, fullahead_b: createFullaheadBScript,
  kowloon: createKowloonScript, underwaterbase_b: createUnderwaterbaseBScript, vorkuta_a: createVorkutaAScript, rebirth_a: createRebirthAScript, hue_city_a: createHueCityAScript, wmd: createWmdScript };

const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// BORROWED: WaW weapons as AI fire them (damage to the player at regular difficulty, cadence).
const WAW_WEAPONS = {
  type99_rifle: 'iw5_ak47_mp', type99_rifle_bayonet: 'iw5_ak47_mp', type99_rifle_scoped: 'iw5_acr_mp', type100_smg: 'iw5_mp5_mp', nambu: 'iw5_m9_mp',
  thompson: 'iw5_mp5_mp', m1garand: 'iw5_m16_mp', shotgun: 'iw5_1887_mp', colt: 'iw5_m9_mp', bar: 'iw5_acr_mp', springfield: 'iw5_m16_mp', kar98k: 'iw5_ak47_mp', mp40: 'iw5_mp5_mp', mosin_rifle: 'iw5_ak47_mp', ppsh: 'iw5_pp90m1_mp', stg44: 'iw5_fad_mp', default: null,
};

export async function loadCampaignData(level, fetcher = fetch) {
  const r = await fetcher(`/build/ai-campaign-pack-${level}.json`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`build/ai-campaign-pack-${level}.json is missing; run node tools/ai-build-waw-campaign-pack.mjs ${level}.`);
  return { pack: await r.json() };
}

export async function createAI(world, options = {}) {
  const level = options.level ?? world.mapId ?? 'mak';
  const data = options.data ?? world.aiData ?? await loadCampaignData(level, options.fetcher ?? fetch);
  const pack = data.pack, random = world.random ?? Math.random;
  const graph = createPathGraph(world.paths ?? pack.paths, { ground: data.nodeGround ?? null }), nodes = graph.nodes;
  // Path-search accounting (debugStats): calls, failures and time.
  const pathStats = { calls: 0, failed: 0, ms: 0, trace: !!options.tracePaths, sites: {} }, rawFindPath = graph.findPath.bind(graph);
  graph.findPath = (...args) => { const t0 = performance.now(), p = rawFindPath(...args); pathStats.ms += performance.now() - t0; pathStats.calls++; if (!p) { pathStats.failed++; if (pathStats.trace) { const site = (new Error().stack.split('\n')[2] ?? '').trim().replace(/.*\//, ''); pathStats.sites[site] = (pathStats.sites[site] ?? 0) + 1; } } return p; };
  const allow = (from, link) => true;
  const emit = (e, d) => { try { world.emit?.(e, d); } catch (error) { console.error(error); } };
  let time = 0, traceBudget = 40;
  const trace = r => { if (!world.trace || traceBudget <= 0) return null; traceBudget--; try { return world.trace(r); } catch { return null; } };
  const player = () => { const s = world.player?.state?.(); return s ? { ...s, team: 'allies', isPlayer: true } : null; };
  const playersAll = () => {
    const list = [], s = player();
    if (s && s.targetable !== false && s.role !== 'director') list.push({ ...s, id: 'local' });
    for (const p of world.players?.() ?? []) if (p?.position && p.role !== 'director' && p.targetable !== false && p.id !== 'local') list.push({ position: p.position, stance: p.stance ?? 'stand', velocity: [0, 0, 0], downed: !!p.downed, team: 'allies', isPlayer: true, remote: true, id: p.id });
    return list;
  };

  // ---- actors ----
  const actors = new Map(), byHandle = new Map(), claimed = new Set(), grenades = [];
  let nextId = 1;
  const maxAI = options.maxAI ?? 32; // BORROWED: Wii AI budget per level (the Wii aitypes carry wiiOptimized flags)
  const asTarget = a => ({ position: a.pos, stance: a.stance ?? 'stand', velocity: [0, 0, 0], downed: a.state === 'dead', actor: a, team: a.team });
  const enemiesOf = team => {
    const list = [];
    // Co-op: every standing player (local + world.players(), never a director) is a target for the Japanese.
    if (team === 'axis') { for (const p of playersAll()) if (!p.downed && !p.ignoreme) list.push(p); }
    for (const a of actors.values()) if (a.state !== 'dead' && a.team !== team && !a.ignoreme) list.push(asTarget(a));
    return list;
  };
  // Closest enemy, preferring one already seen (target persistence).
  function pickTarget(a) {
    if (a.ignoreall) return null;
    const list = enemiesOf(a.team); if (!list.length) return null;
    const refOf = t => t.isPlayer ? 'player:' + (t.id ?? 'local') : t.actor.id;
    if (a.targetRef !== undefined && time < a.retargetAt) { const keep = list.find(t => refOf(t) === a.targetRef); if (keep) return keep; }
    let best = null, bestD = Infinity;
    for (const t of list) { const d = d3(t.position, a.pos); if (d < bestD) { bestD = d; best = t; } }
    a.targetRef = refOf(best); a.retargetAt = time + 1.5; return best;
  }
  const env = {
    graph, allow, trace, random, claimed, grenades, emit, time: () => time,
    target: a => a ? pickTarget(a) : enemiesOf('axis')[0] ?? null,
    targets: () => [...playersAll(), ...[...actors.values()].filter(a => a.state !== 'dead').map(asTarget)].filter(Boolean),
    damageTarget(amount, info, target) {
      if (!target) return;
      if (target.remote) { alert(target.position); try { world.damageRemotePlayer?.(target.id, amount, info); } catch (error) { console.error(error); } return; }
      if (target.isPlayer) { alert(player()?.position); const r = world.player?.damage?.(amount, info); if (r?.downed) emit('player_downed', {}); return; }
      if (target.actor) hurt(target.actor, amount, info);
    },
  };
  // Vehicles: AI-side stand-ins on the level's vehicle paths (campaign-vehicles.mjs); a node's script_flag_set sets the flag.
  const vehicles = createVehicles({ entities: data.entities ?? world.mapEntities ?? [], time: () => time, random,
    emit: (e, p) => { if (e === 'vehicle_node' && p.flagSet) setFlag(p.flagSet); emit(e, p); },
    trace: r => { try { return world.trace ? world.trace(r) : undefined; } catch { return undefined; } },
    enemiesOf: team => enemiesOf(team), damage: (t, amount, info) => env.damageTarget(amount, info, t) });
  function spawnVisual(a) {
    const apply = h => { if (a.removed) { h.remove(); return; } a.handle = h; byHandle.set(h.id, a); };
    if (world.infantry?.spawn) world.infantry.spawn({ kind: 'soldier', team: a.team, classname: a.classname, weapon: a.def.weapon, origin: a.pos, yaw: a.yaw }).then(apply, e => console.error('Infantry actor failed to spawn.', e));
  }
  function defFor(classname, extra = {}) {
    const t = pack.aitypes[classname] ?? {};
    return { ref: classname, classname, kind: 'soldier', weapon: WAW_WEAPONS[t.weapon] ?? WAW_WEAPONS.default, wawWeapon: t.weapon ?? null, altWeapon: t.grenadeAmmo ? 'fraggrenade' : null,
      health: extra.health ?? t.health ?? 100, accuracy: (t.accuracy ?? .2) / .2, speed: 1, ...extra };
  }
  function spawnFrom(s, { force = false } = {}) {
    if (!force && aliveCount() >= maxAI) return null;
    if (s.spawned >= (s.count ?? 1) && s.spawner) return null;
    s.spawned = (s.spawned ?? 0) + 1;
    const def = defFor(s.classname, s.script_startinghealth ? { health: s.script_startinghealth } : {});
    // Spawner origins are not always on the floor (a Makin guard stood waist-deep): drop to the floor under the origin.
    const origin = s.origin.slice();
    try { const tr = world.trace?.({ start: [origin[0], origin[1], origin[2] + 48], end: [origin[0], origin[1], origin[2] - 160], mask: 1 }); if (tr && !tr.startSolid && tr.fraction < 1) origin[2] = origin[2] + 48 - 208 * tr.fraction; } catch {}
    const id = nextId++, a = createInfantry(env, def, { origin, yaw: s.angles?.[1] ?? 0, id });
    Object.assign(a, { team: s.team, classname: s.classname, spawnerIndex: s.index, forcecolor: s.script_forcecolor ?? null, ignoreme: !!s.script_ignoreme, ignoreall: !!s.script_ignoreall,
      banzai: !!s.script_banzai_spawn || /katana/.test(s.classname), playerseek: !!s.script_playerseek, killspawner: s.script_killspawner ?? null,
      shielded: s.team === 'allies' && (!!s.script_animname || /_hero\d|roebuck|polonsky|sullivan|reznov|chernov|sarge/.test(s.classname) || /^(hero\d|sarge)$/.test(s.script_noteworthy ?? '')) /* magic_bullet_shield: the named heroes (mak.gsc Sullivan/Roebuck, oki2.gsc level.sarge/level.polonsky) */, fallbackNum: s.script_fallback ?? null, fallbackGroup: s.script_fallback_group ?? null, goalVolume: s.script_goalvolume ?? null });
    // go_to_node: a spawner's target node is its first goal.
    if (s.target) { const n = nodes.findIndex(x => x.targetname === s.target); if (n >= 0) { a.fixedGoal = linkedGoal(n); a.targetGoal = true; } }
    // A guy placed on a linkless node (Makin's stilt-hut node_guards) paths from the closest linked node.
    if (a.node >= 0) a.node = linkedGoal(a.node);
    actors.set(id, a);
    // Fallbackers spawned after their group fell back go straight to a fallback node (fallback_ai_think).
    const g = fallback.get(a.fallbackNum); if (g && !s.spawner) g.max++;
    if (g?.initiated) sendToFallback(a, g); else applyGoalVolume(a);
    spawnVisual(a); emit('ai_spawn', { id, team: a.team, classname: a.classname });
    return a;
  }
  // Level-script spawns (spawn_ai on every spawner with that targetname).
  function instanceSpawnGroup(targetname, { force = true } = {}) { const out = []; for (const s of spawners) if (s.targetname === targetname && !s.dead) for (let i = 0; i < burst(s); i++) { const a = spawnFrom(s, { force }); if (a) out.push(a.id); } return out; }
  // A spawner's count is how many it may produce; a flood / 'infinite' count (9999) gives one at a time (a burst of count put ~4000 guys into Vendetta at once).
  const burst = s => !s.spawner ? 1 : (s.count ?? 1) > 8 ? 1 : Math.max(1, s.count ?? 1);
  const aliveCount = () => { let n = 0; for (const a of actors.values()) if (a.state !== 'dead') n++; return n; };
  function hurt(a, amount, info = {}) {
    if (a.state === 'dead') return false;
    a.health -= amount; a.lastDamage = time; alert(a.pos);
    // magic_bullet_shield: the named squad heroes (script_animname) never die.
    if (a.shielded && a.health <= 0) { a.health = 1; return false; }
    if (a.health > 0) return false;
    killInfantry(env, a, info); a.diedAt = time; emit('ai_death', { id: a.id, team: a.team, by: info.attacker ?? null, hitLocation: info.hitLocation ?? null });
    fallbackDeath(a);
    return true;
  }

  // About 13% of the compiled Makin nodes (mostly node_guard) carry no links:
  // the engine paths to the nearest linked node and walks the last stretch.
  // Here a linkless goal resolves to the closest linked node within 256.
  const anchors = new Map();
  function linkedGoal(i) {
    if (i < 0 || pack.paths.nodes[i]?.links?.length) return i;
    if (anchors.has(i)) return anchors.get(i);
    const o = pack.paths.nodes[i].origin; let best = i, bestD = 256;
    pack.paths.nodes.forEach((n, j) => { if (!n.links?.length || Math.abs(n.origin[2] - o[2]) > 96) return; const d = Math.hypot(n.origin[0] - o[0], n.origin[1] - o[1]); if (d < bestD) { bestD = d; best = j; } });
    anchors.set(i, best); return best;
  }

  // ---- fallback (maps/_spawner.gsc fallback_overmind / fallback_wait / fallback_ai) ----
  // Nodes with script_fallback N are group N's retreat spots. The group falls
  // back when a trigger with script_fallback N fires, or once script_percent
  // (default 50%) of its fallbackers have died. Each fallbacker takes a random
  // unoccupied node, ignores suppression (and ignores enemies on the way when
  // the trigger says script_ignoreall) and holds there. The previous group's
  // stragglers join the next group (fallback_add_previous_group).
  const fallback = new Map();
  pack.paths.nodes.forEach((n, i) => { if (n.fallback === null || n.fallback === undefined) return; if (!fallback.has(n.fallback)) fallback.set(n.fallback, { num: n.fallback, nodes: [], occupied: new Set(), initiated: false, dead: 0, max: 0, percent: .5, ignoreall: false }); fallback.get(n.fallback).nodes.push(i); });
  for (const s of pack.spawners) { const g = fallback.get(s.script_fallback); if (g && s.spawner) g.max += Math.max(1, s.count ?? 1); }
  for (const t of pack.triggers) { const g = fallback.get(t.script_fallback); if (g && t.script_percent !== undefined && g.percent === .5) g.percent = t.script_percent / 100; if (g && t.script_ignoreall) g.ignoreall = true; }
  function sendToFallback(a, g) {
    const free = g.nodes.filter(n => !g.occupied.has(n)); if (!free.length) return;
    const node = free[Math.floor(random() * free.length)];
    g.occupied.add(node); a.fallbackNode = node; a.fixedGoal = linkedGoal(node); a.path = null; a.ignoresuppression = true;
    if (g.ignoreall && !a.ignoreall) { a.ignoreall = true; a.fallbackIgnore = true; }
    emit('ai_fallback', { id: a.id, num: g.num, node });
  }
  function initiateFallback(num) {
    const g = fallback.get(num); if (!g || g.initiated) return false;
    g.initiated = true;
    for (const a of actors.values()) if (a.state !== 'dead' && a.fallbackNum === num - 1 && fallback.get(num - 1)?.initiated) { const p = fallback.get(num - 1); if (a.fallbackNode !== undefined) p.occupied.delete(a.fallbackNode); a.fallbackNum = num; g.max++; }
    let n = 0; for (const a of actors.values()) if (a.state !== 'dead' && a.fallbackNum === num) { sendToFallback(a, g); n++; }
    emit('fallback', { num, ai: n, nodes: g.nodes.length });
    return true;
  }
  function fallbackDeath(a) {
    const g = fallback.get(a.fallbackNum); if (!g) return;
    if (a.fallbackNode !== undefined) g.occupied.delete(a.fallbackNode);
    g.dead++; if (!g.initiated && g.max > 0 && g.dead >= g.max * g.percent) initiateFallback(g.num);
  }
  function fallbackArrive(a) {
    if (a.fallbackNode === undefined || !a.fallbackIgnore) return;
    const o = nodes[a.fallbackNode]?.origin; if (o && d2(a.pos, o) < Math.max(32, pack.paths.nodes[a.fallbackNode].radius ?? 0)) { a.ignoreall = false; a.fallbackIgnore = false; }
  }

  // ---- goal volumes (set_goal_volume: SetGoalVolume(level.goalVolumes[script_goalvolume])) ----
  // The volume is an info_volume brush. Bounds come from the game when it
  // exposes them (world.volumes / world.triggers by entity index); until then
  // APPROXIMATED as nodes within 384 of the volume origin. A guy with a goal
  // volume and no other order takes a node inside it, cover first.
  const volumeNodes = new Map();
  function nodesInVolume(key) {
    if (volumeNodes.has(key)) return volumeNodes.get(key);
    const v = pack.volumes?.find(x => String(x.script_goalvolume) === String(key)); if (!v) return [];
    let inside = null;
    try {
      const b = v.index !== undefined ? (world.volumes?.get?.(v.index) ?? world.triggers?.get?.(v.index)) : null;
      if (b?.mins && b?.maxs && (!b.classname || b.classname === 'info_volume')) inside = o => o[0] >= b.mins[0] && o[0] <= b.maxs[0] && o[1] >= b.mins[1] && o[1] <= b.maxs[1] && o[2] >= b.mins[2] - 16 && o[2] <= b.maxs[2];
    } catch (error) { console.error(error); }
    const exact = !!inside;
    inside ??= o => d2(o, v.origin) <= 384 && Math.abs(o[2] - v.origin[2]) < 256;
    const list = pack.paths.nodes.map((n, i) => ({ n, i })).filter(({ n }) => n.links?.length && inside(n.origin))
      .sort((x, y) => (/cover|concealment/.test(y.n.classname) ? 1 : 0) - (/cover|concealment/.test(x.n.classname) ? 1 : 0)).map(x => x.i);
    if (exact) volumeNodes.set(key, list); // the approximation is retried once the bounds arrive
    return list;
  }
  function applyGoalVolume(a) {
    if (a.goalVolume === null || a.goalVolume === undefined || a.fixedGoal !== undefined && a.fixedGoal !== null) return;
    const list = nodesInVolume(a.goalVolume); if (!list.length) return;
    const free = list.filter(n => !claimed.has(n)), pool = free.length ? free : list;
    a.fixedGoal = pool[Math.floor(random() * Math.min(pool.length, 6))];
  }

  // ---- spawners, triggers, colors ----
  const spawners = pack.spawners.map(s => ({ ...s, spawned: 0, dead: false }));
  // Placed (non-spawner) guys exist at level start (squad mates, sentries).
  for (const s of spawners) if (!s.spawner) spawnFrom(s, { force: true });
  const firedTriggers = new Set();
  function fireTrigger(ref) {
    const t = typeof ref === 'number' ? pack.triggers.find(x => x.index === ref) : pack.triggers.find(x => x.targetname === ref || x.index === ref);
    if (!t || (firedTriggers.has(t.index) && !(t.spawnflags & 0))) return false;
    firedTriggers.add(t.index);
    // kill_spawner(trigger): spawners with the same script_killspawner never spawn again.
    if (t.script_killspawner !== undefined) for (const s of spawners) if (s.script_killspawner === t.script_killspawner) s.dead = true;
    // trigger_spawn: every spawner targeted by the trigger.
    if (t.target) for (const s of spawners) if (s.targetname === t.target && !s.dead) for (let i = 0; i < burst(s); i++) spawnFrom(s, { force: s.script_forcespawn !== undefined });
    // Color orders.
    if (t.script_color_allies) issueColors('allies', t.script_color_allies);
    if (t.script_color_axis) issueColors('axis', t.script_color_axis);
    if (t.script_flag) setFlag(t.script_flag);
    if (t.script_fallback !== undefined) initiateFallback(t.script_fallback); // fallback_think: "fallbacker_trigger" + N
    emit('trigger', { index: t.index, targetname: t.targetname ?? null, target: t.target ?? null });
    for (const fn of scriptHooks.trigger.get(t.index) ?? []) { try { fn(); } catch (error) { console.error(error); } }
    return true;
  }
  const flags = new Set();
  const scriptHooks = { trigger: new Map(), flag: new Map(), timers: [] }, lastColor = new Map();
  function setFlag(name) {
    if (flags.has(name)) return; flags.add(name); emit('flag', { name });
    for (const fn of scriptHooks.flag.get(name) ?? []) { try { fn(); } catch (error) { console.error(error); } }
  }
  // activate_color_trigger: each code (e.g. "r1") sends that color's AI to its nodes.
  function issueColors(team, codes) {
    for (const code of String(codes).trim().split(/\s+/)) {
      const color = code[0], field = team === 'allies' ? 'colorAllies' : 'colorAxis';
      // Cover nodes first (get_prioritized_colorCoded_nodes), then path nodes.
      const candidates = pack.paths.nodes.map((n, i) => ({ n, i })).filter(({ n }) => n[field]?.split(/\s+/).includes(code)).sort((x, y) => (/cover|concealment/.test(y.n.classname) ? 1 : 0) - (/cover|concealment/.test(x.n.classname) ? 1 : 0)).map(x => x.i);
      lastColor.set(team + ':' + color, code);
      const squad = [...actors.values()].filter(a => a.state !== 'dead' && a.team === team && a.forcecolor === color);
      squad.forEach((a, k) => { const node = candidates[k % Math.max(1, candidates.length)]; if (node !== undefined) { a.fixedGoal = linkedGoal(node); a.colorNode = node; a.colorCode = code; } });
      emit('color_order', { team, code, ai: squad.length, nodes: candidates.length });
    }
  }
  world.on?.('use_complete', d => { const k = d?.target; const t = pack.triggers.find(x => x.classname === 'trigger_use' && (x.index === k || x.targetname === k || x.script_noteworthy === k)); if (t) fireTrigger(t.index); });
  const brushes = new Map(), brushMissAt = new Map();
  function brushOf(t) {
    if (brushes.has(t.index)) return brushes.get(t.index);
    // Packs that carry the brush bounds (BO packs: clipMap submodel + entity origin) need no world.triggers.
    if (t.mins && t.maxs) { const test = p => p[0] >= t.mins[0] && p[0] <= t.maxs[0] && p[1] >= t.mins[1] && p[1] <= t.maxs[1] && p[2] >= t.mins[2] - 16 && p[2] <= t.maxs[2]; brushes.set(t.index, test); return test; }
    if (!world.triggers?.get || time < (brushMissAt.get(t.index) ?? -1)) return null;
    let test = null;
    try {
      // world.triggers (web/game/map-triggers.mjs): keyed by the map entity index, which is the pack's
      // trigger index; checked against classname and origin in case the entity lists ever differ.
      const b = world.triggers.get(t.index);
      const same = b && b.classname === t.classname && (!b.origin || Math.hypot(b.origin[0] - t.origin[0], b.origin[1] - t.origin[1], b.origin[2] - t.origin[2]) < 1);
      // Points are feet positions; a 36-unit body reaches a little above them.
      const body = q => [[q[0], q[1], q[2]], [q[0], q[1], q[2] + 36]];
      if (same && typeof world.triggers.containsPoint === 'function') test = q => body(q).some(x => world.triggers.containsPoint(t.index, x));
      else if (same && b.mins && b.maxs) test = q => body(q).some(x => x[0] >= b.mins[0] && x[0] <= b.maxs[0] && x[1] >= b.mins[1] && x[1] <= b.maxs[1] && x[2] >= b.mins[2] && x[2] <= b.maxs[2]);
    } catch (error) { console.error(error); }
    // Misses retry every 2 s: the map may still be loading.
    if (test) brushes.set(t.index, test); else brushMissAt.set(t.index, time + 2);
    return test;
  }
  const offTriggers = new Set(); // trigger_off by the level script (a script fireTrigger still works)
  function stepTriggers() {
    const p = player(); if (!p) return;
    for (const t of pack.triggers) {
      if (firedTriggers.has(t.index) || offTriggers.has(t.index)) continue;
      // trigger_use fires on the use press, not on presence: the game's 'use_complete' {target} (below), or a level script.
      if (t.classname === 'trigger_use') continue;
      // Real volumes from gameplay when present (world.triggers); the radius stand-in below otherwise.
      const real = brushOf(t);
      if (real) { if (real(p.position)) fireTrigger(t.index); continue; }
      if (t.shape !== 'radius' && options.brushTriggerRadius === 0) continue;
      // Brush volumes need the WaW clip map: APPROXIMATED as a 160-unit radius around the trigger origin.
      const r = t.shape === 'radius' ? t.radius ?? 64 : options.brushTriggerRadius ?? 160, h = t.shape === 'radius' ? t.height ?? 128 : 256;
      if (d2(p.position, t.origin) <= r && p.position[2] >= t.origin[2] - 16 && p.position[2] <= t.origin[2] + h) fireTrigger(t.index);
    }
  }

  // ---- combat alert ----
  // Placed guys carry script_ignoreall for scripted intros; in WaW each level's
  // script (e.g. maps/mak.gsc) clears it when its fight starts. APPROXIMATED here
  // generically: the first shot that lands (on an AI or the player) wakes every
  // ignoreall guy within 1500, and the alert spreads from there. A trigger-driven
  // fallback with script_ignoreall sets its own (fallbackIgnore) and is left alone.
  const ALERT_RADIUS = 1500;
  function alert(at) {
    if (!at || options.alerts === false) return;
    for (const a of actors.values()) if (a.ignoreall && !a.fallbackIgnore && a.state !== 'dead' && d2(a.pos, at) <= ALERT_RADIUS) { a.ignoreall = false; emit('ai_alerted', { id: a.id }); }
  }
  // Combat also wakes the player's area when the player fires (world 'player_fire' events).
  world.on?.('player_fire', () => alert(player()?.position));

  // ---- banzai (animscripts/banzai.gsc): charge the nearest enemy, bayonet ----
  // Melee input for the last stand: a held flag on the player state, or 'player_melee' events.
  let meleeAt = -1;
  world.on?.('player_melee', () => { meleeAt = time; });
  const banzaiSeq = createBanzaiPlayerSequence({
    now: () => time, emit,
    damagePlayer: (amount, info) => { const r = world.player?.damage?.(amount, info); if (r?.downed) emit('player_downed', {}); return r; },
    shellshock: (seconds, name) => { try { world.player?.shellshock?.(seconds, name); } catch (error) { console.error(error); } },
    playerHealth: () => world.player?.state?.()?.health ?? 100,
    meleeHeld: () => { const s = world.player?.state?.(); return !!(s?.melee ?? s?.meleeHeld) || time - meleeAt < .15; },
    solo: () => !(world.players?.()?.length > 0),
    killAttacker: a => hurt(a, 1e6, { attacker: 'player', mod: 'MOD_MELEE', banzai: true }),
    endBanzai: a => { a.banzai = false; }, // continue_exposed_combat
  });
  function stepBanzai(a, dt) {
    const t = pickTarget(a); if (!t) return false;
    a.anim.aim = null; a.anim.melee = false;
    if (banzaiSeq.active?.attacker === a) { a.anim.melee = true; a.yaw = Math.atan2(t.position[1] - a.pos[1], t.position[0] - a.pos[0]) * 180 / Math.PI; return true; }
    const dist = d2(a.pos, t.position);
    if (!a.yelled && dist < BANZAI.yellDistance) { a.yelled = true; emit('banzai_yell', { id: a.id }); }
    if (dist <= BANZAI.meleeDistance && Math.abs(t.position[2] - a.pos[2]) < 64) {
      if (t.isPlayer) { if (banzaiSeq.start(a)) a.anim.melee = true; return true; }
      // banzai_melee_ai_seq: the outcome depends on where the attacker comes from.
      const d = t.actor, r = resolveAiBanzai({ attackerPos: a.pos, defenderPos: d.pos, defenderYaw: d.yaw, defenderShielded: !!d.shielded, random });
      emit('banzai_melee', { attacker: a.id, defender: d.id, side: r.side, attackerWins: r.attackerWins });
      if (r.attackerWins) { hurt(d, 1e6, { attacker: 'banzai:' + a.id, mod: 'MOD_MELEE' }); a.banzai = false; }
      else hurt(a, 1e6, { attacker: 'ai:' + d.id, mod: 'MOD_MELEE' });
      return true;
    }
    const speed = dist < BANZAI.walkDistance ? INFANTRY.walkSpeed ?? INFANTRY.runSpeed * .5 : INFANTRY.runSpeed * BANZAI.speedScale;
    a.repath = (a.repath ?? 0) - dt;
    if (!a.path || a.repath <= 0) {
      a.repath = .5; const goal = graph.nearest(t.position, { maxDist: 600, maxDz: 160 });
      a.node ??= graph.nearest(a.pos, { maxDist: 600, maxDz: 160 });
      a.path = graph.findPath(a.node, goal, { allow }); a.pathIndex = 0;
      // A fresh path starts at the last node reached: skip it when it is behind.
      if (a.path?.length > 1 && d2(a.pos, nodes[a.path[1]].origin) < d2(nodes[a.path[0]].origin, nodes[a.path[1]].origin)) a.pathIndex = 1;
      // Same node as the target's: run straight in.
      if (a.path?.length === 1 && d2(a.pos, t.position) < d2(nodes[a.path[0]].origin, t.position)) a.pathIndex = 1;
    }
    if (a.path && a.pathIndex < a.path.length) {
      const o = nodes[a.path[a.pathIndex]].origin, dx = o[0] - a.pos[0], dy = o[1] - a.pos[1], d = Math.hypot(dx, dy);
      if (d < 16) { a.node = a.path[a.pathIndex]; a.pathIndex++; } else { const s = Math.min(d, speed * dt) / d; a.pos[0] += dx * s; a.pos[1] += dy * s; a.pos[2] += (o[2] - a.pos[2]) * s; a.yaw = Math.atan2(dy, dx) * 180 / Math.PI; }
    } else { const dx = t.position[0] - a.pos[0], dy = t.position[1] - a.pos[1], d = Math.hypot(dx, dy) || 1, s = Math.min(d, speed * dt) / d; a.pos[0] += dx * s; a.pos[1] += dy * s; a.pos[2] += (t.position[2] - a.pos[2]) * s; a.yaw = Math.atan2(dy, dx) * 180 / Math.PI; }
    return true;
  }

  // ---- level script lite ----
  const playerIn = index => {
    const t = pack.triggers.find(x => x.index === index); if (!t) return false;
    const test = brushOf(t);
    return playersAll().some(p => !p.downed && (test ? test(p.position) : d2(p.position, t.origin) <= (t.shape === 'radius' ? t.radius ?? 64 : options.brushTriggerRadius ?? 160) && p.position[2] >= t.origin[2] - 64 && p.position[2] <= t.origin[2] + 256));
  };
  const scriptApi = {
    interactiveUse: world.interactiveUse === true,
    level, time: () => time, emit, flag: name => flags.has(name), setFlag, fireTrigger, playerIn,
    trigger: index => pack.triggers.find(x => x.index === index) ?? null,
    onTrigger(index, fn) { (scriptHooks.trigger.get(index) ?? scriptHooks.trigger.set(index, []).get(index)).push(fn); },
    onFlag(name, fn) { (scriptHooks.flag.get(name) ?? scriptHooks.flag.set(name, []).get(name)).push(fn); },
    onPlayerFire(fn) { world.on?.('player_fire', fn); },
    onWorldEvent(name, fn) { world.on?.(name, fn); },
    playerPos: () => playersAll().find(p => !p.downed)?.position ?? null,
    // A goal node near a point (within `slack`, cover first): scripted follow / reposition.
    // Scripted move across what the graph cannot path (a cinematic or teleport in the level script): onto the node nearest pos.
    warp(a, pos) { const n = graph.nearest(pos, { maxDist: 800, maxDz: 200 }); if (n < 0) return false; a.pos = nodes[n].origin.slice(); a.node = linkedGoal(n); a.path = null; a.fixedGoal = undefined; a.goalNode = -1; return true; },
    routeTo(a, pos) { const n = graph.nearest(pos, { maxDist: 800, maxDz: 200 }); return n >= 0 && a.node >= 0 && !!graph.findPath(a.node, n, { allow }); },
    goTo(a, pos, slack = 128) { const n = graph.nearest(pos, { maxDist: 600, maxDz: 160 }); if (n < 0) return false; const cur = a.fixedGoal >= 0 ? nodes[a.fixedGoal]?.origin : null; if (cur && d2(cur, pos) <= slack) return true; a.fixedGoal = linkedGoal(n); a.path = null; return true; },
    spawnGroup: targetname => instanceSpawnGroup(targetname),
    // One more guy from a flood spawner group (a spawner whose last guy is dead; count ignored): BO defend_floodspawn / spawn_manager stand-in.
    spawnOne(targetname) { for (const s of spawners) { if (s.targetname !== targetname || s.dead) continue; if ([...actors.values()].some(a => a.spawnerIndex === s.index && a.state !== 'dead')) continue; s.spawned = 0; const a = spawnFrom(s, { force: true }); if (a) return a.id; } return null; },
    triggerOff(index) { offTriggers.add(index); }, triggerOn(index) { offTriggers.delete(index); },
    playersNear: (o, r) => playersAll().some(p => !p.downed && d2(p.position, o) <= r && Math.abs(p.position[2] - o[2]) < 200),
    axisNear: (o, r) => [...actors.values()].filter(a => a.team === 'axis' && a.state !== 'dead' && d2(a.pos, o) <= r).length,
    after(seconds, fn) { scriptHooks.timers.push({ at: time + seconds, fn }); },
    actors: () => [...actors.values()],
    wakeAll() { for (const a of actors.values()) if (a.ignoreall && !a.fallbackIgnore) a.ignoreall = false; },
    setColor(a, color) { a.forcecolor = color; const code = lastColor.get(a.team + ':' + color); if (code) issueColors(a.team, code); },
    kill(a, info = {}) { a.shielded = false; hurt(a, 1e6, info); },
    vehicles,
  };
  const levelScript = options.levelScript === false ? null : (options.levelScript ?? LEVEL_SCRIPTS[level])?.() ?? null;
  try { levelScript?.init(scriptApi); } catch (error) { console.error('Level script failed to start.', error); }

  function step(dt) {
    if (!Number.isFinite(dt) || dt <= 0 || dt > .25) dt = 1 / 60;
    time += dt; traceBudget = 40;
    for (let i = scriptHooks.timers.length - 1; i >= 0; i--) if (time >= scriptHooks.timers[i].at) { const { fn } = scriptHooks.timers.splice(i, 1)[0]; try { fn(); } catch (error) { console.error(error); } }
    try { levelScript?.step?.(scriptApi, dt); } catch (error) { console.error(error); }
    vehicles.step(dt, flags);
    stepTriggers(); banzaiSeq.step();
    for (const a of [...actors.values()]) {
      if (a.state === 'dead') { if (time - a.diedAt > 6) { actors.delete(a.id); if (a.handle) { byHandle.delete(a.handle.id); try { a.handle.remove(); } catch {} } } continue; }
      if (a.banzai && a.team === 'axis' && pickTarget(a)) { stepBanzai(a, dt); continue; }
      if (a.playerseek && a.team === 'axis') { const p = player(); if (p) { const n = graph.nearest(p.position, { maxDist: 600, maxDz: 160 }); if (n >= 0 && n !== a.fixedGoal && time >= (a.seekAt ?? 0)) { a.fixedGoal = n; a.seekAt = time + 2; } } }
      stepInfantry(env, a, dt); fallbackArrive(a);
      // Reached the spawner's target node: the goal volume takes over (set_goal_volume).
      if (a.targetGoal && a.goalVolume !== null && a.fixedGoal !== null && a.fixedGoal !== undefined && d2(a.pos, nodes[a.fixedGoal].origin) < 48) { a.targetGoal = false; const keep = a.fixedGoal; a.fixedGoal = null; applyGoalVolume(a); a.fixedGoal ??= keep; }
    }
    stepGrenades(env, grenades);
    separateInfantry([...actors.values()].filter(a => !(banzaiSeq.active?.attacker === a)), dt);
  }
  function render(dt = 1 / 60) {
    if (!Number.isFinite(dt) || dt <= 0 || dt > .25) dt = 1 / 60;
    for (const a of actors.values()) if (a.handle) { a.handle.setTransform?.(a.pos, a.yaw); a.handle.setAnim?.(infantryAnimState(a, dt)); }
  }
  function damageActor(id, info = {}) {
    const a = byHandle.get(id) ?? actors.get(id);
    if (!a || a.state === 'dead') return { killed: false, points: 0 };
    banzaiSeq.interrupt(a);
    const killed = hurt(a, info.amount ?? 0, { ...info, attacker: 'player' });
    return { killed, points: 0 };
  }
  const instance = {
    get playerSequence() { return banzaiSeq.active?.phase ?? null; },
    step, render, damageActor, fireTrigger,
    // The game's hits on a vehicle stand-in (rockets, satchels, tank shells): id from vehicleSnapshot().
    damageVehicle(id, info = {}) { return { killed: vehicles.damage(id, info.amount ?? 0, { ...info, attacker: info.attacker ?? 'player' }) }; },
    vehicleSnapshot: () => vehicles.snapshot(),
    debugVehicle: name => vehicles.get(name) ?? null,
    onPlayerDowned() { emit('mission_failed', { level }); },
    spawnActor({ classname, origin, yaw = 0, team = null } = {}) { const s = { index: -1, classname, origin, angles: [0, yaw, 0], team: team ?? (/^actor_axis/.test(classname) ? 'axis' : 'allies'), spawner: false }; return spawnFrom(s, { force: true })?.id ?? null; },
    // Level-script spawns (spawn_ai on every spawner with that targetname).
    spawnGroup(targetname, { force = true } = {}) { return instanceSpawnGroup(targetname, { force }); },
    debugScript: { playerIn: i => playerIn(i), setFlag: n => setFlag(n), flags: () => [...flags], complete: () => !!levelScript?.complete, brush: i => { const t = pack.triggers.find(x => x.index === i); return t ? !!brushOf(t) : null; } },
    debugStats() { const s = { calls: pathStats.calls, failed: pathStats.failed, ms: Math.round(pathStats.ms), sites: Object.entries(pathStats.sites).sort((a, b) => b[1] - a[1]).slice(0, 4) }; pathStats.calls = pathStats.failed = pathStats.ms = 0; pathStats.sites = {}; return s; },
    debugActor(id) { const a = actors.get(id); return a && { node: a.node ?? null, path: a.path?.length ?? null, pathIndex: a.pathIndex ?? null, seen: !!a.seen, target: a.targetRef ?? null, goalNode: a.goalNode ?? null, ignoreall: !!a.ignoreall, move: a.anim?.move ?? null }; },
    get flags() { return [...flags]; },
    get state() { return { mode: 'campaign', level, alive: aliveCount(), triggers: firedTriggers.size, flags: [...flags], missionComplete: !!levelScript?.complete, banzai: banzaiSeq.active ? { id: banzaiSeq.active.attacker.id, phase: banzaiSeq.active.phase } : null,
      fallback: [...fallback.values()].map(g => ({ num: g.num, initiated: g.initiated, dead: g.dead, max: g.max, percent: g.percent, nodes: g.nodes.length })), actors: [...actors.values()].map(a => ({ id: a.id, team: a.team, classname: a.classname, spawnerIndex: a.spawnerIndex, state: a.state, color: a.colorCode ?? null, goal: a.fixedGoal ?? null, fallback: a.fallbackNum ?? null, fallbackNode: a.fallbackNode ?? null, banzai: !!a.banzai, ignoreall: !!a.ignoreall, pos: a.pos.map(Math.round), health: Math.round(a.health) })) }; },
    dispose() { for (const a of actors.values()) { a.removed = true; try { a.handle?.remove(); } catch {} } actors.clear(); byHandle.clear(); },
  };
  if (typeof window !== 'undefined' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(window.location?.hostname ?? '')) window.__codCityCampaign = instance;
  return instance;
}
