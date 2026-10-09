import { readFile } from 'node:fs/promises';
import { probeT4Zones } from './probe-t4-zones.mjs';
import { parseEntityString, T4_MAP_ENTS } from '../web/runtime/native-map-ents.mjs';
import { T4_COLLISION_ADDRESSES } from '../web/runtime/native-collision-core.mjs';
import { createMapTriggers } from '../web/game/map-triggers.mjs';
import { createPathGraph } from '../web/game/ai/path-graph.mjs';
import { createAI } from '../web/game/ai/campaign-ai.mjs';
import { createCampaignObjectives } from '../web/game/campaign-objectives.mjs';
import { createCampaignBrushes } from '../web/game/campaign-brushes.mjs';
import { createEntityCollision } from '../web/game/kino-entity-collision.mjs';
import { anglesToAxis } from '../web/game/kino-renderer.mjs';

// Makin start to finish, headless, on WaW's own collision: a scripted player
// walks the mission's color-trigger chain over the path graph (hut escape ->
// village -> beach and shrine hill -> the charge -> the fallback -> the bunker
// -> the boats). Triggers fire from their real volumes (world.triggers) as the
// player enters them; the player shoots any Japanese that engage him within
// 1200 with a clear line after 3 s. Per stage: allies that moved, axis spawned
// and killed, stuck actors (10 s watchdog), ms per AI step.
//   node tools/ai-sim-waw-mission.mjs [level] [wallSeconds=120] [maxSimSeconds=900]
// Safeguards: a wall-clock cap and a step cap (after the zones load), a progress line on stderr every
// 10 simulated seconds (stage, player, actors, slowest step), and a bounded walk per target.
// DEBUG_EVENTS=1 also prints every trigger, spawn and flag event on stderr.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/RVYE52/DATA/', root), level = process.argv[2] ?? 'mak';
const ROUTES = {}; ROUTES.mak = [
  ['hut escape', [1106, 1107, 1113]], ['village huts', [1115, 1121, 2013, 1127, 1133]], ['mg hut / held guy', [1141, 1149, 1156]],
  ['jog to the hill', [1167, 1168, 1176]], ['shrine hill / beach', [1179, 1197, 2172]], ['the charge', [1216, 1217, 1338, 1343, 1350]],
  ['fallback', [2397, 1560, 1619]], ['plant charge', [2311]], ['exit / bunker', [1658, 1659, 1660, 1661]], ['to the boats', [2547]],
];
// oki2 (levels/oki2.mjs): positions from maps/oki2.gsc objectives and the gun_N entities.
ROUTES.oki2 = [['first bunker', [[620, 700, -192]]], ['gun 1', [[-1475, 1498, -198]]], ['gun 2', [[-3370, 1675, -157]]], ['gun 4', [[-4081, -1203, 56]]],
  ['move to hill', [2192]], ['tunnel (after the tank)', ['wait:24', 1622]], ['last bunker', [[-4866, -4595, 393], 'wait:8']]];
// sniper (levels/sniper.mjs): hold at the fountain for the duel, the timed escape, then Amsel's arrival.
ROUTES.sniper = [['fountain duel', ['wait:95']], ['building escape', ['wait:22']], ['to the officer', [703, 'wait:10']], ['officer kill', ['kill-officer', 'wait:4']]];
// see1 (levels/see1.mjs): the trigger chain of the four events; the player rockets the Tigers (2 hits each).
ROUTES.see1 = [['opening', ['wait:14', 1889, 1124, 1134]], ['event 1 forest', [1185, 1610, 1875]], ['tank battle', [2446, 'flag:ev2_tank1_destroyed:60', 2266, 'flag:all_tanks_destroyed:120']], ['barn / tank 5', [2569, 'flag:ev2_tank5_destroyed:90', 'flag:pacing_ready:40', 3101]], ['camp', [284, 386, 4465, 'flag:retreat_done_done:60']], ['train station', [4727, 'flag:reznov_on_tank:40', 'wait:14']]];
// ber1 (levels/ber1.mjs): berm, ruins, office, surrender, asylum, then the street with the T-34s (player rides street_tank_1).
ROUTES.ber1 = [['train + berm', ['wait:19', 2134, 'flag:objective_ruins:20']], ['ruins / clocktower', [2530, 2049, 2050, 2198, 2052, [944, -368, -229.6], 'flag:move_tanks_3:60']], ['office', ['flag:start_office_building:30', [1338, -106, -168], 2135]], ['surrender / ambush', [2215, 'flag:execution_over:30', 2648, 'flag:tank_ambush:20']], ['asylum', [2136, 2667, 4055, 4064, 2735]], ['tank ride (APPROXIMATED)', ['ride:street_tank_1:240']], ['the end', [3167, 'flag:objective_end:40', 'wait:3']]];
// pel1 (levels/pel1.mjs): the LVT ride, the barrage, the breadcrumbs, the stronghold, the tanks and the mortars.
ROUTES.pel1 = [['LST + LVT ride (APPROXIMATED)', ['wait:17', 'ride:player_lvt:200']], ['beach / barrage', ['flag:rockets_done:40']], ['push through lines', [2615, 2616, 2757, 2617]], ['stronghold entrance', [[2897, -3763, -214], 'wait:2']], ['stronghold + tanks', [[2838, -3880, -48], 'flag:stronghold_cleared:70', [2837, -3665, -278], 'flag:end_tanks_dead:60']], ['mortars', [2623, [4022, -3950, -165], 'flag:mortars_cleared:90']], ['regroup / outro', [[2832, -3416, -40], 'wait:14']]];
// fullahead_b (levels/fullahead_b.mjs, Black Ops): arrival corridor, door 1, cargo, the cinema, the firefight, the mast, the wrap-up.
ROUTES.fullahead_b = [['arrival', ['wait:15', 1002, 'wait:9', 1156, 'wait:3', 2, 101, 128, 97, 127, 98, 99]], ['door 1 (use)', [87, 103, 'flag:P2SHIPARRIVAL_SHIP_DOOR1_OPENED:10']], ['cargo + conversation', ['flag:P2SHIPCARGO_CINEMA_TRIGGER_ENABLED:50', 183, 'flag:P2SHIPCARGO_CINEMA_TRIGGERED:10']], ['cinema (TIMED)', ['flag:P2SHIPFIREFIGHT_DOOR_IS_OPEN:170']], ['explosives', [371, 312, 332, 'flag:P2SHIPFIREFIGHT_ROCKET_DIALOGUE_COMPLETE:20', 335, 'flag:P2SHIPFIREFIGHT_ROCKETFELL:20']], ['escape the hold', [416, 588, 424, 850, 611, 'flag:P2SHIPFIREFIGHT_ON_DECK:10', 428, 'flag:P2SHIPMAST_EXIT:15']], ['wrap-up', ['wait:25']]];
// kowloon (levels/kowloon.mjs): interrogation, gas leak and rooftops, cache run, rooftop battle and pipe, slide and descent, defend, platforms and the van.
ROUTES.kowloon = [['interrogation (TIMED)', ['wait:62', 'flag:obj_start:40']], ['gas leak / rooftops', [2717, 364, 2429, 3117, 2660, 291]], ['cache run', ['flag:Clarke_cache_done:20', 434, 435, 3118, 2184, 2848, 292]],
  ['rooftop battle + pipe', [2999, 543, 2890, 544, 545, 'flag:player_start_pipe_slide:10', 3133, 'flag:e4_pipe_down:45', 3154]], ['slide + descent', [3098, 'flag:e5_clark_detonation_done:90', 2582, 762, 763, 2575, 3230, 2590, 766, 548, 549, 3134, 590, 3135, 2797, 293]],
  ['defend Clarke', ['flag:e6_clark_unlock_done:90', 297]], ['platforms + van', ['flag:clark_death_done:30', 2901, 3249, 2785, 3252, 550, 'flag:player_at_ending:15', 2865, 'flag:e7_van_crash:30', 'wait:20']]];
// underwaterbase_b (levels/underwaterbase_b.mjs): moonpool and sub pens, the big flood, the upshaft, the broadcast center, Dragovich and the escape.
ROUTES.underwaterbase_b = [['sub pens', [433, 444, 'flag:moonpool_open_door:10', 1302, 1111, 'flag:lower_bridge:60', 1112, 1080, 1124, 1125]], ['big flood', [1206, 1174, 470, 1179, 478, 1201, 'flag:flood_swimming:20', 494, 1268, 460, 1270, 1269]],
  ['upshaft', [1298, 519, 'flag:dry_room_reached:10']], ['broadcast center', [1267, 524, 1303, 1101, 1258, 597]], ['Dragovich + escape', [619, 'flag:dragovich_fight_end:40', 'wait:16', 621, 'wait:24']]];
// vorkuta_a (levels/vorkuta_a.mjs): the mine intro and riot, the inclinator, the exit, the tower run, the slingshot, the courtyard and the Hip.
ROUTES.vorkuta_a = [['intro fight (TIMED)', ['wait:52']], ['riot + inclinator', [327, 259, 297, 'flag:flag_sergei_intro_over:30', 334, 332, 333, 469, 352, 377, 251, 'flag:elevator_arrived:40']], ['mine exit + bridge', [349, 389, 'flag:flag_bridge_done:30']],
  ['tower (omaha)', [630, 788, 656, 772, 633, 774, 746, 616, 776, 'flag:tower_done:20']], ['slingshot', [1740, 517, 1721, 896, 898, 812, 'flag:slingshot_roof_done:50', 1723]],
  ['courtyard + Hip', [1008, 1200, 'flag:flag_obj_step_5:10', 958, 1155, 960, 1115, 1281, 1304, 1158, 1282, 1350, 1318, 1316, 'flag:rope_guys_dead:15', 1317, 'flag:courtyard_done:30', 'wait:6']]];
// rebirth_a (levels/rebirth_a.mjs): the docks stealth from the crate, the cliff and the roof, the elevator slide, the lab, Steiner's door.
ROUTES.rebirth_a = [['crate + docks', ['flag:crate_drop_done:70', 743, 121, 'flag:hatchet_throw_done:20', 312, 309, 600, 445, 'flag:third_pass_clear:15', 669]], ['cliff + pull-down', [1501, 416, 415, 'flag:pull_down_done:10', 758, 653, 682]],
  ['roof + elevator', [65, 43, 25, 247, 397, 30, 277, 317, 329, 'flag:event_mason_stealth_done:30', 'flag:event_lab_entrance_done:10']], ['lab', [1269, 1255, 1223, 1170, 1172, 974, 1253, 1173, 1060, 1179, 1177, 1180, 1181, 996, 1183, 1251, 911, 998, 1243, 'flag:lead_to_steiner:70']],
  ['Steiner', [1162, 1248, 1101, 1319, 'flag:event_mason_lab_done:40', 'wait:3']]];
// hue_city_a (levels/hue_city_a.mjs): the rappel, the MACV top floor and the Skydemon, the repel room and the mowdown, the stairs, the war room breach, Reznov.
ROUTES.hue_city_a = [['rappel (TIMED)', [140, 'flag:repel_done:40']], ['MACV + Skydemon', [289, 1019, 342, 294, 300, 348, 356, 355, 'flag:event1_skydemon_done:30', 1024, 466, 945, 402, 370]],
  ['repel room + mowdown', [516, 944, 515, 1488, 520, 764, 765, 'flag:bowman_repel_done:15', 763, 522, 470, 1464, 469, 471, 450, 485, 1466, 1465, 489, 510, 865]],
  ['stairs + safe room', [563, 789, 571, 570, 569, 599, 598, 582, 581, 976, 983, 973, 971, 609, 610]], ['war room', [201, 'flag:breach_done:10', 651, 642, 643, 959, 1006, 797, 264, 830, 749, 750, 'flag:war_room_clear:100']],
  ['Reznov', [942, 946, 906, 1007, 1471, 'flag:in_reznov_room:30', 'wait:4']]];
// wmd (levels/wmd.mjs): the snow hide, the rappel and the power building, the radar approach, the comm station and the relay, the SA-2 and the base jump, the base and the escape.
ROUTES.wmd = [['snow hide (TIMED)', ['flag:patrol_done:80', 1807, 1652, 'flag:prone_over:30', 1889, 'flag:clear_rappel:30']], ['rappel + power', [1920, 1860, 'flag:hookup:30', 1859, 1861, 'flag:victim_dead:40']],
  ['approach', [2159, 2160, 1961, 2164, 1912, 1915, 1916, 1492, 1500, 1902, 1770, 1900, 1453, 1979, 1989, 2168, 1740, 2167, 1677, 1683, 1590, 1627, 'flag:stackup:40']],
  ['comm station + sabotage', [1745, 652, 'flag:knife_done:15', 1858, 'wait:8', 757, 752, 585, 688, 671, 615, 754, 755, 719, 630, 709, 'flag:obj_radar:70', 787, 605, 'flag:relay_station_sabotaged:15']],
  ['ledge + base jump', [795, 673, 796, 608, 613, 797, 'flag:player_signaled_reznov:20', 649, 654, 598, 713, 798, 2255, 'flag:players_landed:45']],
  ['base + escape', [3526, 3527, 2460, 3179, 2469, 2470, 2507, 2536, 2529, 2564, 2826, 3590, 2643, 2627, 2634, 2637, 2641, 'flag:warehouse_fight_prepare:40', 3029, 3063, 3700, 3030, 3222, 'flag:finish_avalanche:70', 'wait:6']]];
// Where a level really starts when its info_player_start is elsewhere (vorkuta_a: the intro arena in the mine; rebirth_a: the crate on the docks; hue_city_a: the MACV roof after the rappel; wmd: the snow hide, not the base).
const STARTS = { vorkuta_a: [-608, -6712, -308], rebirth_a: [20861, 12522, -344], hue_city_a: [-3056, -5619, 7779], wmd: [10170, -39960, 43240] };
const STAGES = ROUTES[level];
const pack = JSON.parse(await readFile(new URL(`build/ai-campaign-pack-${level}.json`, root), 'utf8'));
// Black Ops packs (game SC7E52, tools/ai-build-bo-campaign-pack.mjs) load through the BO zombie-REL database
// (tools/ai-probe-bo-sp.mjs: code_post_gfx, common, <level>) and carry their own brush trigger bounds.
const BO = pack.game === 'SC7E52';
const report = BO ? await (await import('./ai-probe-bo-sp.mjs')).probeBoSp(level, { collision: true, chain: ['code_post_gfx', 'common', level] }) : await probeT4Zones(level);
if (BO ? report.status !== 'ok' : report.status !== 'zones-loaded' || !report.collisionCore) { report.db?.dispose(); throw new Error(`${level}: ${report.status} ${report.phase ?? ''} ${report.message ?? ''}`); }
const db = report.db, cm = BO ? report.collisionApi : report.collisionCore;
try {
  const entities = BO ? await (await import('./ai-probe-bo-sp.mjs')).readBoMapEnts(level) : parseEntityString(new TextDecoder('latin1').decode(await readFile(new URL(`files/${T4_MAP_ENTS.looseFile(level)}`, host))).replace(/\0+$/, ''));
  let triggers = null, campaignBrushes = null, entityClip = null;
  if (!BO) {
    const mv = db.memory.view(T4_COLLISION_ADDRESSES.map, 360), dv = new DataView(mv.buffer, mv.byteOffset, 360), count = dv.getUint32(148), cmodels = dv.getUint32(152);
    const raw = db.memory.view(cmodels, count * 72), cv = new DataView(raw.buffer, raw.byteOffset, count * 72);
    const brushModels = Array.from({ length: count }, (_, i) => ({ index: i, mins: [0, 4, 8].map(o => cv.getFloat32(i * 72 + o)), maxs: [12, 16, 20].map(o => cv.getFloat32(i * 72 + o)) }));
    triggers = createMapTriggers({ entities, brushModels });
    if (level === 'mak') {
      entityClip = createEntityCollision({traceWorld: r => cm.trace(r), traceModel: r => cm.traceModel(r), brushModels, anglesToAxis});
      campaignBrushes = createCampaignBrushes({entities, brushModels, clip: entityClip, renderer: {addBrushModel: () => ({setPose() {}})}, level});
    }
  }
  const MASK = 0x2810011, trace = r => (entityClip ?? cm).trace({ ...r, mask: r.mask === 1 || r.mask === undefined ? MASK : r.mask });
  const nodeGround = pack.paths.nodes.map(n => { const t = cm.trace({ start: [n.origin[0], n.origin[1], n.origin[2] + 16], end: [n.origin[0], n.origin[1], n.origin[2] - 200], mins: [-8, -8, 0], maxs: [8, 8, 8], mask: MASK }); return t.startSolid || t.fraction >= 1 ? n.origin[2] : Math.round((n.origin[2] + 16 - 216 * t.fraction) * 100) / 100; });
  const graph = createPathGraph(pack.paths, { ground: nodeGround });
  const vec = s => String(s ?? '0 0 0').trim().split(/\s+/).map(Number);
  let t = 0, steps = 0, stepMs = 0, worstStep = 0, stageName = 'init';
  const WALL_MS = Number(process.argv[3] ?? 120) * 1000, STEP_CAP = Number(process.argv[4] ?? 900) * 60, wall0 = Date.now();
  class CapError extends Error {}
  // BO SP levels start from a skipto struct, not info_player_start: then the route's first point
  const startEnt = entities.find(e => e.classname === 'info_player_start'), firstPoint = STAGES.flatMap(s => s[1]).map(x => Array.isArray(x) ? x : typeof x === 'number' ? (pack.triggers.find(t => t.index === x)?.center ?? pack.triggers.find(t => t.index === x)?.origin) : null).find(Boolean);
  const player = { position: STARTS[level] ? STARTS[level].slice() : startEnt ? vec(startEnt.origin) : firstPoint.slice(), hits: 0, shots: 0 }, events = [], listeners = new Map();
  const emitInput = (name, data) => { for (const fn of listeners.get(name) ?? []) fn(data); };
  const objectives = level === 'mak' ? createCampaignObjectives({triggers, emit: emitInput}) : null;
  const world = { random: (() => { let x = 5; return () => (x = (x * 16807) % 2147483647) / 2147483647; })(), triggers, trace,
    player: { state: () => ({ position: player.position, eyeHeight: 60, stance: 'stand', velocity: [0, 0, 0], health: 100, downed: false }), damage: () => { player.hits++; return { downed: false }; }, shellshock() {} },
    interactiveUse: level === 'mak', on: (name, fn) => { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(fn); },
    emit: (e, d) => { if (process.env.DEBUG_EVENTS && /trigger|ai_spawn|flag/.test(e)) console.error('EV', Math.round(t), e, JSON.stringify(d).slice(0, 120)); events.push([e, d, t]); objectives?.event(e, d); campaignBrushes?.event(e, d); } };
  const ai = await createAI(world, { level, data: { pack, nodeGround, entities }, tracePaths: !!process.env.TRACE_PATHS });
  // The player's anti-tank fire (panzerschreck / satchel stand-in, APPROXIMATED 2500 per hit every 3 s) at the nearest
  // enemy vehicle within 1500 with a clear line; 'ride' actions put the player on a vehicle.
  let atAt = 0, riding = null;
  const step = () => {
    if (Date.now() - wall0 > WALL_MS) throw new CapError(`wall-clock cap ${WALL_MS / 1000} s at sim ${Math.round(t)} s in '${stageName}'`);
    if (steps >= STEP_CAP) throw new CapError(`step cap ${STEP_CAP} at '${stageName}'`);
    if (riding && riding.state !== 'dead') player.position = [riding.pos[0], riding.pos[1], riding.pos[2] + 48];
    objectives?.step({position: player.position, use: stageName === 'plant charge', blocked: !!ai.playerSequence}, 1 / 60);
    const t0 = performance.now(); ai.step(1 / 60); const ms = performance.now() - t0; stepMs += ms; worstStep = Math.max(worstStep, ms); steps++; t += 1 / 60;
    if (steps % 600 === 0) { const s = ai.state; console.error(`[${Math.round(t)} s] stage '${stageName}' player ${player.position.map(Math.round)} allies ${s.actors.filter(a => a.team === 'allies' && a.state !== 'dead').length} axis ${s.actors.filter(a => a.team === 'axis' && a.state !== 'dead').length} worst step ${worstStep.toFixed(1)} ms wall ${Math.round((Date.now() - wall0) / 1000)} s`); worstStep = 0; }
  };
  const born = new Map(), track = new Map(), waiting = new Set();
  const tick = stuck => {
    step();
    if (steps % 15) return;
    if (t >= atAt) { const v = ai.vehicleSnapshot().filter(x => x.team === 'axis' && x.state !== 'dead' && Math.hypot(x.pos[0] - player.position[0], x.pos[1] - player.position[1]) < 1500).sort((a, b) => Math.hypot(a.pos[0] - player.position[0], a.pos[1] - player.position[1]) - Math.hypot(b.pos[0] - player.position[0], b.pos[1] - player.position[1]))[0];
      if (v) { const tr = trace({ start: [player.position[0], player.position[1], player.position[2] + 60], end: [v.pos[0], v.pos[1], v.pos[2] + 60] }); if (tr.fraction >= .97) { atAt = t + 3; ai.damageVehicle(v.id, { amount: 2500, mod: 'MOD_PROJECTILE', weapon: 'panzerschrek' }); } } }
    const s = ai.state;
    for (const a of s.actors) {
      if (a.state === 'dead') continue;
      if (!born.has(a.id)) born.set(a.id, t);
      // The player shoots back: any engaging Japanese within 1200 with a clear line, 3 s after it showed up.
      if (a.team === 'axis' && t - born.get(a.id) > 3 && Math.hypot(a.pos[0] - player.position[0], a.pos[1] - player.position[1]) < 1200) {
        const tr = trace({ start: [player.position[0], player.position[1], player.position[2] + 60], end: [a.pos[0], a.pos[1], a.pos[2] + 50] });
        if (tr.fraction >= .99) { player.shots++; ai.damageActor(a.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET' }); continue; }
      }
      const k = track.get(a.id);
      if (!k || a.state !== 'move' || k.state !== a.state || Math.hypot(a.pos[0] - k.pos[0], a.pos[1] - k.pos[1]) > 24) { track.set(a.id, { pos: a.pos, at: t, state: a.state }); continue; }
      if (t - k.at > 10 && a.ignoreall) { waiting.add(a.id); track.set(a.id, { pos: a.pos, at: t, state: a.state }); continue; } // scripted sentries (script_ignoreall) wait for their level script or an alert
      if (t - k.at > 10) { stuck.push(`${a.team}:${a.classname.replace(/actor_(ally_us_raid_|axis_jap_makin_)?/, '')}@${a.pos.join(',')}`); track.set(a.id, { pos: a.pos, at: t, state: a.state }); }
    }
  };
  // The player walks the graph to a point (run speed 190), stepping the AI as he goes.
  const walkTo = async (target, stuck) => {
    const from = graph.nearest(player.position, { maxDist: 800, maxDz: 200 }), to = graph.nearest(target, { maxDist: 800, maxDz: 200 });
    const path = from >= 0 && to >= 0 ? graph.findPath(from, to) : null;
    const points = [...(path ?? []).map(i => graph.nodes[i].origin), target];
    if (!points.every(p => p.every(Number.isFinite))) throw new CapError(`walk target is not a point: ${JSON.stringify(target)}`);
    for (const p of points) { let guard = 60 * 120; while (Math.hypot(p[0] - player.position[0], p[1] - player.position[1]) > 12 && guard-- > 0) { const dx = p[0] - player.position[0], dy = p[1] - player.position[1], d = Math.hypot(dx, dy), s = Math.min(d, 190 / 60) / d; player.position = [player.position[0] + dx * s, player.position[1] + dy * s, player.position[2] + (p[2] - player.position[2]) * s]; tick(stuck); } }
    // BO: the move ends on the target point, height included (a ladder, a rooftop jump or a drop has no route; small use volumes need the height).
    if (BO && Math.hypot(target[0] - player.position[0], target[1] - player.position[1]) < 32) player.position = target.slice();
    return !!path;
  };
  const rows = [];
  let capped = null;
  try { for (const [name, chain] of STAGES) {
    stageName = name;
    ai.debugStats?.(); const stuck = [], before = new Map(ai.state.actors.map(a => [a.id, a.pos.slice()])), deaths0 = events.filter(e => e[0] === 'ai_death' && e[1].team === 'axis').length, spawned0 = events.filter(e => e[0] === 'ai_spawn' && e[1].team === 'axis').length, steps0 = steps, ms0 = stepMs, fired0 = new Set(events.filter(e => e[0] === 'trigger').map(e => e[1].index));
    const unreached = [];
    for (const idx of chain) {
      if (typeof idx === 'string' && idx.startsWith('wait:')) { for (let i = 0; i < 60 * Number(idx.slice(5)); i++) tick(stuck); continue; }
      // flag:NAME[:max s] - hold until the level sets the flag; ride:TARGETNAME[:max s] - on that vehicle until it arrives / stops / dies.
      if (typeof idx === 'string' && idx.startsWith('flag:')) { const [, name, max = 90] = idx.split(':'); for (let i = 0; i < 60 * Number(max) && !ai.flags.includes(name); i++) tick(stuck); if (!ai.flags.includes(name)) unreached.push(idx); continue; }
      if (typeof idx === 'string' && idx.startsWith('ride:')) { const [, name, max = 240] = idx.split(':'); riding = ai.vehicleSnapshot && ai.debugVehicle?.(name); if (!riding) { unreached.push(idx); continue; } for (let i = 0; i < 60 * Number(max) && ['moving', 'idle'].includes(riding.state) && riding.state !== 'dead'; i++) tick(stuck); riding = null; continue; }
      // The player takes the shot at the officer (Amsel), wherever he is.
      if (idx === 'kill-officer') { const o = ai.state.actors.find(a => /officer_ansel/.test(a.classname) && a.state !== 'dead' && a.spawnerIndex !== 2052); if (o) { await walkTo(o.pos.map((v, k) => k === 0 ? v - 300 : v), stuck); ai.damageActor(o.id, { amount: 1e5, hitLocation: 'head', mod: 'MOD_RIFLE_BULLET' }); } continue; }
      const target = Array.isArray(idx) ? idx : (pack.triggers.find(x => x.index === idx)?.center ?? pack.triggers.find(x => x.index === idx)?.origin);
      if (!target) { unreached.push(idx); continue; }
      if (!(await walkTo(target, stuck))) unreached.push(idx);
      for (let i = 0; i < 60 * 2.2; i++) tick(stuck); // stand there (plants, volumes)
    }
    // Hold the stage until its Japanese are down or 45 s pass.
    for (let i = 0; i < 60 * 45; i++) { tick(stuck); if (i > 60 * 5 && !ai.state.actors.some(a => a.team === 'axis' && a.state !== 'dead' && Math.hypot(a.pos[0] - player.position[0], a.pos[1] - player.position[1]) < 2500)) break; }
    const s = ai.state, movedAllies = s.actors.filter(a => a.team === 'allies' && a.state !== 'dead' && before.has(a.id) && Math.hypot(a.pos[0] - before.get(a.id)[0], a.pos[1] - before.get(a.id)[1]) > 100).length;
    const fired = [...new Set(events.filter(e => e[0] === 'trigger').map(e => e[1].index))].filter(x => !fired0.has(x));
    rows.push({ stage: name, chainFired: chain.filter(x => typeof x === 'number' && fired.includes(x)).length + '/' + chain.filter(x => typeof x === 'number').length, otherTriggers: fired.filter(x => !chain.includes(x)).length, unreached,
      alliesMoved: movedAllies, alliesAlive: s.actors.filter(a => a.team === 'allies' && a.state !== 'dead').length,
      axisSpawned: events.filter(e => e[0] === 'ai_spawn' && e[1].team === 'axis').length - spawned0, axisKilled: events.filter(e => e[0] === 'ai_death' && e[1].team === 'axis').length - deaths0,
      axisLeft: s.actors.filter(a => a.team === 'axis' && a.state !== 'dead').length, vehicles: ai.vehicleSnapshot().map(v => `${v.targetname}:${v.state}${v.state === 'dead' ? '' : '/' + v.health}`).join(' '), heroToPlayer: (h => h ? (h.state === 'dead' ? 'dead' : Math.round(Math.hypot(h.pos[0] - player.position[0], h.pos[1] - player.position[1]))) : null)(s.actors.find(a => a.team === 'allies' && /sarge|reznov|_hero\d|roebuck|polonsky/.test(a.classname))), stuck: stuck.length, waitingOnScript: waiting.size, stuckSample: stuck.slice(0, 3), paths: ai.debugStats?.(), msPerStep: Math.round((stepMs - ms0) / Math.max(1, steps - steps0) * 100) / 100, seconds: Math.round((steps - steps0) / 60) });
    console.error(JSON.stringify(rows.at(-1)));
    if (process.env.DUMP_STAGE === name) for (const a of ai.state.actors.filter(x => x.state !== 'dead')) console.error(a.id, a.team, a.classname.replace('actor_', ''), a.state, a.pos.join(','), 'color', a.color, 'goal', a.goal, JSON.stringify(ai.debugActor(a.id)));
  } } catch (error) { if (!(error instanceof CapError)) throw error; capped = error.message; console.error('CAPPED:', capped); }
  const beats = events.filter(e => e[0] === 'script' || e[0] === 'objective').map(e => (e[1].beat ?? (e[1].done !== undefined ? 'obj' + e[1].done : 'add:' + e[1].add)) + (e[1].gun ? ':' + e[1].gun : '') + '@' + Math.round(e[2])), done = events.find(e => e[0] === 'mission_complete');
  const blocker = entityClip?.get('campaign-brush:' + entities.findIndex(e => e.targetname === 'boat_preventer'));
  console.log(JSON.stringify({ level, capped, validation: 'scripted graph walker; invulnerable player, not a manual FPS playthrough', interactiveUse: world.interactiveUse, escapeBarrierOpen: blocker ? !blocker.solid : null, simSeconds: Math.round(t), wallSeconds: Math.round((Date.now() - wall0) / 1000), beats, missionComplete: done ? Math.round(done[2]) + ' s' : null, flags: [...new Set(events.filter(e => e[0] === 'flag').map(e => e[1].name))].filter(n => /event5|event6|charge/.test(n)), rows, playerHits: player.hits, playerShots: player.shots, alliedDeaths: events.filter(e => e[0] === 'ai_death' && e[1].team === 'allies').length, banzai: events.filter(e => /^banzai/.test(e[0])).length, fallbacks: events.filter(e => e[0] === 'fallback').map(e => e[1].num) }));
  ai.dispose();
  if (capped || !done || blocker?.solid) process.exitCode = 1;
} finally { db.dispose(); }
