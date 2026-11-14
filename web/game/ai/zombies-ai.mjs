// Kino der Toten zombies for the ai-hooks.mjs contract, following the Wii
// retail scripts (common_level_temp_zombie.ff / zombie_theater*.ff):
//  _zombiemode.gsc        round_think, round_spawning, round_wait, zombie_speed_up,
//                         round_spawn_failsafe, wait_and_revive, ai_calculate_health
//  _zombiemode_spawner.gsc zombie_think (3 closest exterior_goals), zombie_goto_entrance,
//                         tear_into_building (attack spots, get_tear_anim, reach-in
//                         attacks, taunts), find_flesh, do_zombie_rise, set_run_speed, run_check
//  _zombiemode_zone_manager.gsc + zombie_theater.gsc  zones, adjacency, spawner lists
//  _zombiemode_score.gsc  kill/damage points
//  animscripts/traverse/zombie_*.gsc  negotiation traversals
// Animation: the retail clips sampled by the Wii evaluator (zombie-motion.mjs),
// movement speed from each clip's root motion, melee on the clip's "fire"
// notify, boards torn on the "board" notify. Bodies and hit boxes come from
// the game's actor service (world.actors).
import { createPathGraph } from './path-graph.mjs';
import { applyBlockers, windowAllow, chaseAllow } from './kino-navigation.mjs';
import { createZoneManager, entranceCandidates, attackSpots } from './zone-manager.mjs';
import { createAnimPlayer, loadZombieMotion } from './zombie-motion.mjs';
import { createPowerups } from './zombie-powerups.mjs';
import { createRoundState, rollRunCycle, speedUpCycle, killPoints, damagePoints, roundUpScore, MAX_ENEMY_COUNT, ZOMBIE_MELEE_DAMAGE, MELEE_ATTACK_DIST, IGNORE_ATTACKER_TIME, SOLO_REVIVE_TIME, RUN_CHECK_DIST } from './zombie-rules.mjs';
import { actorStepSize, stairTraceTurn, stepOnStairs, stairCandidate, advanceStairBake, routePoint, arriveRoute, noteActorStuck } from './stair-step.mjs';
import { setZombieEyeRoundState } from '../zombie-eye-tracers.mjs';

export const BODY_MODEL = 'c_ger_honorguard_body1_zt';
export const HEAD_MODELS = Object.freeze(['c_ger_zombie_head1', 'c_ger_zombie_head2', 'c_ger_zombie_head3', 'c_ger_zombie_head4']); // c_ger_honorguard_zomb_headalias_zt
const ANIMS = {
  walk: ['ai_zombie_walk_v1', 'ai_zombie_walk_v2', 'ai_zombie_walk_v3', 'ai_zombie_walk_v4', 'ai_zombie_walk_v6', 'ai_zombie_walk_v7', 'ai_zombie_walk_v8'], // walk1-7 (randomintrange(1,8))
  run: ['ai_zombie_walk_fast_v1', 'ai_zombie_walk_fast_v2', 'ai_zombie_walk_fast_v3', 'ai_zombie_run_v2', 'ai_zombie_run_v4'], // run1-5 (randomintrange(1,6))
  sprint: ['ai_zombie_sprint_v1', 'ai_zombie_sprint_v2', 'ai_zombie_sprint_v1'], // sprint1-3
  walkMelee: ['ai_zombie_walk_attack_v1', 'ai_zombie_walk_attack_v2', 'ai_zombie_walk_attack_v3', 'ai_zombie_walk_attack_v4'],
  runMelee: ['ai_zombie_run_attack_v1', 'ai_zombie_run_attack_v2', 'ai_zombie_run_attack_v3'],
  melee: ['ai_zombie_attack_v2', 'ai_zombie_attack_v4', 'ai_zombie_attack_v6', 'ai_zombie_attack_v1', 'ai_zombie_attack_forward_v1', 'ai_zombie_attack_forward_v2'],
  death: ['ch_dazed_a_death', 'ch_dazed_b_death', 'ch_dazed_c_death', 'ch_dazed_d_death'], // level._zombie_deaths
  taunt: ['ai_zombie_taunts_4', 'ai_zombie_taunts_7', 'ai_zombie_taunts_9', 'ai_zombie_taunts_5b', 'ai_zombie_taunts_5c', 'ai_zombie_taunts_5d', 'ai_zombie_taunts_5e', 'ai_zombie_taunts_5f'],
  mantle: { walk: ['ai_zombie_traverse_v1', 'ai_zombie_traverse_v2'], run: ['ai_zombie_traverse_v3', 'ai_zombie_traverse_v5'], sprint: ['ai_zombie_traverse_v6', 'ai_zombie_traverse_v7'] }, // zombie_mantle_over_40 wall_hop_zombie
  rise: { walk: 'ai_zombie_traverse_ground_v1_walk', run: 'ai_zombie_traverse_ground_v1_run', sprint: 'ai_zombie_traverse_ground_climbout_fast' }, // _zombie_rise_anims[1]
  idle: 'ai_zombie_idle_v1',
};
const POWERUP_NOTICE = { nuke: 'Kaboom!', insta_kill: 'Insta-Kill!', double_points: 'Double Points!', full_ammo: 'Max Ammo!', carpenter: 'Carpenter!', fire_sale: 'Fire Sale!' };
const TEAR_SIDE = ['m', 'r', 'l']; // get_tear_anim: attacking_spot_index 0/1/2
const TAUNT_FREQ = 5, REACHIN_FREQ = 50; // zombie_taunt_freq / zombie_reachin_freq dvar defaults
const RADIUS = 15, SEPARATION = 30, ARRIVE = 14, CORPSE_SECONDS = 4, MAX_CORPSES = 8;
const TRACE_BUDGET = 24; // native traces per 60 Hz tick
const pick = (list, random) => list[Math.floor(random() * list.length) % list.length];
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const yawTo = (from, to) => Math.atan2(to[1] - from[1], to[0] - from[0]) * 180 / Math.PI;
const angleDiff = (a, b) => { let d = (b - a) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; };

export async function loadAIData(fetcher = fetch) {
  const json = async p => { const r = await fetcher(p, { cache: 'no-store' }); if (!r.ok) throw new Error(`${p} is missing; run the tools/ai-*.mjs builders.`); return r.json(); };
  const [sources, blockers, motion, dogMotion, quadMotion] = await Promise.all([json('/build/ai-kino-sources.json'), json('/build/ai-kino-blockers.json'), loadZombieMotion(fetcher),
    loadZombieMotion(fetcher, 'ai-dog-motion').catch(error => { console.warn('Dog rounds disabled:', error.message); return null; }),
    loadZombieMotion(fetcher, 'ai-quad-motion').catch(error => { console.warn('Quads disabled:', error.message); return null; })]);
  return { sources, blockers, motion, dogMotion, quadMotion };
}

// Gibs (animscripts/zombie_death.gsc do_gib with character\c_ger_honorguard_zt
// torsoDmg1-5 / legDmg1-4) and crawlers (_zombiemode_spawner zombie_gib_on_damage).
const GIB = {
  right_arm: ['char_ger_honorguard_body1_g_rarmoff_1', 'char_ger_honorguard_body1_g_lowclean'],
  left_arm: ['char_ger_honorguard_body1_g_larmoff_1', 'char_ger_honorguard_body1_g_lowclean'],
  right_leg: ['char_ger_honorguard_body1_g_upclean', 'char_ger_honorguard_body1_g_rlegoff_1'],
  left_leg: ['char_ger_honorguard_body1_g_upclean', 'char_ger_honorguard_body1_g_llegoff_1'],
  no_legs: ['char_ger_honorguard_body1_g_upclean', 'char_ger_honorguard_body1_g_legsoff_1'],
  guts: ['char_ger_honorguard_body1_g_torso_1', 'char_ger_honorguard_body1_g_lowclean'],
  head: ['char_ger_honorguard_body1_g_behead', 'char_ger_honorguard_body1_g_lowclean'],
};
const CRAWL = {
  hands: ['ai_zombie_walk_on_hands_a', 'ai_zombie_walk_on_hands_b'], // crawl_hand_1/2 (no_legs)
  crawl: ['ai_zombie_crawl', 'ai_zombie_crawl_v1', 'ai_zombie_crawl_v2', 'ai_zombie_crawl_v3', 'ai_zombie_crawl_v4'], // crawl1-5
  melee: ['ai_zombie_attack_crawl', 'ai_zombie_attack_crawl_lunge'], // _zombie_melee_crawl
  death: ['ai_zombie_crawl_death_v1', 'ai_zombie_crawl_death_v2'],
  dieAfter: [10, 50], // kill_crawler_over_time(10 + RandomInt(40))
};
const GIB_TAGS = [['j_spinelower', 'torso'], ['j_spineupper', 'torso'], ['j_spine4', 'torso'], ['j_shoulder_le', 'left_arm'], ['j_elbow_le', 'left_arm'], ['j_wrist_le', 'left_arm'],
  ['j_shoulder_ri', 'right_arm'], ['j_elbow_ri', 'right_arm'], ['j_wrist_ri', 'right_arm'], ['j_hip_le', 'left_leg'], ['j_knee_le', 'left_leg'], ['j_ankle_le', 'left_leg'], ['j_hip_ri', 'right_leg'], ['j_knee_ri', 'right_leg'], ['j_ankle_ri', 'right_leg']]; // init_gib_tags

// Quad zombies (maps/_zombiemode_ai_quad.gsc, zombie_theater_quad.gsc).
export const QUAD_MODEL = 'c_zom_quad_body', QUAD_HEAD = 'c_zom_quad_head';
const QUAD = {
  walk: ['ai_zombie_quad_crawl', 'ai_zombie_quad_crawl_2'], run: ['ai_zombie_quad_crawl_run', 'ai_zombie_quad_crawl_run_2', 'ai_zombie_quad_crawl_run_3'], sprint: ['ai_zombie_quad_crawl_sprint', 'ai_zombie_quad_crawl_sprint_2'],
  melee: ['ai_zombie_quad_attack', 'ai_zombie_quad_attack_2', 'ai_zombie_quad_attack_double', 'ai_zombie_quad_attack_double_2'], death: ['ai_zombie_quad_death', 'ai_zombie_quad_death_2'],
  healthScale: .75, meleeDamage: 34, // quad_prespawn
  leap: { min: 96, max: 144, height: 32, cooldown: 3 }, // check_wait / quad_finish_leap
  explosion: { radiusPlayer: 96, radiusZombie: 96, shellshock: 2.5, gasRadius: 125, gasTime: 7 }, // quad_prespawn death_* + quad_death_explo
  curtainSeconds: 280 / 30, // o_zombie_theatre_curtain (280 frames @ 30): curtains_done after power_on
};

// Hellhounds (maps/_zombiemode_ai_dogs.gsc, animscripts/zombie_dog_*.gsc).
export const DOG_MODEL = 'zombie_wolf';
const DOG = {
  run: 'zombie_dog_run', attack: 'zombie_dog_run_attack', death: ['zombie_dog_death_front', 'zombie_dog_death_hit_left', 'zombie_dog_death_hit_right', 'zombie_dog_death_hit_back'],
  meleeDamage: 40, // dog_init: self.meleeDamage = 40
  healthWalkMultiplier: 4, // scr_dog_health_walk_multiplier default "4.0" applied in dog_init
  health: count => count === 1 ? 400 : count === 2 ? 900 : count === 3 ? 1300 : 1600, // dog_health_increase
  waitBetween: count => count === 1 ? 3 : count === 2 ? 2.5 : count === 3 ? 2 : 1.5, // waiting_for_next_dog_spawn
  spawnFx: 1.5, // dog_spawn_fx: lightning, wait 1.5, then the dog appears
};

export async function createAI(world, options = {}) {
  const data = options.data ?? world.aiData ?? await loadAIData(options.fetcher ?? fetch);
  const random = world.random ?? Math.random, motion = data.motion, sources = data.sources;
  const paths = world.paths ?? data.paths;
  const graph = createPathGraph(paths, { ground: data.blockers.nodeGround }), nodes = graph.nodes;
  world.registerNavigation?.(graph);
  const nav = applyBlockers(graph, data.blockers, sources);
  // theater_ignore_spawner: quads wait for curtains_done; a special quad round
  // uses quads only; foyer/dining quads wait for lobby_occupied/dining_occupied.
  const quadMotion = data.quadMotion ?? null;
  let powerOnAt = world.power?.on ? 0 : null, specialQuadRound = false, lobbyOccupied = false, diningOccupied = false;
  const curtainsDone = () => powerOnAt !== null && time - powerOnAt >= QUAD.curtainSeconds;
  const ignoreSpawner = s => {
    const quad = s.noteworthy === 'quad_zombie_spawner';
    if (quad && (!quadMotion || !curtainsDone())) return true;
    if (specialQuadRound && !quad) return true;
    if (quad && s.targetname === 'foyer_zone_spawners' && !lobbyOccupied) return true;
    if (quad && s.targetname === 'zombie_spawner_dining' && !diningOccupied) return true;
    return false;
  };
  const zones = createZoneManager(sources, { ignoreSpawner: s => ignoreSpawner(s) });
  const playerCount = Number.isInteger(options.players) && options.players >= 1 && options.players <= 4 ? options.players : 1;
  const rules = createRoundState({ zombieVars: sources.zombieVars, players: playerCount, random });
  const vars = sources.zombieVars;
  const emit = (event, payload) => { try { world.emit?.(event, payload); } catch (error) { console.error(error); } };
  const isQuadOnly = from => /^zombie_wall_crawl/.test(nodes[from].animscript ?? '');
  const allowOut = windowAllow(graph, nav), allowChaseBase = chaseAllow(graph, nav);
  const allowChase = (from, link) => allowChaseBase(from, link) && !(link.negotiation && isQuadOnly(from));
  const allowWindow = (from, link) => allowOut(from, link) && !(link.negotiation && isQuadOnly(from));
  const allowQuad = (from, link) => allowChaseBase(from, link); // quads take the roof wall crawls
  // Dogs hop open windows (zombie_mantle_over_40 -> dog_wall_and_window_hop) once every board is gone.
  const mantleWindow = new Map(sources.windows.map(w => [w.mantle.begin * 65536 + w.mantle.end, w.index]));
  const windowOpen = (from, to) => { const i = mantleWindow.get(from * 65536 + to); return i !== undefined && (world.barriers?.windows?.[i]?.chunks ?? []).every(c => c.state === 'destroyed'); };
  const allowDog = (from, link) => (allowChaseBase(from, link) && !(link.negotiation && isQuadOnly(from))) || (link.negotiation && nav.isMantle(from, link.to) && windowOpen(from, link.to));
  const allowZ = (z, base) => (from, link) => {
    if (z.avoid && time < z.avoid.until && from === z.avoid.from && link.to === z.avoid.to) return false;
    return base(from, link);
  };
  const allowFor = z => allowZ(z, z.kind === 'quad' ? allowQuad : z.kind === 'dog' ? allowDog : allowChase);

  // ---- trace budget ----------------------------------------------------
  let traceBudget = TRACE_BUDGET, stairBakes = 0;
  const stepSize = actorStepSize(world);
  const trace = request => { if (!world.trace || traceBudget <= 0) return null; traceBudget--; try { return world.trace(request); } catch { return null; } };
  const groundZ = (p, up = 24, down = 72) => {
    const t = trace({ start: [p[0], p[1], p[2] + up], end: [p[0], p[1], p[2] - down], mask: 1 });
    if (!t || t.startSolid || t.allSolid || t.fraction >= 1 || t.normal && t.normal[2]<.65) return null;
    return p[2] + up - (up + down) * t.fraction;
  };

  // ---- windows (exterior_goal + blocker_attack_spots) ------------------
  const windows = sources.windows.map(w => {
    const mapWindow = world.map?.windows?.[w.index] ?? null;
    const spots = mapWindow ? attackSpots(mapWindow) : [w.origin, w.origin, w.origin];
    const begin = nodes[w.mantle.begin].origin;
    // groundpos(spot): window negotiation nodes sit on the sill, the spots on the floor outside.
    const grounded = spots.map(s => { const z = world.trace ? (() => { try { const t = world.trace({ start: [s[0], s[1], begin[2] + 24], end: [s[0], s[1], begin[2] - 136], mask: 1 }); return t && !t.startSolid && t.fraction < 1 ? begin[2] + 24 - 160 * t.fraction : null; } catch { return null; } })() : null; return [s[0], s[1], z ?? begin[2]]; });
    const trig = mapWindow?.trigger?.origin ?? nodes[w.mantle.end].origin;
    return { ...w, spots: grounded, taken: [false, false, false], trigger: trig, chunks: () => world.barriers?.windows?.[w.index]?.chunks ?? [] };
  });

  // ---- flags (doors, power) -> nav + zones -----------------------------
  function refreshFlags() {
    const flags = new Set([...(world.zoneFlags?.() ?? []), ...(world.power?.on ? ['power_on'] : [])]);
    const changed = nav.update(flags); zones.applyFlags(flags);
    if (changed) for (const z of actors.values()) z.repath = 0;
  }

  // ---- player ----------------------------------------------------------
  // Players (co-op): the local player unless it is the DiRECTOR, plus world.players() (never a director).
  // Each zombie keeps a favoriteenemy (find_flesh: get_closest_valid_player, re-picked every
  // zombie_path_timer = 1-3 s); downed players are not valid (is_player_valid: player_is_in_laststand).
  let targets = [], playerCache = null, playerNode = -1;
  const nodeCache = new Map();
  function nodeFor(t, time) {
    const c = nodeCache.get(t.id); if (c && time - c.at < .25) return c.node;
    const pos = t.position, eye = [pos[0], pos[1], pos[2] + 32], candidates = graph.nearest(pos, { maxDist: 512, maxDz: 120, limit: 4 });
    let node = candidates[0] ?? -1;
    for (const n of candidates) { const o = nodes[n].origin, tr = trace({ start: eye, end: [o[0], o[1], o[2] + 16], mask: 1 }); if (!tr || tr.fraction >= .99) { node = n; break; } }
    nodeCache.set(t.id, { at: time, node }); return node;
  }
  function updatePlayer(time) {
    const list = [], s = world.player?.state?.();
    if (s && s.targetable !== false && s.role !== 'director') list.push({ ...s, id: 'local' });
    for (const p of world.players?.() ?? []) if (p?.position && p.role !== 'director' && p.targetable !== false && p.id !== 'local') list.push({ position: p.position, eyeHeight: 60, downed: !!p.downed, remote: true, id: p.id });
    targets = list;
    for (const t of targets) t.node = nodeFor(t, time);
    // The shared reference (powerups, dog spawns, zones): the local player when valid, else the first valid one.
    playerCache = targets.find(t => t.id === 'local' && !t.downed) ?? targets.find(t => !t.downed) ?? targets[0] ?? null;
    playerNode = playerCache?.node ?? -1;
  }
  // player(z): that zombie's favoriteenemy; player(): the shared reference.
  function player(z) {
    if (!z || targets.length <= 1) return playerCache;
    let t = z.enemyId !== undefined ? targets.find(x => x.id === z.enemyId) : null;
    if (!t || t.downed || time >= (z.enemyAt ?? 0)) {
      const valid = targets.filter(x => !x.downed);
      t = valid.reduce((b, x) => !b || d3(x.position, z.pos) < d3(b.position, z.pos) ? x : b, null) ?? playerCache;
      z.enemyId = t?.id; z.enemyAt = time + 1 + random() * 2;
    }
    return t;
  }

  // ---- actors ----------------------------------------------------------
  const actors = new Map(), byHandle = new Map(), corpses = [];
  let nextId = 1, time = 0, ended = false, downedHold = 0, poi = null, pillFreezeUntil = 0, pillSlowUntil = 0;
  const dogMotion = data.dogMotion ?? null;
  function setCycle(z, cycle) {
    if (z.kind === 'zombie' && z.hasLegs === false) return; // crawlers keep their crawl
    if (z.kind === 'dog') { z.cycle = 'sprint'; z.runAnim = DOG.run; z.speed = z.lib.speed(z.runAnim); return; } // dog_init: zombie_move_speed = "sprint"
    if (z.kind === 'quad') { z.cycle = cycle; z.runAnim = pick(QUAD[cycle] ?? QUAD.run, random); z.speed = z.lib.speed(z.runAnim); return; }
    z.cycle = cycle; z.runAnim = cycle === 'walk' ? pick(ANIMS.walk, random) : cycle === 'run' ? pick(ANIMS.run, random) : pick(ANIMS.sprint, random);
    z.speed = z.lib.speed(z.runAnim);
  }
  function spawnVisual(z) {
    if (!world.actors?.spawn) return;
    if (z.kind === 'zombie') z.headModel = pick(HEAD_MODELS, random);
    const model = z.kind === 'dog' ? DOG_MODEL : z.kind === 'quad' ? QUAD_MODEL : BODY_MODEL, attachments = z.kind === 'dog' ? [] : z.kind === 'quad' ? [QUAD_HEAD] : [z.headModel];
    z.appearance=world.npcAppearance?.();world.actors.spawn({ model, attachments, origin: z.pos, yaw: z.yaw,appearance:z.appearance }).then(h => {
      if (z.removed) { h.remove(); return; }
      z.handle = h; byHandle.set(h.id, z); h.setVisible(!z.hidden);
      if (z.pendingGib) { const ref = z.pendingGib; z.pendingGib = null; applyGib(z, ref); }
    }, error => console.error('Actor failed to spawn.', error));
  }
  function createZombie({ origin, yaw = 0, cycle = null, health = rules.health || 150, state = 'chase', spawner = null, kind = 'zombie', hidden = false }) {
    const lib = kind === 'dog' ? dogMotion : kind === 'quad' ? quadMotion : motion;
    const z = { id: nextId++, kind, lib, pos: origin.slice(), yaw, health, maxHealth: health, state, spawner, anim: createAnimPlayer(lib), handle: null, hidden,
      path: null, pathIndex: 0, repath: 0, node: graph.nearest(origin, { maxDist: 600, maxDz: 120 }), window: null, spot: -1, wait: 0, lastHit: -Infinity,
      failsafeAt: time + 30, failsafeOrigin: origin.slice(), runCheckAt: 0, hasLegs: true, removed: false, killedBy: null, los: false, losAt: 0, tearChunk: null };
    setCycle(z, cycle ?? rules.runCycle());
    z.anim.play(z.runAnim, { loop: true, blend: 0 });
    actors.set(z.id, z); spawnVisual(z);
    return z;
  }
  function remove(z) { z.removed = true; actors.delete(z.id); if (z.handle) { byHandle.delete(z.handle.id); try { z.handle.remove(); } catch {} } releaseSpot(z); }
  const alive = () => { let n = 0; for (const z of actors.values()) if (z.state !== 'dead') n++; return n; };

  // ---- spawning (round_spawning / zombie_think / do_zombie_rise) ------
  let spawnList = { enemy: [], dogs: [], rise: [] }, oldSpawn = null;
  function spawnFromSpawner(spawner) {
    let origin = spawner.origin.slice();
    if (spawner.scriptString === 'riser') {
      const spots = sources.zones[spawner.zone]?.riseLocations ?? [];
      if (!spots.length) return null;
      const spot = pick(spots, random), z = createZombie({ origin: [spot.origin[0], spot.origin[1], spot.origin[2]], yaw: spot.angles[1], spawner, state: 'rise' });
      const clip = ANIMS.rise[z.cycle]; z.anim.play(clip, { blend: 0 }); z.riseBase = spot.origin.slice(); z.riseClip = clip;
      // do_zombie_rise: anchor 45 below the spot (version 1); root motion lifts it.
      z.pos[2] = spot.origin[2] - 45; z.riseStart = z.pos.slice();
      // hide_pop: hidden 0.5 s; zombie_rise_fx: burst + dust at the spot (game draws it).
      z.hidden = true; z.showAt = time + .5; emit('zombie_rise', { origin: spot.origin.slice(), inWater: spot.scriptString === 'in_water' });
      return z;
    }
    const g = groundZ(origin, 16, 160); if (g !== null) origin[2] = g;
    // Quads (zombie_chaser roof spawners): 0.75 x zombie health, straight to find_flesh.
    if (spawner.noteworthy === 'quad_zombie_spawner') return createZombie({ origin, yaw: spawner.angles[1], spawner, state: 'chase', kind: 'quad', health: Math.max(1, Math.trunc((rules.health || 150) * QUAD.healthScale)) });
    if (spawner.scriptString === 'zombie_chaser') return createZombie({ origin, yaw: spawner.angles[1], spawner, state: 'chase' }); // should_skip_teardown
    const z = createZombie({ origin, yaw: spawner.angles[1], spawner, state: 'to_window' });
    if (!assignEntrance(z, entranceCandidates(spawner, windows))) {
      // zombie_assure_node: fall back to the 20 closest exterior goals.
      const near = [...windows].sort((a, b) => d3(a.origin, origin) - d3(b.origin, origin)).slice(0, 20);
      if (!assignEntrance(z, near, true)) { remove(z); return null; }
    }
    return z;
  }
  function assignEntrance(z, candidates, ordered = false) {
    const list = ordered ? candidates : [...candidates].sort(() => random() - .5);
    for (const w of list) {
      const path = graph.findPath(z.node, w.mantle.begin, { allow: allowWindow });
      if (path) { z.window = w; z.path = path; z.pathIndex = 0; return true; }
    }
    return false;
  }

  // ---- movement --------------------------------------------------------
  function face(z, targetYaw, dt, rate = 360) { const d = angleDiff(z.yaw, targetYaw), m = rate * dt; z.yaw += Math.abs(d) <= m ? d : Math.sign(d) * m; }
  function moveToward(z, target, dt, speed, { stair = false } = {}) {
    const dx = target[0] - z.pos[0], dy = target[1] - z.pos[1], dist = Math.hypot(dx, dy);
    if (dist < 1e-3) return 0;
    const step = Math.min(dist, speed * dt), f = step / dist;
    const gap = Math.abs(target[2] - z.pos[2]);
    const stairish = stair || gap > 6 || z.onStair;
    let usedStair = false;
    if (stairish && traceBudget > 0 && stairTraceTurn(z.id, tick)) {
      const moved = stepOnStairs(trace, z.pos, target, { stepSize, distance: step });
      if (moved?.traced) {
        usedStair = true;
        if (moved.blocked) {
          z.stairBlocked = (z.stairBlocked ?? 0) + 1;
          z.onStair = false;
          face(z, yawTo(z.pos, target), dt);
          return dist;
        }
        z.stairBlocked = 0;
        z.onStair = Math.abs(moved.position[2] - z.pos[2]) > 1.5;
        z.pos = moved.position;
        face(z, yawTo(z.pos, target), dt);
        return dist - step;
      }
    }
    // A tall gap with no floor this tick is a riser or a well. Don't cut
    // through it. A confirmed stair can creep one step until the next probe.
    if (stairish && gap > stepSize && !usedStair) {
      if (z.onStair && !(z.stairBlocked > 0)) {
        z.pos[0] += dx * f; z.pos[1] += dy * f;
        z.pos[2] += Math.sign(target[2] - z.pos[2]) * Math.min(stepSize, gap) * f;
        face(z, yawTo(z.pos, target), dt);
        return dist - step;
      }
      z.stairBlocked = (z.stairBlocked ?? 0) + 1;
      face(z, yawTo(z.pos, target), dt);
      return dist;
    }
    z.pos[0] += dx * f; z.pos[1] += dy * f; z.pos[2] += (target[2] - z.pos[2]) * f;
    // Navigation nodes are routing hints, not floor heights. Support every
    // walking actor, not just the final direct chase segment, within budget.
    // Stairs use the step probe; a 64-unit snap would pull them through the treads.
    if (!usedStair && !stairish && !['leap','traverse','rise'].includes(z.state) && (z.id + tick) % 4 === 0) { const g = groundZ(z.pos, 24, 64); if (g !== null) z.pos[2] = g; }
    face(z, yawTo(z.pos, target), dt);
    return dist - step;
  }
  // Follows z.path; starts a traversal on negotiation links. Returns true at the end.
  function followPath(z, dt, allow) {
    if (!z.path) return true;
    while (z.pathIndex < z.path.length) {
      const idx = z.path[z.pathIndex], target = nodes[idx].origin;
      const prev = z.path[z.pathIndex - 1] ?? z.node;
      const link = prev >= 0 ? graph.linkTo(prev, idx) : null;
      if (link && !link.negotiation && link.steps === undefined && stairBakes < 2 && traceBudget > 0 && stairCandidate(nodes[prev].origin, target, stepSize)) {
        stairBakes++;
        advanceStairBake(trace, link, nodes[prev].origin, target, stepSize);
      }
      const route = routePoint(z, link, target, idx);
      const left = d2(z.pos, route.point);
      if (left <= ARRIVE || (!route.via && z.pathIndex === 0 && z.path.length > 1 && d2(z.pos, nodes[z.path[1]].origin) < d2(nodes[idx].origin, nodes[z.path[1]].origin))) {
        if (route.via && !arriveRoute(z, route.steps)) continue;
        z.node = idx; z.pathIndex++; z.routeVia = 0; z.routeLink = null;
        const next = z.path[z.pathIndex];
        if (next !== undefined) {
          const nextLink = graph.linkTo(idx, next);
          if (nextLink?.negotiation && (!nav.isMantle(idx, next) || z.kind === 'dog')) { startTraverse(z, idx, next); return false; }
          if (graph.isBlocked(idx, next) || (nextLink && !allow(idx, nextLink))) { z.path = null; z.repath = 0; return true; }
        }
        continue;
      }
      // The chord across a spiral is not a floor. Wait for the shared bake
      // instead of walking the well. A long bake gives up and replans.
      const holding = !route.via && link && !link.negotiation && link.steps === undefined && !!stairCandidate(nodes[prev].origin, target, stepSize) && Math.abs(target[2] - z.pos[2]) > stepSize;
      if (holding) {
        z.bakeWait = (z.bakeWait ?? 0) + dt;
        if (z.bakeWait > 0.75) { z.path = null; z.repath = 0; z.bakeWait = 0; return true; }
        return false;
      }
      z.bakeWait = 0;
      // Path offsetting: each zombie runs its own lane (up to 8 units off the node
      // line, inside ARRIVE) so a group on one path spreads instead of filing into a stack.
      // Lanes stay off a stair polyline so the crowd is not pushed into the well.
      const lane = z.id * 2.399963, next = z.path[z.pathIndex + 1];
      const laneOk = !route.via && next !== undefined && !graph.linkTo(idx, next)?.negotiation;
      const aim = laneOk ? [route.point[0] + Math.cos(lane) * 8, route.point[1] + Math.sin(lane) * 8, route.point[2]] : route.point;
      moveToward(z, aim, dt, z.speed, { stair: route.via || Array.isArray(link?.steps) });
      return false;
    }
    z.path = null; return true;
  }
  function startTraverse(z, from, to) {
    const script = nodes[from].animscript ?? '';
    let clip = null;
    const jump = script.match(/^zombie_jump_down_(\d+)$/);
    if (z.kind === 'quad') {
      // zombie_wall_crawl_drop(_quick) intros, then jump-downs with the quad clip.
      clip = script === 'zombie_wall_crawl_drop' ? 'ai_zombie_quad_crawl_sprint_wall_intro_2' : script === 'zombie_wall_crawl_drop_quick' ? 'ai_zombie_quad_crawl_sprint_wall_intro_quick' : jump ? 'ai_zombie_quad_jump_down_128' : 'ai_zombie_quad_traverse_ground_crawlfast';
    } else if (z.kind === 'dog') {
      // dog_jump_down(height): the nearest of the dog traverse_down clips; dog_wall_and_window_hop over sills.
      const h = jump ? Number(jump[1]) : 0;
      clip = !jump ? (script === 'zombie_mantle_over_40' ? 'zombie_dog_run_jump_window_40' : 'zombie_dog_run_jump_40') : h < 80 ? 'zombie_dog_traverse_down_40' : h < 160 ? 'zombie_dog_traverse_down_126' : 'zombie_dog_traverse_down_190';
    } else if (!z.hasLegs) {
      // Crawler traversals: traverse_crawl_v1 over sills, crawl_jump_down_72/127/189.
      const h = jump ? Number(jump[1]) : 0;
      clip = !jump ? 'ai_zombie_traverse_crawl_v1' : h < 100 ? 'ai_zombie_crawl_jump_down_72' : h < 160 ? 'ai_zombie_crawl_jump_down_127' : 'ai_zombie_crawl_jump_down_189';
    } else if (jump && motion.has('ai_zombie_jump_down_' + jump[1])) clip = 'ai_zombie_jump_down_' + jump[1];
    else if (script === 'zombie_mantle_over_40') clip = pick(ANIMS.mantle[z.cycle], random);
    else clip = 'ai_zombie_jump_down_72';
    // Negotiation nodes sit on sills and ledges: start from where the zombie
    // stands and land on the floor below the end node.
    const fromPos = d2(z.pos, nodes[from].origin) < 48 ? z.pos.slice() : nodes[from].origin.slice(), toPos = nodes[to].origin.slice();
    const g = groundZ(toPos, 8, 120); if (g !== null) toPos[2] = g;
    z.traverse = { from: fromPos, to: toPos, clip, end: to, prevState: z.state };
    z.yaw = yawTo(nodes[from].origin, nodes[to].origin);
    z.pos = fromPos.slice(); z.state = 'traverse'; z.anim.play(clip, { blend: .15, restart: true });
  }
  function stepTraverse(z) {
    const t = z.traverse, clip = t.clip, dur = z.lib.duration(clip), now = Math.min(z.anim.time, dur);
    const r = z.lib.rootAt(clip, now), endR = z.lib.rootAt(clip, dur);
    const hx = Math.hypot(endR[0], endR[1]) > 1 ? Math.min(1, Math.max(0, Math.hypot(r[0], r[1]) / Math.hypot(endR[0], endR[1]))) : now / Math.max(dur, 1e-3);
    // Root motion height (the climb over the sill / the drop), corrected
    // linearly so the clip lands exactly on the destination floor.
    z.pos = [t.from[0] + (t.to[0] - t.from[0]) * hx, t.from[1] + (t.to[1] - t.from[1]) * hx, t.from[2] + r[2] + (t.to[2] - t.from[2] - endR[2]) * hx];
    if (z.anim.done) { z.pos = t.to.slice(); z.node = t.end; z.traverse = null; z.state = 'chase'; z.path = null; z.repath = 0; z.anim.play(z.runAnim, { loop: true }); }
  }

  // ---- windows: tear_into_building ------------------------------------
  function releaseSpot(z) { if (z.window && z.spot >= 0) z.window.taken[z.spot] = false; z.spot = -1; }
  const chunksOf = w => w.chunks();
  const allDestroyed = w => chunksOf(w).every(c => c.state === 'destroyed');
  function stepToWindow(z, dt) {
    const w = z.window;
    if (z.spot < 0) {
      // zombie_goto_entrance: goalradius 128 around the exterior goal.
      const done = followPath(z, dt, allowZ(z, allowWindow));
      if (d2(z.pos, w.origin) > 128 && !done) return;
      if (done && d2(z.pos, w.origin) > 128) { z.path = graph.findPath(z.node, w.mantle.begin, { allow: allowZ(z, allowWindow) }); z.pathIndex = 0; z.routeVia = 0; z.routeLink = null; if (!z.path) z.path = [w.mantle.begin]; return; }
      if (allDestroyed(w)) { z.state = 'mantle_in'; return; }
      const free = w.taken.map((t, i) => t ? -1 : i).filter(i => i >= 0);
      if (!free.length) { z.anim.play(ANIMS.idle, { loop: true }); z.wait = .5; z.state = 'window_wait'; return; }
      z.spot = pick(free, random); w.taken[z.spot] = true; z.path = null;
    }
    // goalradius 2 at the attack spot, then orient to the goal's angles.
    const spot = w.spots[z.spot], left = moveToward(z, spot, dt, z.speed);
    if (left > 2) return;
    face(z, w.angles[1], dt, 540);
    if (Math.abs(angleDiff(z.yaw, w.angles[1])) < 8) { z.state = 'tear'; z.tearAnim = null; }
  }
  function stepTear(z, dt, fired) {
    const w = z.window, chunks = chunksOf(w);
    if (z.tearAnim) {
      if (fired.includes('board') && z.tearChunk) {
        // zombie_tear_notetracks "board": remove_chunk (barriers.tear takes the
        // first repaired chunk in blocker order, the one this anim was chosen for).
        if (z.tearChunk.state === 'repaired') world.barriers?.tear(w.index, 1);
        z.tearChunk = null; z.lastTear = time;
      }
      if (z.windowAttack && fired.includes('fire')) windowReachIn(z);
      if (!z.anim.done) return;
      const was = z.tearAnim; z.tearAnim = null; z.windowAttack = false;
      if (was !== 'attack' && was !== 'taunt') {
        // should_attack_player_thru_boards, else do_a_taunt.
        const p = player(z);
        if (p && !p.downed && d2(z.pos, p.position) <= 72 && REACHIN_FREQ >= Math.floor(random() * 100)) {
          const clip = z.spot === 1 ? 'ai_zombie_window_attack_arm_l_out' : z.spot === 2 ? 'ai_zombie_window_attack_arm_r_out' : random() * 100 > 50 ? 'ai_zombie_window_attack_arm_l_out' : 'ai_zombie_window_attack_arm_r_out';
          z.anim.play(clip, { blend: .3, restart: true }); z.tearAnim = 'attack'; z.windowAttack = true; return;
        }
        if (TAUNT_FREQ >= Math.floor(random() * 100)) { z.anim.play(pick(ANIMS.taunt, random), { blend: .4, restart: true }); z.tearAnim = 'taunt'; return; }
      }
    }
    if (allDestroyed(w)) { releaseSpot(z); z.state = 'mantle_in'; return; }
    const chunk = chunks.find(c => c.state === 'repaired');
    if (!chunk) {
      // Boards mid-tear or mid-repair: should_attack_player_thru_boards / wait.
      if (z.anim.clip !== ANIMS.idle) z.anim.play(ANIMS.idle, { loop: true, blend: .3 });
      return;
    }
    const clip = `ai_zombie_boardtear_${z.hasLegs ? '' : 'crawl_'}${TEAR_SIDE[z.spot] ?? 'm'}_${chunk.noteworthy ?? '1'}`;
    z.anim.play(motion.has(clip) ? clip : 'ai_zombie_boardtear_m_1', { blend: .3, restart: true });
    z.tearAnim = clip; z.tearChunk = chunk;
  }
  // window_notetracks "fire": 72 from the zombie and 37 from trigger_location.
  function windowReachIn(z) {
    const p = player(z); if (!p || p.downed || downedHold > 0) return;
    const pos = p.position;
    if (d2(pos, z.pos) < 72 && Math.abs(pos[2] - z.pos[2]) < 72 && d2(pos, z.window.trigger) < 37 && Math.abs(pos[2] - z.window.trigger[2]) < 37) hitPlayer(z);
  }
  function stepMantleIn(z, dt) {
    const w = z.window, begin = nodes[w.mantle.begin].origin;
    if (d2(z.pos, begin) > 4) { moveToward(z, [begin[0], begin[1], z.pos[2]], dt, Math.max(z.speed, 40)); return; }
    releaseSpot(z);
    startTraverse(z, w.mantle.begin, w.mantle.end);
    z.window = null;
  }

  // ---- points of interest (_zombiemode_utility create_zombie_point_of_interest) ----
  // A POI holds `attractors` zombies within `maxDist` (null = any), each on its
  // own attractor position (create_zombie_point_of_interest_attractor_positions:
  // rings `spacing` apart, `perRing` per ring). Higher priority wins (the
  // cymbal monkey's 10000 over the teleporter's 0). Dogs never take a POI.
  const pois = new Map(), hitLog = []; // hitLog: the last zombie hits on the player (debugHits)
  function addPoi(id, { origin, maxDist = null, attractors = 96, spacing = 45, perRing = 4, priority = 0, kind = 'poi' }) {
    const node = graph.nearest(origin, { maxDist: 600, maxDz: 160 });
    pois.set(id, { id, origin: origin.slice(), node, maxDist, attractors, spacing, perRing, priority, kind, slots: new Map() });
    emit('poi_on', { id, kind, origin });
  }
  function removePoi(id) { const q = pois.get(id); if (!q) return; for (const z of actors.values()) if (z.poiId === id) { z.poiId = null; z.path = null; z.repath = 0; } pois.delete(id); emit('poi_off', { id, kind: q.kind }); }
  function slotPos(q, k) {
    const ring = Math.floor(k / q.perRing) + 1, a = (k % q.perRing) * 2 * Math.PI / q.perRing + ring * .4;
    const pos = [q.origin[0] + Math.cos(a) * q.spacing * ring, q.origin[1] + Math.sin(a) * q.spacing * ring, q.origin[2]];
    const n = graph.nearest(pos, { maxDist: 400, maxDz: 160 }); return { pos, node: n >= 0 ? n : q.node };
  }
  function attractionFor(z) {
    if (poi && downedHold > 0) return { pos: poi, node: poi.node }; // wait_and_revive (solo Quick Revive)
    if (z.kind === 'dog' || !pois.size) return null;
    let q = z.poiId ? pois.get(z.poiId) : null;
    if (!q) {
      z.poiId = null;
      for (const c of [...pois.values()].sort((a, b) => b.priority - a.priority || d3(a.origin, z.pos) - d3(b.origin, z.pos))) {
        if (c.maxDist !== null && d3(c.origin, z.pos) > c.maxDist) continue;
        if (c.slots.size >= c.attractors) continue;
        let k = 0; while ([...c.slots.values()].includes(k)) k++;
        c.slots.set(z.id, k); z.poiId = c.id; q = c; z.path = null; z.repath = 0; break;
      }
      if (!q) return null;
    }
    return slotPos(q, q.slots.get(z.id));
  }
  // Cymbal monkey (_zombiemode_weap_cymbal_monkey): once it lands, a POI of
  // max distance 1536, 96 attractors, rings 45 apart, priority 10000; on
  // "explode" the POI is gone and the zombies take the player again (the blast
  // itself, radius 100 / 5000-450, is the grenade's damage through damageActor).
  const MONKEY = { maxDist: 1536, attractors: 96, spacing: 45, perRing: 4, priority: 10000 };
  function monkeyLanded({ id, origin }) { addPoi('monkey:' + id, { origin, ...MONKEY, kind: 'monkey' }); }
  function monkeyExploded({ id }) { removePoi('monkey:' + id); }
  world.on?.('cymbal_monkey_land', monkeyLanded); world.on?.('cymbal_monkey_explode', monkeyExploded);
  // Teleporter (zombie_theater_teleporter.gsc): while every player is
  // teleporting, teleporter_poi1 (any distance, 30) and teleporter_poi2 (256, 15)
  // are on; at the pad, teleport_nuke(undefined, 300) kills the zombies within
  // 300, 0.2-0.3 s apart, head-gibbing non-dogs under 5000 health (no points).
  const nukeAt = [];
  function setTeleporting(on, { pad = null } = {}) {
    for (const t of sources.teleporterPois ?? []) {
      if (on) addPoi('teleporter:' + t.name, { origin: t.origin, maxDist: t.maxDist, attractors: t.attractors, spacing: t.ringSpacing, perRing: t.perRing, priority: 0, kind: 'teleporter' });
      else removePoi('teleporter:' + t.name);
    }
    if (on && pad) teleportNuke(pad, 300);
  }
  function teleportNuke(origin, range) {
    let at = time;
    for (const z of [...actors.values()].filter(z => z.state !== 'dead' && d3(z.pos, origin) <= range).sort((a, b) => d3(a.pos, origin) - d3(b.pos, origin))) { at += .2 + random() * .1; z.markedForDeath = true; nukeAt.push({ z, at }); }
  }
  world.on?.('teleport_start', d => setTeleporting(true, d ?? {})); world.on?.('teleport_end', () => setTeleporting(false));

  // ---- traps (_zombiemode_traps.gsc trap_damage / zombie_trap_death) ----
  // A zombie touching an active electric or fire trap is marked and dies within
  // 1.25 s for health + 666 (no player points): a roll over 90 with fewer than 6
  // burning gives a flame death, otherwise a random gib (guts, an arm, a leg, no
  // legs, head) and, on electric traps, the electrocution fx half the time. Dogs
  // skip both and just die. The trap volumes and activation are the game's:
  // world.traps.active() -> [{ type, containsPoint(p) }], or the game calls trapTouch.
  const TRAP_GIBS = ['guts', 'right_arm', 'left_arm', 'right_leg', 'left_leg', 'no_legs', 'head'];
  let burning = 0;
  function trapTouch(actorId, type = 'electric') {
    const z = byHandle.get(actorId) ?? actors.get(actorId);
    if (!z || z.state === 'dead' || z.trapDeath || ended) return false;
    const param = type === 'rocket' ? 100 : type === 'rotating' ? 200 : Math.floor(random() * 100);
    const d = { type, at: time };
    if (type !== 'rotating' && z.kind !== 'dog') {
      if (param > 90 && burning < 6) { burning++; d.burn = true; d.at = time + random() * 1.25; emit('zombie_burn', { id: z.id, origin: z.pos.slice() }); }
      else { d.gib = pick(TRAP_GIBS, random); d.at = time + random() * 1.25; if (type === 'electric' && random() * 100 > 50) emit('zombie_electrocuted', { id: z.id, origin: z.pos.slice() }); }
    }
    z.trapDeath = d; z.markedForDeath = true; emit('trap_kill', { id: z.id, type });
    return true;
  }
  function stepTraps() {
    const live = world.traps?.active?.(); if (live?.length) for (const z of actors.values()) if (z.state !== 'dead' && !z.trapDeath) for (const t of live) if (t.containsPoint?.(z.pos) || t.containsPoint?.([z.pos[0], z.pos[1], z.pos[2] + 36])) { trapTouch(z.id, t.type); break; }
    for (const z of [...actors.values()]) if (z.trapDeath && z.state !== 'dead' && time >= z.trapDeath.at) {
      if (z.trapDeath.gib && !z.gibbed && GIB[z.trapDeath.gib]) { z.gibRef = z.trapDeath.gib; applyGib(z, z.trapDeath.gib); }
      if (z.trapDeath.burn) burning = Math.max(0, burning - 1);
      kill(z, { trap: z.trapDeath.type }); // no player points, no powerup drop
    }
    for (let i = nukeAt.length - 1; i >= 0; i--) { const n = nukeAt[i]; if (time < n.at) continue; nukeAt.splice(i, 1); if (n.z.state === 'dead') continue; if (n.z.kind !== 'dog' && n.z.health < 5000 && !n.z.headGibbed) { n.z.headGibbed = true; applyGib(n.z, 'head'); } kill(n.z, { teleport: true }); }
  }

  // ---- chase (find_flesh / zombie_follow_enemy) ------------------------
  function stepChase(z, dt) {
    const p = player(z); if (!p) return;
    // Points of interest (solo revive, cymbal monkey, teleporter) draw the zombie to an attractor spot instead of the player.
    const attract = attractionFor(z);
    const goal = attract ? attract.pos : p.position;
    const dist = d2(z.pos, goal), dz = Math.abs(goal[2] - z.pos[2]);
    // Quad leap (check_wait): 96-144 away, within 32 height, in sight, cooldown passed.
    if (z.kind === 'quad' && !attract && !poi && !p.downed && !ended && dist > QUAD.leap.min && dist < QUAD.leap.max && dz <= QUAD.leap.height && time >= (z.nextSpecial ?? 0) && z.los) { z.state = 'leap'; z.leapStage = 'in'; z.anim.play('ai_zombie_quad_attack_leap_loop_in', { blend: .1, restart: true }); return; }
    // Melee (meleeAttackDist 64) unless held off by the solo revive POI.
    if (!attract && !poi && !p.downed && !ended && dist <= MELEE_ATTACK_DIST && dz < 64) { startMelee(z); return; }
    // Direct steering when close, on the same floor and in clear sight.
    if (time - z.losAt > .2 && dist < 220 && dz < 40) {
      z.losAt = time;
      const t = trace({ start: [z.pos[0], z.pos[1], z.pos[2] + 30], end: [goal[0], goal[1], goal[2] + 30], mins: [-8, -8, -8], maxs: [8, 8, 8], mask: 1 });
      z.los = !!t && t.fraction >= .999 && !t.startSolid;
    }
    if (z.los && dist < 220 && dz < 40) {
      if (dist > 30) moveToward(z, goal, dt, z.speed, { snap: true });
      else face(z, yawTo(z.pos, goal), dt);
      return;
    }
    z.repath -= dt;
    const goalNode = attract ? (attract.node ?? p.node ?? playerNode) : (p.node ?? playerNode);
    if (!z.path || z.repath <= 0 || z.goalNode !== goalNode) {
      z.repath = .5 + random() * .5; z.goalNode = goalNode;
      const start = z.node >= 0 ? z.node : graph.nearest(z.pos, { maxDist: 600, maxDz: 120 });
      const path = goalNode >= 0 ? graph.findPath(start, goalNode, { allow: allowFor(z) }) : null;
      if (path) {
        // Skip the start node when it lies behind the zombie (smooth repaths).
        z.path = path; z.pathIndex = path.length > 1 && d2(z.pos, nodes[path[1]].origin) < d2(nodes[path[0]].origin, nodes[path[1]].origin) ? 1 : 0;
      } else z.path = null;
    }
    if (z.path) { z.noPathSince = null; if (followPath(z, dt, allowFor(z))) moveToward(z, goal, dt, z.speed, { snap: true }); return; }
    // No route to the player. Barriers are never walked through: a zombie still
    // outside (only a window mantle leads in) goes back to tear a window; one
    // that is inside closes in only with a clear line of sight, else waits for a repath.
    z.noPathSince ??= time;
    if (z.kind === 'zombie' && time - z.noPathSince > .5 && z.state === 'chase') {
      const cands = [...windows].sort((a, b) => d3(a.origin, z.pos) - d3(b.origin, z.pos)).slice(0, 4);
      if (assignEntrance(z, cands, true)) { z.state = 'to_window'; z.spot = -1; z.noPathSince = null; z.anim.play(z.runAnim, { loop: true }); return; }
    }
    if (dz < 64 && z.los) moveToward(z, goal, dt, z.speed * .5, { snap: true });
  }
  function startMelee(z) {
    if (z.kind === 'dog') { z.state = 'melee'; z.anim.play(DOG.attack, { blend: .1, restart: true }); return; }
    if (z.kind === 'quad') { z.state = 'melee'; z.anim.play(pick(QUAD.melee, random), { blend: .1, restart: true }); return; }
    if (!z.hasLegs) { z.state = 'melee'; z.anim.play(pick(CRAWL.melee, random), { blend: .15, restart: true }); return; }
    const clip = z.cycle === 'walk' ? pick(ANIMS.walkMelee, random) : z.cycle === 'run' || z.cycle === 'sprint' ? pick(ANIMS.runMelee, random) : pick(ANIMS.melee, random);
    z.state = 'melee'; z.anim.play(clip, { blend: .15, restart: true });
  }
  function stepMelee(z, dt, fired) {
    const p = player(z);
    if (p) { face(z, yawTo(z.pos, p.position), dt, 540); if (d2(z.pos, p.position) > 34) moveToward(z, p.position, dt, Math.min(z.speed, z.lib.speed(z.anim.clip) || 30)); }
    if (fired.includes(z.kind === 'dog' ? 'dog_melee' : 'fire') && p && !p.downed && downedHold <= 0 && d2(z.pos, p.position) <= MELEE_ATTACK_DIST + 8 && Math.abs(p.position[2] - z.pos[2]) < 64) hitPlayer(z);
    if (z.anim.done) { z.state = 'chase'; z.anim.play(z.runAnim, { loop: true, blend: .2 }); }
  }
  // quad_leap_attack: leap_loop_in, then leap_attack (melee on "fire"); the
  // root motion carries the quad at the player; next special in 3 s.
  function stepLeap(z, dt, fired) {
    const p = player(z);
    if (p) { face(z, yawTo(z.pos, p.position), dt, 720); const speed = z.lib.speed(z.anim.clip) || 120; if (d2(z.pos, p.position) > 30) moveToward(z, p.position, dt, speed); }
    if (z.leapStage === 'attack' && fired.includes('fire') && p && !p.downed && downedHold <= 0 && d2(z.pos, p.position) <= MELEE_ATTACK_DIST + 8) hitPlayer(z);
    if (!z.anim.done) return;
    if (z.leapStage === 'in') { z.leapStage = 'attack'; z.anim.play('ai_zombie_quad_attack_leap_attack', { blend: .05, restart: true }); return; }
    z.nextSpecial = time + QUAD.leap.cooldown; z.state = 'chase'; z.anim.play(z.runAnim, { loop: true, blend: .2 });
  }
  // quad_gas_explo_death: zombies within 96 take level.zombie_health (no
  // points), the player within 96 is shell-shocked 2.5 s, gas lingers 7 s.
  function quadExplode(z) {
    const e = QUAD.explosion, p = player();
    emit('quad_explode', { origin: z.pos.slice(), gasRadius: e.gasRadius, gasTime: e.gasTime });
    if (p && d3(p.position, z.pos) <= e.radiusPlayer) { emit('shellshock', { duration: e.shellshock, name: 'explosion' }); try { world.player?.shellshock?.(e.shellshock, 'explosion'); } catch (error) { console.error(error); } } // quad_death_explo: ShellShock("explosion", 2.5)
    for (const o of [...actors.values()]) if (o !== z && o.state !== 'dead' && d3(o.pos, z.pos) <= e.radiusZombie) { o.health -= rules.health; if (o.health <= 0) kill(o); }
    z.exploded = true;
  }
  function hitPlayer(z) {
    // player_damage_override: ignoreAttacker for level.ignore_enemy_timer (0.4 s).
    const p = player(z);
    if (!p || time - z.lastHit < IGNORE_ATTACKER_TIME || (p.remote ? !world.damageRemotePlayer : !world.player?.damage)) return;
    z.lastHit = time;
    hitLog.push({ t: Math.round(time * 100) / 100, id: z.id, kind: z.kind, state: z.state, poi: z.poiId ?? null, attract: !!attractionFor(z) }); if (hitLog.length > 12) hitLog.shift();
    if (p?.remote) { try { world.damageRemotePlayer?.(p.id, z.kind === 'dog' ? DOG.meleeDamage : z.kind === 'quad' ? QUAD.meleeDamage : ZOMBIE_MELEE_DAMAGE, { attacker: z.kind + ':' + z.id, mod: 'MOD_MELEE', point: [z.pos[0], z.pos[1], z.pos[2] + 48] }); } catch (error) { console.error(error); } return p; }
    const r = world.player.damage(z.kind === 'dog' ? DOG.meleeDamage : z.kind === 'quad' ? QUAD.meleeDamage : ZOMBIE_MELEE_DAMAGE, { attacker: z.kind + ':' + z.id, mod: 'MOD_MELEE', point: [z.pos[0], z.pos[1], z.pos[2] + 48] });
    // The game reports the down through onPlayerDowned (inside damage()); only
    // handle it here when it did not.
    if (r?.downed && downHandledAt !== time) handleDowned(lastDownedEvent);
    return p;
  }

  // ---- rise ------------------------------------------------------------
  function stepRise(z) {
    const r = motion.rootAt(z.riseClip, z.anim.time);
    z.pos = [z.riseStart[0], z.riseStart[1], z.riseStart[2] + Math.max(0, r[2])];
    if (z.anim.done) { z.pos[2] = z.riseBase[2]; const g = groundZ(z.pos, 24, 72); if (g !== null) z.pos[2] = g; z.state = 'chase'; z.node = graph.nearest(z.pos, { maxDist: 600, maxDz: 120 }); z.anim.play(z.runAnim, { loop: true }); }
  }

  // ---- damage / death --------------------------------------------------
  let forceInstaKill = false, forceScalar = 1;
  const startPoints = Number.isFinite(world.economy?.points) ? world.economy.points : 500;
  const powerups = createPowerups({ include: sources.powerups, vars, random, startScore: startPoints, players: playerCount });
  let scoreTotal = startPoints * playerCount; // sum of players[i].score_total (points earned)
  const instaKillOn = () => forceInstaKill || powerups.instaKill, scalar = () => forceScalar * powerups.pointScalar;
  // Points go to whoever earned them: the local economy, or (co-op host) the remote shooter via world.awardPoints.
  const award = (points, reason, playerId = null) => {
    if (playerId && playerId !== 'local') { scoreTotal += points; emit('zombie_points', { player: playerId, points, reason }); try { world.awardPoints?.(playerId, points, reason); } catch (error) { console.error(error); } return; }
    scoreTotal += points * playerCount; try { world.economy?.add(points, reason); } catch (error) { console.error(error); }
  };
  function kill(z, info = {}) {
    if (z.state === 'dead') return;
    const wasRising = z.state === 'rise';
    releaseSpot(z); z.state = 'dead'; z.health = 0; z.path = null; z.traverse = null;
    // zombie_death_animscript: legs gibbed on the killing hit -> ai_gib_bothlegs_gib; crawlers use the crawl deaths.
    // zombie_rise_death: killed while rising -> the rise death before/after the deathout notetrack.
    const riseDeath = wasRising && z.riseClip ? (z.anim.time < (motion.notifyTime(z.riseClip, 'deathout') ?? Infinity) ? 'ai_zombie_traverse_ground_v1_deathinside' : 'ai_zombie_traverse_ground_v1_deathoutside') : null;
    const deathClip = riseDeath && motion.has(riseDeath) ? riseDeath : z.kind === 'dog' ? pick(DOG.death, random) : z.kind === 'quad' ? pick(QUAD.death, random) : !z.hasLegs ? pick(CRAWL.death, random) : z.gibRef === 'no_legs' ? 'ai_gib_bothlegs_gib' : pick(ANIMS.death, random);
    z.anim.play(deathClip, { blend: .1, restart: true });
    emit('enemy_death',{kind:z.kind,origin:z.pos.slice()});
    // quad_killed_override / quad_post_death: bullet kills burst into gas.
    // Nova gas is a death trait, not a bullet-only event: energy/splash and
    // trap kills must not silently lose it. Ordinary legless zombies aren't Nova crawlers.
    if (z.kind === 'quad' && !z.exploded) quadExplode(z);
    z.deadAt = time; rules.killed++;
    if (z.kind === 'dog') {emit('dog_explode',{origin:z.pos.slice()});onDogDeath(z);}
    corpses.push(z); while (corpses.length > MAX_CORPSES) { const c = corpses.shift(); if (actors.has(c.id)) remove(c); }
    // zombie_death_points -> powerup_drop (player kills only).
    if (info.byPlayer && options.powerups !== false) {
      const tornWindows = windows.filter(allDestroyed).length;
      const p = powerups.drop(z.pos, { inside: o => zones.zoneAt([o[0], o[1], o[2] - 40]) !== null, tornWindows, boxMoves: world.box?.moves ?? 0, fireSaleActive: !!world.box?.fireSaleActive });
      if (p) spawnPowerupVisual(p);
    }
  }
  function damageActor(actorId, { amount = 0, weapon = '', hitLocation = 'none', mod = 'MOD_UNKNOWN', point = null, playerId = null } = {}) {
    const z = byHandle.get(actorId) ?? (world.actors ? null : actors.get(actorId));
    if (!z || z.state === 'dead' || ended) return { killed: false, points: 0 };
    const insta = instaKillOn(), lethal = insta || amount >= z.health;
    if (z.kind === 'zombie' && options.gibs !== false) gibOnDamage(z, { amount, mod, weapon, hitLocation, point, after: lethal ? 0 : z.health - amount });
    let points;
    if (lethal) {
      points = killPoints({ mod, hitLocation, weapon, scalar: scalar(), instaKill: insta }, vars);
      kill(z, { mod, hitLocation, weapon, byPlayer: true });
    } else {
      z.health -= amount;
      points = damagePoints({ scalar: scalar() }, vars);
    }
    award(points, lethal ? 'zombie_kill' : 'zombie_damage', playerId);
    return { accepted: true, killed: lethal, points };
  }

  // ---- gibs and crawlers (zombie_gib_on_damage) -------------------------
  const BULLET = m => m === 'MOD_PISTOL_BULLET' || m === 'MOD_RIFLE_BULLET', EXPLOSIVE = m => /^MOD_(GRENADE|PROJECTILE)(_SPLASH)?$/.test(m) || m === 'MOD_EXPLOSIVE';
  function gibOnDamage(z, { amount, mod, weapon, hitLocation, point, after }) {
    // zombie_should_gib: not melee/unknown/burned, no M1911 bullets, >= 10% of the health it had.
    if (['MOD_UNKNOWN', 'MOD_MELEE', 'MOD_BURNED', 'MOD_CRUSH', 'MOD_FALLING', 'MOD_SUICIDE', 'MOD_TRIGGER_HURT', 'MOD_TELEFRAG'].includes(mod)) return;
    if (BULLET(mod) && (!weapon || weapon === 'm1911_zm')) return;
    if (amount / Math.max(1, z.health) * 100 < 10) return;
    const headHit = ['head', 'helmet', 'neck'].includes(hitLocation);
    // head_should_gib: health at or under 10% after the hit, a gun (or a blast near the head).
    if (!z.headGibbed && after / z.maxHealth * 100 <= 10 && headHit && weapon !== 'm1911_zm' && (BULLET(mod) || EXPLOSIVE(mod))) { z.headGibbed = true; applyGib(z, 'head'); return; }
    if (z.gibbed || headHit) return;
    let refs = [];
    if (hitLocation === 'torso_upper' || hitLocation === 'torso_lower') refs = ['guts', 'right_arm'];
    else if (/^right_(arm|hand)/.test(hitLocation)) refs = ['right_arm'];
    else if (/^left_(arm|hand)/.test(hitLocation)) refs = ['left_arm'];
    else if (/^right_(leg|foot)/.test(hitLocation)) refs = after <= 0 ? ['right_leg', 'right_leg', 'right_leg', 'no_legs'] : [];
    else if (/^left_(leg|foot)/.test(hitLocation)) refs = after <= 0 ? ['left_leg', 'left_leg', 'left_leg', 'no_legs'] : [];
    else if (!hitLocation || hitLocation === 'none') { if (EXPLOSIVE(mod)) refs = deriveDamageRefs(z, point); }
    else refs = ['guts', 'right_arm', 'left_arm', 'right_leg', 'left_leg', 'no_legs'];
    if (!refs.length) return;
    const ref = pick(refs, random);
    z.gibRef = ref;
    if ((ref === 'no_legs' || ref === 'right_leg' || ref === 'left_leg') && after > 0) makeCrawler(z, ref);
    applyGib(z, ref); // do_gib on the living; the death animscript gibs the dead the same way
  }
  // derive_damage_refs: the gib tag closest to the blast point.
  function deriveDamageRefs(z, point) {
    if (!point) return ['guts', 'right_arm'];
    let best = null;
    for (const [tag, part] of GIB_TAGS) {
      const p = z.handle?.boneWorld?.(tag) ?? [z.pos[0], z.pos[1], z.pos[2] + (part === 'torso' ? 45 : part.endsWith('arm') ? 50 : 18)];
      const d = d3(p, point); if (!best || d < best.d) best = { d, part };
    }
    return best.part === 'torso' ? ['guts', 'right_arm'] : best.part.endsWith('arm') ? [best.part] : [best.part, 'no_legs'];
  }
  function makeCrawler(z, ref) {
    z.hasLegs = false; z.crawlerDieAt = time + CRAWL.dieAfter[0] + random() * (CRAWL.dieAfter[1] - CRAWL.dieAfter[0]);
    z.runAnim = pick(ref === 'no_legs' ? CRAWL.hands : CRAWL.crawl, random); z.speed = z.lib.speed(z.runAnim) || 20; z.cycle = 'crawl';
    if (z.state === 'chase' || z.state === 'to_window') z.anim.play(z.runAnim, { loop: true, blend: .2 });
  }
  // Swap the body to the original gib models (torso + legs [+ head]) keeping the pose.
  function applyGib(z, ref) {
    z.gibbed = true; emit('zombie_gib', { ref, origin: z.pos.slice() });
    const [torso, legs] = GIB[ref], head = ref === 'head' ? null : z.headModel;
    if (!world.actors?.spawn || !z.handle) { z.pendingGib = ref; return; }
    const old = z.handle;
    world.actors.spawn({ model: torso, attachments: head ? [legs, head] : [legs], origin: z.pos, yaw: z.yaw,appearance:z.appearance }).then(h => {
      if (z.removed || z.handle !== old) { h.remove(); return; }
      byHandle.delete(old.id); try { old.remove(); } catch {} z.handle = h; byHandle.set(h.id, z); h.setVisible(!z.hidden);
    }, error => console.error('Gib model failed to spawn.', error));
  }

  // ---- powerups (grab effects + original models) ----------------------
  const nukeQueue = [], powerupViews = new Map();
  let powerupModelsFailed = false;
  function grabPowerup(p, collector) {
    removePowerupVisual(p);
    emit('powerup', { name: p.name, collector }); emit('notice', { text: POWERUP_NOTICE[p.name] ?? p.name });
    if (p.name === 'nuke') {
      // nuke_powerup: closest first, 0.1-0.7 s apart, no kill points, then +400.
      const list = [...actors.values()].filter(z => z.state !== 'dead').sort((a, b) => d3(a.pos, p.origin) - d3(b.pos, p.origin));
      let t = time + .5; for (const z of list) { t += .1 + random() * .6; z.markedForDeath = true; nukeQueue.push({ z, at: t }); }
      nukeQueue.bonusAt = t;
    } else if (p.name === 'carpenter') {
      // start_carpenter: boards go back window by window from the closest one;
      // the 200 points are added once every window is done.
      const pay = () => award(roundUpScore(200) * scalar(), 'carpenter_powerup');
      let started = false;
      try { if (world.barriers?.repairAll) { world.barriers.repairAll({ origin: p.origin, onDone: pay }); started = true; } } catch (error) { console.error(error); }
      if (!started) pay();
    } else if (p.name === 'full_ammo') { try { world.inventory?.maxAmmo?.(); } catch (error) { console.error(error); } }
    else if (p.name === 'fire_sale') { try { world.box?.fireSale?.(30); } catch (error) { console.error(error); } }
  }
  function stepPowerups(dt) {
    if (tick % 30 === 0) powerups.trackScore(scoreTotal); // watch_for_drop: every 0.5 s
    // Any player standing on a drop grabs it (co-op: every target, not only the shared reference).
    const first = player(); let grabbed = powerups.step(dt, first?.position);
    if (grabbed) grabPowerup(grabbed, first?.id);
    for (const t of targets) if (t !== first && !t.downed && (grabbed = powerups.step(0, t.position))) grabPowerup(grabbed, t.id);
    while (nukeQueue.length && nukeQueue[0].at <= time) { const { z } = nukeQueue.shift(); if (actors.has(z.id)) kill(z); }
    if (nukeQueue.bonusAt && time >= nukeQueue.bonusAt && !nukeQueue.length) { nukeQueue.bonusAt = 0; award(roundUpScore(400) * scalar(), 'nuke_powerup'); }
    for (const p of powerups.active) { const v = powerupViews.get(p.id); if (v) { v.visible = p.visible; v.rotation.z = p.yaw * Math.PI / 180; } }
    for (const [id, v] of powerupViews) if (!powerups.active.some(p => p.id === id)) { world.scene?.remove(v);v.userData?.dispose?.(); powerupViews.delete(id); }
  }
  // Original powerup XModels (zombie_bomb, zombie_skull...) from the loaded zones.
  const modelCache = new Map();
  function powerupMesh(name) {
    const { THREE } = world;
    if (!modelCache.has(name)) {
      const character = world.session.loadCharacter(name), parts = [];
      for (const [i, s] of character.flat.surfaces.entries()) {
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(s.positions, 3));
        if (s.normals) g.setAttribute('normal', new THREE.BufferAttribute(s.normals, 3)); if (s.uvs) g.setAttribute('uv', new THREE.BufferAttribute(s.uvs, 2));
        const mat = character.model.surfaces[i]?.material, link = mat?.textures.find(t => t.nameHash === 2695565377 && t.imageId !== null) ?? mat?.textures.find(t => t.imageId !== null);
        const image = link ? character.images.get(link.imageId) : null, map = image && world.makeTexture ? world.makeTexture(image, link.samplerState) : null;
        parts.push({ g, m: new THREE.MeshBasicMaterial({ map, color: map ? 0xffffff : 0x66ff66, side: THREE.DoubleSide, transparent: !!map?.userData?.alpha, alphaTest: .1 }) });
      }
      modelCache.set(name, parts);
    }
    const group = new world.THREE.Group();
    for (const { g, m } of modelCache.get(name)) group.add(new world.THREE.Mesh(g, m));
    return group;
  }
  function spawnPowerupVisual(p) {
    if(world.powerupVisual&&world.scene){const v=world.powerupVisual(p);v.position.fromArray(p.origin);world.scene.add(v);powerupViews.set(p.id,v);return;}
    if (!world.THREE || !world.scene || !world.session?.loadCharacter || powerupModelsFailed) return;
    try { const v = powerupMesh(p.model); v.position.set(p.origin[0], p.origin[1], p.origin[2]); world.scene.add(v); powerupViews.set(p.id, v); }
    catch (error) { powerupModelsFailed = true; console.error('Powerup model unavailable.', error); }
  }
  function removePowerupVisual(p) { const v = powerupViews.get(p.id); if (v) { world.scene?.remove(v);v.userData?.dispose?.(); powerupViews.delete(p.id); } }

  // ---- player down (wait_and_revive) ----------------------------------
  let downHandledAt = -1;
  function handleDowned(event) {
    if (ended) return;
    downHandledAt = time;
    const selfRevive = event?.selfRevive ?? lastDownedEvent?.selfRevive ?? false;
    // Co-op: a down is the end only when nobody else is standing (the others can revive).
    if (!selfRevive) { if (targets.some(t => t.id !== 'local' && !t.downed)) { emit('player_down_coop', { player: 'local' }); return; } endGame(); return; }
    if (downedHold > 0) return;
    // Solo revive: zombies are drawn to a point of interest 400-1000 from the
    // player (theater_exit_level over the active zones' dog locations) for 10 s.
    downedHold = SOLO_REVIVE_TIME;
    const p = player()?.position ?? [0, 0, 0], locs = [...spawnList.dogs].sort(() => random() - .5);
    const loc = locs.find(l => { const d = d3(l.origin, p); return d > 400 && d < 1000; }) ?? locs[0];
    poi = loc ? [...loc.origin] : null;
    if (poi) poi.node = graph.nearest(poi, { maxDist: 600, maxDz: 160 });
    for (const z of actors.values()) if (z.state === 'melee') { z.state = 'chase'; z.anim.play(z.runAnim, { loop: true }); }
  }
  // Game over (solo, no Quick Revive): the simulation stops. Zombies drop into
  // their idle and hold; no movement, spawns, attacks, round or powerup timers.
  function endGame() {
    if (ended) return;
    ended = true; rules.phase = 'over'; poi = null; downedHold = 0;
    for (const z of actors.values()) {
      releaseSpot(z);
      if (z.state === 'dead') continue;
      const idle = z.kind === 'dog' ? 'zombie_dog_idle' : z.kind === 'quad' ? null : z.hasLegs ? ANIMS.idle : null;
      if (idle && z.lib.has?.(idle) !== false) z.anim.play(idle, { loop: true, blend: .3 });
    }
    emit('game_over', { round: rules.round });
  }
  let lastDownedEvent = null;
  world.on?.('player_downed', e => { lastDownedEvent = e ?? {}; });
  world.on?.('zone_flag', refreshFlags); world.on?.('door_open', refreshFlags); world.on?.('power_on', () => { if (powerOnAt === null) powerOnAt = time; refreshFlags(); });

  // ---- rounds ----------------------------------------------------------
  let phase = 'pregame', phaseTimer = options.startDelay ?? 3, spawnTimer = 0, speedUpAt = 0, zoneAt = -1, tick = 0;
  // dog_round_tracker (enable_dog_rounds in zombie_theater.gsc): the first dog
  // round is randomintrange(6, 9), then + randomintrange(4, 6) after each.
  const dogRoundsEnabled = !!dogMotion && options.dogRounds !== false;
  let nextDogRound = options.firstDogRound ?? 6 + Math.floor(random() * 3), dogRoundCount = 1, dogRound = false, dogsSpawned = 0, lastDogOrigin = null, oldDogSpawn = null;
  function startRound(round) {
    rules.start(round, Math.max(1, targets.length)); phase = 'spawning'; spawnTimer = 1; speedUpAt = time + 2; // round_wait: wait(1)
    dogRound = dogRoundsEnabled && round === nextDogRound;
    // time_for_quad_wave (after power): rounds divisible by 3 with foyer/theater/stage/dining
    // occupied start as a special quad round; read here as the first half of the round's spawns.
    specialQuadRound = !dogRound && !!quadMotion && curtainsDone() && round % 3 === 0 && ['foyer_zone', 'theater_zone', 'stage_zone', 'dining_zone'].some(n => zones.zones.get(n)?.occupied);
    if (dogRound) {
      // dog_round_spawning: wait 7, then 6 dogs (8 from the third dog round) at dog_health * walk multiplier.
      nextDogRound = round + 4 + Math.floor(random() * 2);
      rules.total = (dogRoundCount < 3 ? 6 : 8) * rules.players; rules.health = DOG.health(dogRoundCount) * DOG.healthWalkMultiplier;
      spawnTimer = 7; dogsSpawned = 0; lastDogOrigin = null;
    }
    world.barriers?.resetRound?.();
    powerups.roundStart(round); // powerup_round_start + add_powerups_after_round_1
    emit('round_start', { round, dogs: dogRound });
  }
  // dog_spawn_factory_logic: an active zone's dog location 400-1000 from the
  // player, not the previous one; the dog appears after the 1.5 s lightning.
  function spawnDog() {
    const p = player()?.position; if (!p) return null;
    const locs = [...spawnList.dogs].sort(() => random() - .5);
    let loc = locs.find(l => l !== oldDogSpawn && d3(l.origin, p) > 400 && d3(l.origin, p) < 1000) ?? locs[0];
    if (!loc) return null; oldDogSpawn = loc;
    const origin = loc.origin.slice(), g = groundZ(origin, 16, 120); if (g !== null) origin[2] = g;
    const z = createZombie({ origin, yaw: yawTo(origin, p), kind: 'dog', health: rules.health, state: 'dog_spawn', hidden: true });
    z.wait = DOG.spawnFx; z.anim.play('zombie_dog_idle', { loop: true, blend: 0 });
    emit('dog_spawn', { origin });
    return z;
  }
  // dog_death: the last dog of the round drops a Max Ammo (dog_round_aftermath).
  function onDogDeath(z) {
    if (!dogRound) return;
    if (rules.spawned >= rules.total && alive() === 0) { lastDogOrigin = z.pos.slice(); const p = powerups.spawnSpecific('full_ammo', lastDogOrigin); if (p) spawnPowerupVisual(p); }
  }
  function stepRounds(dt) {
    if (ended || options.rounds === false) return; // DiRECTOR: no rounds, spawns come from the director
    if (phase === 'pregame' || phase === 'intermission') {
      phaseTimer -= dt;
      if (phaseTimer <= 0) startRound(rules.round + 1);
      return;
    }
    if (dogRound) {
      // At most 2 dogs alive (num_player_valid * 2); default_wait - count / max between spawns.
      spawnTimer -= dt;
      if (rules.spawned < rules.total && spawnTimer <= 0 && alive() < 2 * Math.max(1, targets.filter(t => !t.downed).length) && spawnList.dogs.length) {
        if (spawnDog()) { rules.spawned++; spawnTimer = Math.max(.05, DOG.waitBetween(dogRoundCount) - rules.spawned / rules.total); }
      }
      if (rules.spawned >= rules.total && alive() === 0) {
        emit('round_end', { round: rules.round, dogs: true });
        dogRoundCount++; dogRound = false;
        phase = 'intermission'; phaseTimer = 8 + (vars.zombie_between_round_time ?? 10); // dog_round_aftermath 2 + 6 s, then chalk
      }
      return;
    }
    if (specialQuadRound && rules.spawned >= rules.total / 2) specialQuadRound = false;
    if (rules.spawned < rules.total) {
      spawnTimer -= dt;
      if (spawnTimer <= 0 && alive() <= MAX_ENEMY_COUNT && spawnList.enemy.length) {
        // round_spawning: random spawner, re-rolled once if it repeats.
        let s = pick(spawnList.enemy, random); if (s === oldSpawn) s = pick(spawnList.enemy, random); oldSpawn = s;
        const z = spawnFromSpawner(s);
        if (z) { z.health = z.maxHealth = rules.health; rules.spawned++; }
        spawnTimer = rules.delay + 1 / 20; // wait(zombie_spawn_delay); wait_network_frame()
      }
    }
    // zombie_speed_up (rounds < 10): last few become runners/sprinters.
    if (rules.round < 10 && time >= speedUpAt) {
      speedUpAt = time + 2;
      if (rules.total - rules.spawned <= 4 && alive() <= 3) { const c = speedUpCycle(rules.round); for (const z of actors.values()) if (z.state !== 'dead' && z.kind !== 'dog' && z.hasLegs && z.cycle !== c) { setCycle(z, c); if (z.state === 'chase' || z.state === 'to_window') z.anim.play(z.runAnim, { loop: true }); } }
    }
    if (rules.spawned >= rules.total && alive() === 0) {
      emit('round_end', { round: rules.round });
      phase = 'intermission'; phaseTimer = vars.zombie_between_round_time ?? 10;
    }
  }

  // run_check: walkers far from the player become runners (one per 10 s).
  let lastRunTime = 0;
  function runCheck(z) {
    if (z.cycle !== 'walk' || time < z.runCheckAt) return;
    z.runCheckAt = time + 2;
    const p = player(z); if (!p || d3(z.pos, p.position) <= RUN_CHECK_DIST) return;
    if (time - lastRunTime < (vars.zombie_new_runner_interval ?? 10)) return;
    lastRunTime = time; setCycle(z, 'run');
    if (z.state === 'chase' || z.state === 'to_window') z.anim.play(z.runAnim, { loop: true });
  }

  // Actor avoidance: two bodies (RADIUS 15 each) never share a spot. Overlaps
  // resolve over a few ticks, harder the deeper they are; zombies on exactly
  // the same point split along an id-seeded direction. Scripted moves (rise,
  // traversals, the board tear at its attack spot) are not pushed but still
  // push the others away.
  const SEPARATE = new Set(['chase', 'melee', 'to_window', 'window_wait', 'leap']);
  // mantle_in walks to within 4 of the mantle start: pushing it there deadlocked two zombies at one window (20-round soak).
  const PINNED = new Set(['tear', 'traverse', 'rise', 'mantle_in']);
  function separate(dt) {
    const list = [...actors.values()].filter(z => SEPARATE.has(z.state) || PINNED.has(z.state));
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const aFixed = PINNED.has(a.state), bFixed = PINNED.has(b.state); if (aFixed && bFixed) continue;
      if (Math.abs(a.pos[2] - b.pos[2]) > 48) continue;
      let dx = b.pos[0] - a.pos[0], dy = b.pos[1] - a.pos[1], d = Math.hypot(dx, dy);
      if (d >= SEPARATION) continue;
      if (d < 1e-3) { const r = (a.id * 7 + b.id * 13) * 2.399963; dx = Math.cos(r); dy = Math.sin(r); d = 1; }
      else { dx /= d; dy /= d; }
      const push = Math.min(6, (SEPARATION - d) * Math.min(1, dt * 12));
      const wa = aFixed ? 0 : bFixed ? 1 : .5, wb = 1 - wa;
      a.pos[0] -= dx * push * wa; a.pos[1] -= dy * push * wa; b.pos[0] += dx * push * wb; b.pos[1] += dy * push * wb;
    }
  }

  let paused = false;
  function step(dt) {
    if (paused) return;
    // After game over only the poses play out (the idle blend, death anims); nothing else moves.
    if (ended) { if (!Number.isFinite(dt) || dt <= 0 || dt > .25) dt = 1 / 60; for (const z of actors.values()) z.anim.advance(dt); return; }
    if (!Number.isFinite(dt) || dt <= 0 || dt > .25) dt = 1 / 60; // fixed 60 Hz tick
    tick++; time += dt; traceBudget = TRACE_BUDGET; stairBakes = 0;
    updatePlayer(time);
    if (time - zoneAt >= 1 || zoneAt < 0) {
      // manage_zones runs once a second.
      zoneAt = time; refreshFlags();
      // Dedicated servers have no privileged local player. Co-op survivors in
      // another room must also activate that room's spawners, not just the host.
      spawnList = zones.update(targets.filter(t => !t.downed).map(t => t.position));
      if (powerOnAt === null && world.power?.on) powerOnAt = time;
      // quad_lobby_roof_break / quad_dining_roof_break (dining_first_floor read as the dining zone).
      if (curtainsDone()) { if (zones.zones.get('foyer_zone')?.occupied) lobbyOccupied = true; if (zones.zones.get('dining_zone')?.occupied) diningOccupied = true; }
    }
    // Co-op: the game ends when every player is down at once.
    if (options.manageGameOver !== false && targets.length > 1 && targets.every(t => t.downed)) { endGame(); return; }
    if (downedHold > 0) { downedHold -= dt; if (downedHold <= 0) { poi = null; emit('player_revived', {}); } }
    stepRounds(dt); stepPowerups(dt); stepTraps();
    // PiLL freezes leave world time, pickups and the round clock intact; only
    // hostile thinking/animation pauses. Slow motion retains those systems but
    // feeds the actor state machine a reduced movement delta.
    if (time < pillFreezeUntil) return;
    const actorDt = time < pillSlowUntil ? dt * .28 : dt;
    for (const z of [...actors.values()]) {
      const fired = z.anim.advance(actorDt);
      switch (z.state) {
        case 'rise': if (z.hidden && time >= z.showAt) { z.hidden = false; z.handle?.setVisible(true); } stepRise(z); break;
        case 'dog_spawn': z.wait -= dt; if (z.wait <= 0) { z.hidden = false; z.handle?.setVisible(true); z.state = 'chase'; z.anim.play(z.runAnim, { loop: true, blend: .1 }); } break;
        case 'to_window': stepToWindow(z, actorDt); runCheck(z); break;
        case 'window_wait': z.wait -= actorDt; if (z.wait <= 0) { z.state = 'to_window'; z.anim.play(z.runAnim, { loop: true }); } break;
        case 'tear': stepTear(z, actorDt, fired); break;
        case 'mantle_in': stepMantleIn(z, dt); break;
        case 'traverse': stepTraverse(z); break;
        case 'chase': if (z.anim.clip !== z.runAnim) z.anim.play(z.runAnim, { loop: true }); stepChase(z, actorDt); runCheck(z); break;
        case 'melee': stepMelee(z, actorDt, fired); break;
        case 'leap': stepLeap(z, actorDt, fired); break;
        case 'dead': if (z.kind==='dog' && time-z.deadAt>.45 || z.anim.done && time - z.deadAt > z.lib.duration(z.anim.clip) + CORPSE_SECONDS) { const i = corpses.indexOf(z); if (i >= 0) corpses.splice(i, 1); remove(z); } break;
      }
      // kill_crawler_over_time.
      if ((z.state === 'chase' || z.state === 'to_window') && (z.stairBlocked ?? 0) >= 8 && stairTraceTurn(z.id, tick) && noteActorStuck(z, time)) {
        const idx = z.path?.[z.pathIndex];
        const prev = z.pathIndex > 0 ? z.path[z.pathIndex - 1] : z.node;
        if (prev >= 0 && idx !== undefined && prev !== idx) z.avoid = { from: prev, to: idx, until: time + 1.5 };
        z.path = null; z.repath = 0; z.routeVia = 0; z.routeLink = null; z.stairBlocked = 0; z.onStair = false;
      }
      if (z.state !== 'dead' && z.crawlerDieAt && time >= z.crawlerDieAt) kill(z);
      // round_spawn_failsafe: every 30 s, below the world or not moved 24 units -> killed (no points).
      if (z.state !== 'dead' && time >= z.failsafeAt) {
        const busy = z.state === 'tear' || z.state === 'rise' || (z.lastTear && time - z.lastTear < 5);
        if (!busy && (z.pos[2] < (vars.below_world_check ?? -1000) || d3(z.pos, z.failsafeOrigin) < 24)) kill(z);
        z.failsafeAt = time + 30; z.failsafeOrigin = z.pos.slice();
      }
    }
    separate(dt);
  }

  function render() {
    setZombieEyeRoundState({ dogs: dogRound, quads: specialQuadRound });
    for (const z of actors.values()) {
      if (!z.handle) continue;
      z.handle.setEyeAlive?.(z.state !== 'dead');
      const pose = z.anim.evaluate();
      z.handle.setTransform(z.pos, z.yaw);
      if (pose) z.handle.setPose(pose);
    }
  }

  // Headless / own-actor hit test (body cylinder + head sphere).
  function hitTest({ start, end }) {
    let best = null;
    for (const z of actors.values()) {
      if (z.state === 'dead') continue;
      const head = [z.pos[0], z.pos[1], z.pos[2] + 62];
      const hs = raySphere(start, end, head, 7);
      if (hs !== null && (!best || hs < best.fraction)) best = { actorId: z.handle?.id ?? z.id, fraction: hs, point: lerp3(start, end, hs), hitLocation: 'head' };
      const hc = rayCylinder(start, end, z.pos, RADIUS - 3, 56);
      if (hc !== null && (!best || hc < best.fraction)) { const p = lerp3(start, end, hc), h = p[2] - z.pos[2]; best = { actorId: z.handle?.id ?? z.id, fraction: hc, point: p, hitLocation: h > 52 ? 'neck' : h > 40 ? 'torso_upper' : h > 30 ? 'torso_lower' : 'legs' }; }
    }
    return best;
  }

  refreshFlags();
  // DiRECTOR: spawn any actor type at a chosen point (zombies now; survival
  // infantry, dogs and traps come from their own modules on the same shape).
  function spawnActor({ type = 'zombie', origin, yaw = 0, behavior = 'chase', window = null, cycle = null, health = null } = {}) {
    if (type === 'quad' && !quadMotion) throw new Error('Quads need build/ai-quad-motion.json.');
    if (type === 'dog' && !dogMotion) throw new Error('Dogs need build/ai-dog-motion.json.');
    if (!['zombie', 'quad', 'dog'].includes(type)) throw new Error(`Actor type ${type} is not available in the zombies AI.`);
    const base = type === 'dog' ? DOG.health(dogRoundCount) * DOG.healthWalkMultiplier : type === 'quad' ? Math.trunc((rules.health || 150) * QUAD.healthScale) : (rules.health || 150);
    const z = createZombie({ origin, yaw, cycle: cycle ?? (type === 'zombie' ? null : 'sprint'), kind: type, health: health ?? base, state: behavior === 'window' && type === 'zombie' ? 'to_window' : 'chase' });
    if (behavior === 'window') { const ws = window !== null ? [windows[window]] : [...windows].sort((a, b) => d3(a.origin, origin) - d3(b.origin, origin)).slice(0, 3); if (!assignEntrance(z, ws, true)) z.state = 'chase'; }
    return z.id;
  }

  const instance = {
    step, render, damageActor, hitTest, spawnActor,
    onPlayerDowned() { handleDowned(lastDownedEvent); },
    // Powerup hooks for _zombiemode_powerups (game side calls these).
    setInstaKill(on) { forceInstaKill = !!on; }, setPointScalar(n) { forceScalar = n > 0 ? n : 1; },
    // Test helpers (loopback browser runs): next dog round, a specific drop.
    debugNextDogRound(round) { nextDogRound = round; },
    // Loopback test helper: clear the field and start round n next tick (dog rounds pushed past it).
    debugStartRound(n) { for (const z of [...actors.values()]) remove(z); rules.round = Math.max(0, n - 1); if (nextDogRound <= n) nextDogRound = n + 4; phase = 'intermission'; phaseTimer = 0; }, debugWorld: world, debugCurtainsDone() { powerOnAt = -Infinity; },
    debugPause(on = true) { paused = !!on; if (paused) for (const z of [...actors.values()]) remove(z); },
    // Gameplay-facing counterpart to specific_powerup_drop. PiLL effects have
    // already been confirmed by Omerta before they reach this local AI.
    spawnPowerup(name, origin) { const p = powerups.spawnSpecific(name, origin ?? player()?.position ?? [0, 0, 0]); if (p) spawnPowerupVisual(p); return p?.id ?? null; },
    setPillControl({ freezeSeconds = 0, slowSeconds = 0 } = {}) { pillFreezeUntil = Math.max(pillFreezeUntil, time + Math.max(0, Number(freezeSeconds) || 0)); pillSlowUntil = Math.max(pillSlowUntil, time + Math.max(0, Number(slowSeconds) || 0)); return { freezeUntil: pillFreezeUntil, slowUntil: pillSlowUntil }; },
    makeCrawlers(origin, radius = 280) { let changed = 0; for (const z of actors.values()) if (z.kind === 'zombie' && z.state !== 'dead' && z.hasLegs && d3(z.pos, origin ?? player()?.position ?? z.pos) <= radius) { makeCrawler(z, 'no_legs'); applyGib(z, 'no_legs'); changed++; } return changed; },
    debugDropPowerup(name, origin) { const p = powerups.spawnSpecific(name, origin ?? player()?.position ?? [0, 0, 0]); if (p) spawnPowerupVisual(p); return p?.id ?? null; },
    // Kino hooks for the game side: traps, cymbal monkey, teleporter (also as world.on events).
    debugHits() { return hitLog.slice(); },
    // Host-authoritative co-op: the host runs this AI; clients render from snapshots relayed at ~10 Hz
    // (actor id, kind, model handle, position, yaw, animation clip and its time).
    snapshot() { return { t: Math.round(time * 1000) / 1000, round: rules.round, phase: ended ? 'over' : phase, dogs: dogRound, quads: specialQuadRound, actors: [...actors.values()].map(z => ({ id: z.id, kind: z.kind, handle: z.handle?.id ?? null, pos: z.pos.map(v => Math.round(v * 10) / 10), yaw: Math.round(z.yaw), clip: z.anim.clip, at: Math.round(z.anim.time * 100) / 100,...(z.appearance?{appearance:z.appearance}:{}), dead: z.state === 'dead', hidden: !!z.hidden })) }; },
    get players() { return targets.map(t => ({ id: t.id, downed: !!t.downed, node: t.node })); },
    trapTouch, monkeyLanded, monkeyExploded, setTeleporting, get pois() { return [...pois.values()].map(q => ({ id: q.id, kind: q.kind, origin: q.origin, held: q.slots.size })); },
    nuke() { let n = 0; for (const z of actors.values()) if (z.state !== 'dead') { kill(z); n++; } return n; },
    get state() {
      return { round: rules.round, phase: ended ? 'over' : phase, total: rules.total, spawned: rules.spawned, killed: rules.killed, alive: alive(), health: rules.health, spawnDelay: rules.delay, moveSpeed: rules.speed, held: downedHold > 0,
        zones: zones.state.filter(z => z.active).map(z => z.name), spawners: spawnList.enemy.length, powerups: powerups.state, scoreTotal,
        curtainsDone: curtainsDone(), specialQuadRound, actors: [...actors.values()].map(z => ({ id: z.id, handle: z.handle?.id ?? null, kind: z.kind, state: z.state, cycle: z.cycle, anim: z.anim.clip, pos: z.pos.map(v => Math.round(v)), health: z.health, window: z.window?.index ?? null })) };
    },
    dispose() { for (const z of [...actors.values()]) remove(z); actors.clear(); for (const v of powerupViews.values()){world.scene?.remove(v);v.userData?.dispose?.();} powerupViews.clear(); paused = true; },
    // Aliases for the coordinator's naming.
    tick: dt => step(dt), frame: dt => render(dt), onActorDamaged: (id, info) => damageActor(id, info),
  };
  // Loopback test handle (the game only loads this module for the local dev unlock).
  if (typeof window !== 'undefined' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(window.location?.hostname ?? '')) window.__codCityZombies = instance;
  return instance;
}

const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function raySphere(s, e, c, r) {
  const d = [e[0] - s[0], e[1] - s[1], e[2] - s[2]], m = [s[0] - c[0], s[1] - c[1], s[2] - c[2]];
  const a = d[0] ** 2 + d[1] ** 2 + d[2] ** 2, b = 2 * (m[0] * d[0] + m[1] * d[1] + m[2] * d[2]), cc = m[0] ** 2 + m[1] ** 2 + m[2] ** 2 - r * r, disc = b * b - 4 * a * cc;
  if (disc < 0 || a === 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}
function rayCylinder(s, e, base, r, h) {
  const dx = e[0] - s[0], dy = e[1] - s[1], mx = s[0] - base[0], my = s[1] - base[1];
  const a = dx * dx + dy * dy, b = 2 * (mx * dx + my * dy), c = mx * mx + my * my - r * r, disc = b * b - 4 * a * c;
  if (a === 0 || disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t < 0 || t > 1) return null;
  const z = s[2] + (e[2] - s[2]) * t - base[2];
  return z >= 0 && z <= h ? t : null;
}
