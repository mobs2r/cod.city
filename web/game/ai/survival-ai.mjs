// Survival AI for the ai-hooks.mjs contract (mode 'survival'): MW3 Survival
// waves from the Wii retail tables (survival-waves.mjs) fought by the shared
// infantry brain (infantry-core.mjs) and dogs, on any map with a survival
// pack (build/ai-survival-pack-<map>.json: spawn points, node floor heights,
// optional blockers). Until MW3 Underground loads, the pack is a stand-in map.
// Visuals: world.infantry (game-side soldier/dog/chopper actors) when present;
// otherwise dogs use the actor service with the zombie_wolf model and the
// retail dog clips, and soldiers are plainly labelled stand-in figures.
import { createPathGraph } from './path-graph.mjs';
import { applyBlockers } from './kino-navigation.mjs';
import { parseSurvivalTables, waveComposition, waveSquads, BORROWED } from './survival-waves.mjs';
import { createInfantry, stepInfantry, killInfantry, stepGrenades, INFANTRY } from './infantry-core.mjs';
import { createAnimPlayer, loadZombieMotion } from './zombie-motion.mjs';
import { infantryAnimState } from './infantry-visual.mjs';
import { createChopper, stepChopper, chopperHit, CHOPPER } from './survival-chopper.mjs';
import { actorStepSize, stepOnStairs, stairCandidate, advanceStairBake, routePoint, arriveRoute, stairTraceTurn } from './stair-step.mjs';

const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const yawTo = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
// BORROWED (PC MW3 survival): dog bite, martyrdom C4 and VX gas values.
const DOG = { bite: 30, biteRange: 64, biteCooldown: 1, speedScale: 1 };
const MARTYRDOM = { fuse: 2.5, radius: 256, inner: 150, outer: 30 };
const CHEMICAL = { duration: 6, radius: 160, dps: 12 };
const SPAWN = { minDist: 700, avoidSight: true };
// Claymore enemies ('Guys that place claymores'): plant one when the player is
// 350-900 away, at most 2 alive each, 12 s apart. The claymore trips at 70
// units in its 120-degree front arc. BORROWED: claymore_zm (Wii BO1) blast
// 200 radius, 200 -> 50 damage; placement rules from PC MW3 survival.
const CLAYMORE = { plantMin: 350, plantMax: 900, perGuy: 2, interval: 12, trip: 70, arc: 60, fuse: .3, radius: 200, inner: 200, outer: 50 }; // BORROWED: survival spawns away from and out of sight of the player

export async function loadSurvivalData(map, fetcher = fetch) {
  const json = async p => { const r = await fetcher(p, { cache: 'no-store' }); if (!r.ok) throw new Error(`${p} is missing; run the tools/ai-*.mjs builders.`); return r.json(); };
  const pack = await json(`/build/ai-survival-pack-${map}.json`);
  const [tables, blockers, dogMotion] = await Promise.all([json('/build/ai-mw3-survival-tables.json'), pack.blockers ? json(pack.blockers) : null,
    loadZombieMotion(fetcher, 'ai-dog-motion').catch(() => null)]);
  return { pack, tables, blockers, dogMotion };
}

export async function createAI(world, options = {}) {
  const map = options.map ?? world.mapId ?? world.map?.id ?? 'zombie_theater';
  const data = options.data ?? world.aiData ?? await loadSurvivalData(map, options.fetcher ?? fetch);
  const random = world.random ?? Math.random, tracers = [];
  const emit = (e, p) => { if (e === 'ai_fire' && !world.infantry && world.THREE && world.scene) tracers.push(tracer(world.THREE, world.scene, p)); try { world.emit?.(e, p); } catch (error) { console.error(error); } };
  const paths = world.paths ?? data.pack.paths;
  const graph = createPathGraph(paths, { ground: data.pack.nodeGround ?? data.blockers?.nodeGround }), nodes = graph.nodes;
  world.registerNavigation?.(graph);
  const nav = data.blockers && data.pack.sources ? applyBlockers(graph, data.blockers, data.pack.sources) : null;
  const allow = (from, link) => !(link.negotiation && (nav?.isMantle(from, link.to) || /^zombie_wall_crawl/.test(nodes[from].animscript ?? '')));
  const tables = parseSurvivalTables(data.tables, { waves: data.pack.waves ?? 'sp/survival_waves.csv' });
  const dogMotion = data.dogMotion ?? null;

  let time = 0, traceBudget = 32, ended = false;
  const trace = r => { if (!world.trace || traceBudget <= 0) return null; traceBudget--; try { return world.trace(r); } catch { return null; } };
  const groundZ = (p, up = 24, down = 96) => { const t = trace({ start: [p[0], p[1], p[2] + up], end: [p[0], p[1], p[2] - down], mask: 1 }); return t && !t.startSolid && t.fraction < 1 ? p[2] + up - (up + down) * t.fraction : null; };
  const player = () => world.player?.state?.() ?? null;
  const targetable = p => p && p.targetable !== false && p.role !== 'director' && !p.downed;
  function targets() {
    const list = [], local = player();
    if (targetable(local)) list.push({ ...local, id: 'local', isPlayer: true });
    for (const p of world.players?.() ?? []) if (p?.position && targetable(p)) list.push({ position: p.position, stance: p.stance ?? 'stand', velocity: p.velocity ?? [0, 0, 0], eyeHeight: 60, id: p.id, remote: true });
    return list;
  }
  const grenades = [], clouds = [], claimed = new Set(), damageLog = []; // damageLog: the last AI hits on the local player (debugDamage)
  const env = {
    graph, allow, trace, random, claimed, grenades, emit, time: () => time, targets: () => targets(),
    // The nearest targetable player: the local one unless it is the director (targetable false),
    // plus the other players in a multiplayer match (world.players(), never the director).
    target: a => {
      if (ended) return null;
      const combatants = [...actors.values()].filter(x => x.state !== 'dead' && (x.def.friendly === true) !== (a?.def.friendly === true)).map(x => ({ id: `actor:${x.id}`, actor: x.id, isPlayer: false, position: x.pos, eyeHeight: 60, velocity: x.visualVel ?? [0, 0, 0] }));
      if (a?.disabled) return null;
      const list = a?.def.friendly ? [...combatants, ...(world.enemyActors?.() ?? [])] : [...targets(), ...combatants];
      if (!a || list.length < 2) return list[0] ?? null; return list.reduce((b, t) => d3(t.position, a.pos) < d3(b.position, a.pos) ? t : b);
    },
    damageTarget(amount, info, target) {
      if (target?.external) { world.damageEnemyActor?.(target.external, amount, info); return; }
      if (target?.actor) { damageActor(target.actor, { ...info, amount, friendlyAttack: true, internalActor: true }); return; }
      if (target?.remote) { try { world.damageRemotePlayer?.(target.id, amount, info); } catch (error) { console.error(error); } return; }
      if (!world.player?.damage || player()?.targetable === false) return;
      damageLog.push({ t: Math.round(time * 100) / 100, amount: Math.round(amount), attacker: info?.attacker ?? null, mod: info?.mod ?? null }); if (damageLog.length > 12) damageLog.shift();
      const r = world.player.damage(amount, info); if (r?.downed) handleDowned();
    },
  };
  function refreshFlags() { if (!nav) return; reach = null; nav.update(new Set([...(world.zoneFlags?.() ?? []), ...(world.power?.on ? ['power_on'] : [])])); }

  // ---- actors ----
  const actors = new Map(), byHandle = new Map();
  let nextId = 1, kills = 0, headshots = 0, waveReward = 0;
  function spawnVisual(a) {
    const kind = a.kind, apply = h => { if (a.removed) { h.remove(); return; } a.handle = h;a.appearance=h.appearance;a.cosmetic=h.cosmetic; byHandle.set(h.id, a); };
    if (world.infantry?.spawn) { world.infantry.spawn({ kind, classname: a.def.classname, weapon: a.def.weapon, origin: a.pos, yaw: a.yaw }).then(apply, e => console.error('Infantry actor failed to spawn.', e)); return; }
    if (kind === 'dog' && world.actors?.spawn && dogMotion) { world.actors.spawn({ model: 'zombie_wolf', attachments: [], origin: a.pos, yaw: a.yaw }).then(apply, e => console.error(e)); return; }
    if (world.THREE && world.scene) { a.standIn = standInFigure(world.THREE, a); world.scene.add(a.standIn); } // labelled stand-in until world.infantry exists
  }
  function spawnEnemy(def, origin, yaw = 0) {
    const id = nextId++;
    let a;
    if (def.kind === 'dog') {
      a = { id, def, kind: 'dog', pos: origin.slice(), yaw, health: def.health, maxHealth: def.health, state: 'chase', path: null, pathIndex: 0, node: graph.nearest(origin, { maxDist: 600, maxDz: 120 }), repath: 0, biteAt: 0,
        anim: dogMotion ? createAnimPlayer(dogMotion) : null };
      a.anim?.play('zombie_dog_run', { loop: true, blend: 0 });
      a.speed = (dogMotion ? dogMotion.speed('zombie_dog_run') : 300) * DOG.speedScale * (def.speed ?? 1);
    } else if (def.kind === 'chopper') a = createChopper({ id, def, origin, yaw });
    else a = createInfantry(env, def, { origin, yaw, id });
    if (a.weapon) a.weapon = { ...a.weapon, damage: a.weapon.damage * (def.damageScale ?? 1) };
    if (def.friendly) a.grenadeAt = Infinity; // squad support never grenades its own survivors
    a.spawnedAt = time;
    actors.set(id, a); spawnVisual(a);
    return a;
  }
  function remove(a) { a.removed = true; actors.delete(a.id); if (a.handle) { byHandle.delete(a.handle.id); try { a.handle.remove(); } catch {} } if (a.standIn) world.scene.remove(a.standIn); }
  const alive = () => [...actors.values()].filter(a => a.state !== 'dead' && !a.def.friendly).length;

  // A fresh path starts at the last node reached; skip it when it is behind.
  const startIndex = (a, path) => path && path.length > 1 && d2(a.pos, nodes[path[1]].origin) < d2(nodes[path[0]].origin, nodes[path[1]].origin) ? 1 : 0;
  // Dogs: path to the player, bite in range.
  function stepDog(a, dt) {
    const t = env.target(a); if (!t) return;
    const fired = a.anim?.advance(dt) ?? [];
    const dist = d2(a.pos, t.position);
    a.biting = dist < DOG.biteRange && Math.abs(t.position[2] - a.pos[2]) < 64;
    if (a.biting) {
      if (a.anim && a.anim.clip !== 'zombie_dog_run_attack') a.anim.play('zombie_dog_run_attack', { blend: .1, restart: true });
      if ((fired.includes('dog_melee') || !a.anim) && time >= a.biteAt) { a.biteAt = time + DOG.biteCooldown; env.damageTarget(DOG.bite, { attacker: 'dog:' + a.id, mod: 'MOD_MELEE', point: a.pos }, t); }
      if (a.anim?.done) a.anim.play('zombie_dog_run', { loop: true });
      a.yaw = yawTo(a.pos, t.position); return;
    }
    if (a.anim && a.anim.clip !== 'zombie_dog_run') a.anim.play('zombie_dog_run', { loop: true, blend: .1 });
    a.repath -= dt;
    if (!a.path || a.repath <= 0) { a.repath = .5; const goal = graph.nearest(t.position, { maxDist: 600, maxDz: 160 }); a.path = graph.findPath(a.node, goal, { allow }); a.pathIndex = startIndex(a, a.path); }
    const stepSize = actorStepSize(world);
    const step = target => {
      const dx = target[0] - a.pos[0], dy = target[1] - a.pos[1], d = Math.hypot(dx, dy);
      if (d < 1e-3) return;
      const gap = Math.abs(target[2] - a.pos[2]);
      const travel = Math.min(d, a.speed * dt);
      if (gap > 6 && traceBudget > 0 && stairTraceTurn(a.id, Math.floor(time * 60))) {
        const moved = stepOnStairs(trace, a.pos, target, { stepSize, distance: travel });
        if (moved?.traced) {
          if (!moved.blocked) { a.pos = moved.position; a.yaw = yawTo(a.pos, target); }
          return;
        }
      }
      if (gap > stepSize) return;
      const s = travel / d;
      a.pos[0] += dx * s; a.pos[1] += dy * s; a.pos[2] += (target[2] - a.pos[2]) * s;
      a.yaw = yawTo(a.pos, target);
    };
    if (a.path && a.pathIndex < a.path.length) {
      const n = a.path[a.pathIndex], o = nodes[n].origin;
      const prev = a.path[a.pathIndex - 1] ?? a.node, link = prev >= 0 ? graph.linkTo(prev, n) : null;
      if (link && !link.negotiation && link.steps === undefined && traceBudget > 0 && stairCandidate(nodes[prev]?.origin, o, stepSize)) advanceStairBake(trace, link, nodes[prev].origin, o, stepSize);
      const route = routePoint(a, link, o, n);
      if (d2(a.pos, route.point) < 16) {
        if (!(route.via && !arriveRoute(a, route.steps))) { a.node = n; a.pathIndex++; a.routeVia = 0; a.routeLink = null; }
      } else step(route.point);
    } else step(t.position);
  }

  // ---- damage ----
  function onDeath(a, info) {
    if (!a.def.friendly) { kills++; if (info.hitLocation === 'head' || info.hitLocation === 'helmet') headshots++; }
    // Martyrdom (C4 on death) and martyrdom dogs explode; chemical guys leave VX gas.
    if (a.def.ref === 'martyrdom' || a.def.ref === 'dog_splode') { grenades.push({ owner: a.id, from: a.pos, to: a.pos.slice(), thrown: time, explodeAt: time + MARTYRDOM.fuse, kind: 'martyrdom', ...MARTYRDOM }); emit('ai_martyrdom', { origin: a.pos }); }
    if (a.def.ref === 'chemical') { clouds.push({ origin: a.pos.slice(), until: time + CHEMICAL.duration }); emit('ai_gas', { origin: a.pos, radius: CHEMICAL.radius, duration: CHEMICAL.duration }); }
    a.diedAt = time;
    if(!a.def.friendly&&a.cosmetic)emit('ai_weapon_drop',{origin:a.pos.slice(),cosmetic:a.cosmetic});
  }
  function damageActor(actorId, info = {}) {
    const a = info.internalActor ? actors.get(actorId) : byHandle.get(actorId) ?? actors.get(actorId);
    if (!a || a.state === 'dead' || ended) return { killed: false, points: 0 };
    a.health -= info.amount ?? 0;
    if (a.anim && a.kind !== 'dog') a.anim.pain = true;
    if (a.health > 0) return { accepted: true, killed: false, points: 0 };
    if (a.kind === 'chopper') { a.state = 'dead'; a.diedAt = time; emit('ai_chopper_down', { id: a.id, origin: a.pos.slice() }); }
    else if (a.kind === 'dog') { a.state = 'dead'; a.anim?.play(['zombie_dog_death_front', 'zombie_dog_death_hit_left', 'zombie_dog_death_hit_right', 'zombie_dog_death_hit_back'][Math.floor(random() * 4)], { blend: .1, restart: true }); }
    else killInfantry(env, a, info);
    onDeath(a, info);
    const points = a.def.friendly || info.friendlyAttack ? 0 : a.def.reward ?? 0; waveReward += points;
    // Cash goes to the shooter: a remote player's kill (co-op host) through world.awardPoints.
    if (info.playerId && info.playerId !== 'local') { emit('survival_points', { player: info.playerId, points }); try { world.awardPoints?.(info.playerId, points, 'survival_kill'); } catch (error) { console.error(error); } }
    else try { world.economy?.add(points, 'survival_kill'); } catch (error) { console.error(error); }
    return { accepted: true, killed: true, points };
  }

  // ---- waves ----
  // options.firstWave: start later in the table (tests, DiRECTOR presets).
  let wave = Math.max(0, (options.firstWave ?? 1) - 1), phase = 'pregame', phaseTimer = options.startDelay ?? 5, squads = [], squadTimer = 0, composition = null;
  // Spawns the player's area can reach under the current doors (recomputed with the flags).
  let reach = null, reachFrom = -1;
  function reachableSpawns(p) {
    const from = graph.nearest(p, { maxDist: 600, maxDz: 160 });
    if (from >= 0 && (from !== reachFrom || !reach)) { reachFrom = from; reach = graph.reachable(from, { allow: (a, l) => allow(a, l) && !l.negotiation }); }
    if (!reach) return data.pack.spawns;
    const ok = data.pack.spawns.filter(s => { const n = graph.nearest(s.origin, { maxDist: 400, maxDz: 120 }); return n >= 0 && reach[n]; });
    return ok.length ? ok : data.pack.spawns;
  }
  function pickSpawn() {
    const p = player()?.position ?? [0, 0, 0], spawns = [...reachableSpawns(p)].sort(() => random() - .5);
    const far = spawns.filter(s => d3(s.origin, p) >= SPAWN.minDist);
    for (const s of far.slice(0, 6)) { if (!SPAWN.avoidSight) return s; const t = trace({ start: [s.origin[0], s.origin[1], s.origin[2] + 60], end: [p[0], p[1], p[2] + 60], mask: 1 }); if (!t || t.fraction < .99) return s; }
    return far[0] ?? spawns.sort((a, b) => d3(b.origin, p) - d3(a.origin, p))[0];
  }
  // Mystery box (owner's design: the box carries over into SURViVAL and DiRECTOR).
  // Gameplay owns the box itself; this picks a reachable floor spot 300-900 from
  // the player on wave 1 and asks world.box.place for it.
  let boxPlaced = false;
  function placeMysteryBox() {
    if (boxPlaced || options.mysteryBox === false) return; boxPlaced = true;
    const p = player()?.position; if (!p) return;
    const from = graph.nearest(p, { maxDist: 600, maxDz: 160 }); if (from < 0) return;
    const ok = graph.reachable(from), picks = [];
    for (let i = 0; i < graph.count; i++) { if (!ok[i]) continue; const o = graph.nodes[i].origin, d = d3(o, p); if (d >= 300 && d <= 900) picks.push(o); }
    if (!picks.length) return;
    const o = picks[Math.floor(random() * picks.length)].slice(), g = groundZ(o, 24, 120); if (g !== null) o[2] = g;
    const yaw = Math.atan2(p[1] - o[1], p[0] - o[0]) * 180 / Math.PI;
    emit('survival_mysterybox', { origin: o, yaw });
    try { world.box?.place?.(o, yaw); } catch (error) { console.error(error); }
  }
  // Choppers enter from the spawn farthest from the player, high above it.
  function spawnChopper(def) {
    const p = player()?.position ?? [0, 0, 0], far = [...data.pack.spawns].sort((a, b) => d2(b.origin, p) - d2(a.origin, p))[0];
    const o = far ? [far.origin[0], far.origin[1], p[2] + CHOPPER.altitude + 300] : [p[0] + 3000, p[1], p[2] + CHOPPER.altitude + 300];
    emit('notice', { text: 'Enemy chopper inbound' }); emit('ai_chopper', { wave });
    return spawnEnemy(def, o, yawTo(o, p));
  }
  const claymores = [];
  function stepClaymoreGuy(a) {
    const p = env.target(a); if (!p || time < (a.claymoreAt ?? 0)) return;
    const d = d2(a.pos, p.position); if (d < CLAYMORE.plantMin || d > CLAYMORE.plantMax) return;
    if (claymores.filter(c => c.owner === a.id).length >= CLAYMORE.perGuy) return;
    a.claymoreAt = time + CLAYMORE.interval;
    // At the feet, facing the player's side.
    const c = { id: nextId++, owner: a.id, pos: [a.pos[0], a.pos[1], a.pos[2]], yaw: yawTo(a.pos, p.position) };
    const g = groundZ(c.pos, 16, 64); if (g !== null) c.pos[2] = g;
    claymores.push(c); emit('ai_claymore_planted', { id: c.id, owner: a.id, origin: c.pos, yaw: c.yaw });
    if (world.THREE && world.scene) { c.view = claymoreMarker(world.THREE); c.view.position.set(...c.pos); c.view.rotation.z = c.yaw * Math.PI / 180; world.scene.add(c.view); }
  }
  function stepClaymores() {
    const list = targets();
    for (let i = claymores.length - 1; i >= 0; i--) {
      const c = claymores[i]; if (c.tripped) continue;
      const p = list.find(t => d2(c.pos, t.position) <= CLAYMORE.trip); if (!p) continue;
      const d = d2(c.pos, p.position); if (d > CLAYMORE.trip || Math.abs(p.position[2] - c.pos[2]) > 64) continue;
      const off = Math.abs(((yawTo(c.pos, p.position) - c.yaw) % 360 + 540) % 360 - 180); if (off > CLAYMORE.arc) continue;
      c.tripped = true; claymores.splice(i, 1); if (c.view) world.scene.remove(c.view);
      grenades.push({ owner: c.owner, from: c.pos, to: c.pos.slice(), thrown: time, explodeAt: time + CLAYMORE.fuse, kind: 'claymore', radius: CLAYMORE.radius, inner: CLAYMORE.inner, outer: CLAYMORE.outer });
      emit('ai_claymore_tripped', { id: c.id, origin: c.pos });
    }
  }
  function startWave(n) {
    if (n === 1) placeMysteryBox();
    wave = n; composition = waveComposition(tables, n); squads = waveSquads(composition); squadTimer = BORROWED.firstSpawnDelay; phase = 'wave';
    kills = 0; headshots = 0; waveReward = 0;
    const summary = { squads: squads.length, enemies: composition.enemies.length, bosses: composition.enemies.filter(e => e.role === 'boss').map(e => e.ref) };
    try { world.waves?.show?.(n, summary); } catch (error) { console.error(error); }
    emit('wave_start', { wave: n, ...summary }); emit('round_start', { round: n });
  }
  function stepWaves(dt) {
    if (ended || options.waves === false) return; // DiRECTOR: no waves, spawns come from the director
    if (phase === 'pregame' || phase === 'intermission') { phaseTimer -= dt; if (phaseTimer <= 0) startWave(wave + 1); return; }
    squadTimer -= dt;
    const infantryAlive = [...actors.values()].filter(a => a.state !== 'dead' && a.kind !== 'dog' && a.kind !== 'chopper').length;
    if (squads.length && squadTimer <= 0 && infantryAlive < BORROWED.maxAliveInfantry) {
      const group = squads.shift(), at = pickSpawn();
      for (const [i, def] of group.entries()) {
        if (def.kind === 'chopper') { spawnChopper(def); continue; }
        const ang = i * Math.PI / 2, rad = i ? 40 : 0, o = [at.origin[0] + Math.cos(ang) * rad, at.origin[1] + Math.sin(ang) * rad, at.origin[2]]; const g = groundZ(o, 24, 120); if (g !== null) o[2] = g;
        spawnEnemy(def, o, at.angles?.[1] ?? 0);
      }
      squadTimer = BORROWED.squadInterval;
    }
    if (!squads.length && alive() === 0) {
      phase = 'intermission'; phaseTimer = options.intermission ?? BORROWED.intermission;
      if (composition.armory) { try { world.shop?.unlock?.(composition.armory); } catch (error) { console.error(error); } emit('armory_unlock', { category: composition.armory }); }
      try { world.waves?.complete?.(wave, { kills, headshots, reward: waveReward }); world.waves?.countdown?.(phaseTimer); } catch (error) { console.error(error); }
      emit('wave_end', { wave, kills, headshots, reward: waveReward }); emit('round_end', { round: wave }); emit('intermission', { seconds: phaseTimer });
    }
  }
  // Co-op: a down ends the game only when no other player is standing (they can revive).
  function handleDowned() { if (ended) return; const p = player(); if (p && !p.downed) return; if (targets().length) { emit('player_down_coop', { player: 'local' }); return; } ended = true; phase = 'over'; emit('game_over', { wave, round: wave }); }
  world.on?.('zone_flag', refreshFlags); world.on?.('door_open', refreshFlags); world.on?.('power_on', refreshFlags);

  function step(dt) {
    if (!Number.isFinite(dt) || dt <= 0 || dt > .25) dt = 1 / 60;
    time += dt; traceBudget = 32;
    if (Math.floor(time) !== Math.floor(time - dt)) refreshFlags();
    // Co-op: everyone down at once is game over.
    if (options.manageGameOver !== false && !ended && (world.players?.() ?? []).some(p => p.role !== 'director') && !targets().length) { ended = true; phase = 'over'; emit('game_over', { wave, round: wave }); }
    stepWaves(dt);
    for (const a of [...actors.values()]) {
      if (a.kind === 'chopper') { stepChopper(env, a, dt); if (a.state === 'dead' && time - a.diedAt > CHOPPER.crash) remove(a); continue; }
      if (a.state === 'dead') { a.anim?.advance?.(dt); if (time - a.diedAt > 4) remove(a); continue; }
      if (a.disabled) { a.visualVel = [0, 0, 0]; continue; }
      if (a.kind === 'dog') stepDog(a, dt); else { stepInfantry(env, a, dt); if (a.def.ref === 'claymore') stepClaymoreGuy(a); }
    }
    stepClaymores();
    stepGrenades(env, grenades);
    for (let i = clouds.length - 1; i >= 0; i--) {
      const c = clouds[i]; if (time >= c.until) { clouds.splice(i, 1); continue; }
      if (Math.floor(time * 2) !== Math.floor((time - dt) * 2)) for (const t of targets()) if (d3(t.position, c.origin) < CHEMICAL.radius) env.damageTarget(CHEMICAL.dps / 2, { attacker: 'gas', mod: 'MOD_GAS', point: c.origin }, t);
    }
  }
  function render(dt = 1 / 60) {
    if (!Number.isFinite(dt) || dt <= 0 || dt > .25) dt = 1 / 60;
    for (let i = tracers.length - 1; i >= 0; i--) if (performance.now() - tracers[i].born > 90) { world.scene.remove(tracers[i].line); tracers[i].line.geometry.dispose(); tracers.splice(i, 1); }
    for (const a of actors.values()) {
      if (a.handle) {
        a.handle.setTransform?.(a.pos, a.yaw);
        // Retail zombie_wolf pose on a raw actor (Kino); otherwise the game's infantry handle animates from a velocity.
        if (a.kind === 'dog' && a.anim && a.handle.setPose) { const pose = a.anim.evaluate(); if (pose) a.handle.setPose(pose); }
        else if (a.kind !== 'chopper') a.handle.setAnim?.(infantryAnimState(a, dt));
      } else if (a.standIn) { a.standIn.position.set(a.pos[0], a.pos[1], a.pos[2]); a.standIn.rotation.z = a.yaw * Math.PI / 180; a.standIn.scale.z = a.state === 'dead' ? .2 : (a.anim?.stance === 'crouch' ? .7 : 1); }
    }
  }
  // Stand-in hit test for figures without a game-side actor (cylinder + head).
  function hitTest({ start, end }) {
    let best = null;
    for (const a of actors.values()) {
      // The chopper's static model has no hit boxes: its sphere always answers.
      if (a.kind === 'chopper') { if (a.state === 'dead') continue; const f = chopperHit(a, start, end); if (f !== null && (!best || f < best.fraction)) best = { actorId: a.handle?.id ?? a.id, fraction: f, point: start.map((v, i) => v + (end[i] - v) * f), hitLocation: 'torso_upper' }; continue; }
      if (a.state === 'dead' || a.handle) continue;
      const h = a.kind === 'dog' ? 30 : 70, r = a.kind === 'dog' ? 14 : 16, dx = end[0] - start[0], dy = end[1] - start[1], mx = start[0] - a.pos[0], my = start[1] - a.pos[1];
      const A = dx * dx + dy * dy, B = 2 * (mx * dx + my * dy), C = mx * mx + my * my - r * r, disc = B * B - 4 * A * C; if (!A || disc < 0) continue;
      const f = (-B - Math.sqrt(disc)) / (2 * A); if (f < 0 || f > 1 || (best && f >= best.fraction)) continue;
      const z = start[2] + (end[2] - start[2]) * f - a.pos[2]; if (z < 0 || z > h) continue;
      best = { actorId: a.id, fraction: f, point: [start[0] + dx * f, start[1] + dy * f, start[2] + (end[2] - start[2]) * f], hitLocation: a.kind === 'dog' ? 'torso_upper' : z > h - 12 ? 'head' : z > h - 30 ? 'torso_upper' : z > 30 ? 'torso_lower' : 'legs' };
    }
    return best;
  }
  // DiRECTOR: any enemy type from the tables (or 'soldier'/'dog'/'juggernaut') at a point.
  function spawnActor({ type = 'regular', origin, yaw = 0, scale = 1, friendly = false } = {}) {
    const ref = type === 'soldier' ? 'regular' : type === 'dog' ? 'dog_reg' : type === 'juggernaut' ? 'jug_regular' : type;
    const def = tables.enemyTypes[ref]; if (!def) throw new Error(`Unknown survival actor type ${type}.`);
    // A placed chopper starts high above its point and climbs into the orbit.
    const at = def.kind === 'chopper' ? [origin[0], origin[1], origin[2] + CHOPPER.altitude] : origin;
    const safeScale = Number.isFinite(scale) ? Math.min(4, Math.max(1, scale)) : 1;
    return spawnEnemy({ ...def, role: 'director', friendly: !!friendly, health: Math.round(def.health * safeScale), damageScale: 1 + (safeScale - 1) * .35 }, at, yaw).id;
  }
  refreshFlags();
  const instance = {
    step, render, damageActor, hitTest, spawnActor, debugGraph: graph,
    despawn(id) { const a = actors.get(id); if (!a) return false; remove(a); return true; },
    setActorActive(id, active) { const a = actors.get(id); if (a) a.disabled = !active; },
    debugDamage() { return damageLog.slice(); },
    // Host-authoritative co-op: clients render from these (~10 Hz relay).
    snapshot() { return { t: Math.round(time * 1000) / 1000, wave, phase: ended ? 'over' : phase, actors: [...actors.values()].map(a => ({ id: a.id, kind: a.kind, ref: a.def.ref, friendly: !!a.def.friendly, handle: a.handle?.id ?? null, pos: a.pos.map(v => Math.round(v * 10) / 10), yaw: Math.round(a.yaw), anim: a.kind === 'chopper' ? null : { vel: a.visualVel ?? [0, 0, 0], stance: a.anim?.stance ?? 'stand', fire: !!a.anim?.fire, melee: !!(a.anim?.melee || a.biting), reload: !!a.anim?.reload },...(a.appearance?{appearance:a.appearance}:{}),...(a.cosmetic?{cosmetic:a.cosmetic}:{}), dead: a.state === 'dead' })), grenades: grenades.map(g => ({ kind: g.kind, to: g.to, in: Math.max(0, g.explodeAt - time) })) }; },
    debugActor(id) { const a = actors.get(id); return a && { node: a.node ?? null, path: a.path?.length ?? null, pathIndex: a.pathIndex ?? null, seen: !!a.seen, move: a.anim?.move ?? null, goal: a.goal ?? a.fixedGoal ?? null, cover: a.cover ?? null }; },
    onPlayerDowned() { handleDowned(); },
    skipIntermission() { if (phase === 'intermission') phaseTimer = 0; },
    // Loopback test helper: clear the field and start wave n next tick.
    debugStartWave(n) { for (const a of [...actors.values()]) remove(a); squads = []; wave = Math.max(0, n - 1); phase = 'intermission'; phaseTimer = 0; },
    // Live grenades (frags, martyrdom C4, tripped claymores): where they land and when they go off (HUD grenade indicator).
    get grenades() { return grenades.map(g => ({ kind: g.kind, to: g.to.slice(), explodeAt: g.explodeAt, in: Math.max(0, g.explodeAt - time) })); },
    get state() { return { mode: 'survival', wave, phase: ended ? 'over' : phase, squadsLeft: squads.length, alive: alive(), kills, headshots, reward: waveReward, enemies: composition?.enemies.length ?? 0,
      actors: [...actors.values()].map(a => ({ id: a.id, handle: a.handle?.id ?? null, kind: a.kind, ref: a.def.ref, friendly: !!a.def.friendly, state: a.state, pos: a.pos.map(Math.round), health: Math.round(a.health) })) }; },
    dispose() { for (const a of [...actors.values()]) remove(a); for (const c of claymores) if (c.view) world.scene?.remove(c.view); claymores.length = 0; },
  };
  if (typeof window !== 'undefined' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(window.location?.hostname ?? '')) window.__codCitySurvival = instance;
  return instance;
}

// Claymore marker (stand-in until the claymore model is available on the MP stand-in).
function claymoreMarker(THREE) {
  const g = new THREE.Group(), m = new THREE.Mesh(new THREE.BoxGeometry(4, 10, 7), new THREE.MeshLambertMaterial({ color: 0x4b5536 }));
  m.position.z = 4; g.add(m); g.userData.label = 'claymore (stand-in marker)'; return g;
}

// Stand-in gunfire tracer (until the game draws ai_fire itself).
function tracer(THREE, scene, { start, end, hit }) {
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...start), new THREE.Vector3(...end)]), new THREE.LineBasicMaterial({ color: hit ? 0xffcc66 : 0xfff2c0, transparent: true, opacity: .8 }));
  scene.add(line); return { line, born: performance.now() };
}

// Plainly labelled stand-in figure (testing only, until world.infantry exists).
function standInFigure(THREE, a) {
  const g = new THREE.Group(), color = a.kind === 'dog' ? 0x8a6a4a : a.kind === 'juggernaut' ? 0x444444 : 0x5d6b4a;
  const body = new THREE.Mesh(new THREE.CylinderGeometry(a.kind === 'dog' ? 10 : 14, a.kind === 'dog' ? 10 : 14, a.kind === 'dog' ? 24 : 56, 10), new THREE.MeshLambertMaterial({ color }));
  body.rotation.x = Math.PI / 2; body.position.z = a.kind === 'dog' ? 14 : 30; g.add(body);
  if (a.kind !== 'dog') { const head = new THREE.Mesh(new THREE.SphereGeometry(7, 10, 8), new THREE.MeshLambertMaterial({ color: 0xc8a888 })); head.position.z = 64; g.add(head); }
  g.userData.label = 'survival stand-in (no infantry model yet)';
  return g;
}
