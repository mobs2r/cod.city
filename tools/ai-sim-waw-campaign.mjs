import { readFile } from 'node:fs/promises';
import { probeT4Zones } from './probe-t4-zones.mjs';
import { parseEntityString, T4_MAP_ENTS } from '../web/runtime/native-map-ents.mjs';
import { T4_COLLISION_ADDRESSES } from '../web/runtime/native-collision-core.mjs';
import { createMapTriggers } from '../web/game/map-triggers.mjs';
import { createAI } from '../web/game/ai/campaign-ai.mjs';

// Campaign AI headless on a WaW level loaded through WaW's own zone loader,
// with the ORIGINAL collision (CM_BoxTrace via T4_COLLISION_ADDRESSES), the
// real MapEnts (loose <level>/<level>.mapEnts) and world.triggers built from
// the clip map's brush models (clipMap_t cmodels +152, cmodel_t 72 bytes:
// mins, maxs, radius, leaf). Stand-in actors (no rendering).
//   node tools/ai-sim-waw-campaign.mjs mak
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/RVYE52/DATA/', root), level = process.argv[2] ?? 'mak';
const pack = JSON.parse(await readFile(new URL(`build/ai-campaign-pack-${level}.json`, root), 'utf8'));
const report = await probeT4Zones(level);
if (report.status !== 'zones-loaded' || !report.collisionCore) { report.db?.dispose(); throw new Error(`${level}: ${report.status} ${report.message ?? ''}`); }
const db = report.db, cm = report.collisionCore;
const out = { level };
try {
  const entities = parseEntityString(new TextDecoder('latin1').decode(await readFile(new URL(`files/${T4_MAP_ENTS.looseFile(level)}`, host))).replace(/\0+$/, ''));
  // 1. The pack against the real entity list.
  const vec = s => String(s ?? '0 0 0').trim().split(/\s+/).map(Number);
  const drift = [];
  for (const t of pack.triggers) { const e = entities[t.index]; if (!e || e.classname !== t.classname || Math.hypot(...vec(e.origin).map((v, i) => v - t.origin[i])) > .5) drift.push(['trigger', t.index, t.classname, e?.classname]); }
  for (const s of pack.spawners) { const e = entities[s.index]; if (!e || e.classname !== s.classname) drift.push(['spawner', s.index, s.classname, e?.classname]); }
  const nodeEnts = entities.filter(e => e.classname?.startsWith('node_'));
  let worst = 0; pack.paths.nodes.forEach((n, i) => { worst = Math.max(worst, nodeEnts[i] ? Math.hypot(...vec(nodeEnts[i].origin).map((v, k) => v - n.origin[k])) : Infinity); });
  out.pack = { entities: entities.length, nodes: [pack.paths.count, nodeEnts.length], worstNodeOrigin: worst, drift: drift.length, firstDrift: drift.slice(0, 4) };

  // 2. Brush models from the clip map, then world.triggers.
  const mapView = db.memory.view(T4_COLLISION_ADDRESSES.map, 360), dv = new DataView(mapView.buffer, mapView.byteOffset, 360);
  const count = dv.getUint32(148), cmodels = dv.getUint32(152);
  const raw = db.memory.view(cmodels, count * 72), cv = new DataView(raw.buffer, raw.byteOffset, count * 72);
  const brushModels = Array.from({ length: count }, (_, i) => ({ mins: [0, 4, 8].map(o => cv.getFloat32(i * 72 + o)), maxs: [12, 16, 20].map(o => cv.getFloat32(i * 72 + o)) }));
  // Brush models are stored relative to their entity (createMapTriggers adds the origin): check that a trigger's
  // box contains its own origin either way and pick the convention the data follows.
  const sample = entities.map((e, i) => ({ e, i })).filter(({ e }) => /^trigger_/.test(e.classname) && /^\*\d+$/.test(e.model ?? '')).slice(0, 40);
  const inside = (b, p) => p.every((v, k) => v >= b.mins[k] - 1 && v <= b.maxs[k] + 1);
  const relative = sample.filter(({ e }) => { const b = brushModels[Number(e.model.slice(1))], o = vec(e.origin); return inside({ mins: b.mins.map((v, k) => v + o[k]), maxs: b.maxs.map((v, k) => v + o[k]) }, o); }).length;
  const absolute = sample.filter(({ e }) => inside(brushModels[Number(e.model.slice(1))], vec(e.origin))).length;
  const nonzero = sample.filter(({ e }) => vec(e.origin).some(v => Math.abs(v) > 1)).length;
  const asWorld = absolute > relative;
  const triggers = createMapTriggers({ entities: asWorld ? entities.map(e => /^trigger_/.test(e.classname ?? '') && /^\*\d+$/.test(e.model ?? '') ? { ...e, origin: '0 0 0', _origin: e.origin } : e) : entities, brushModels });
  out.brushModels = { count, sampled: sample.length, containsOriginRelative: relative, containsOriginWorld: absolute, nonzeroOrigins: nonzero, convention: asWorld ? 'world-space' : 'entity-relative', triggers: triggers.count };

  // 3. Node floors: each node dropped by the real collision (hull 15 x 15).
  let dropped = 0, bigDrops = [];
  const nodeGround = pack.paths.nodes.map((n, i) => {
    const t = cm.trace({ start: [n.origin[0], n.origin[1], n.origin[2] + 16], end: [n.origin[0], n.origin[1], n.origin[2] - 200], mins: [-8, -8, 0], maxs: [8, 8, 8], mask: 0x2810011 });
    if (t.startSolid || t.fraction >= 1) return n.origin[2];
    const z = n.origin[2] + 16 - 216 * t.fraction; if (n.origin[2] - z > 2) { dropped++; if (n.origin[2] - z > 72) bigDrops.push([i, Math.round(n.origin[2] - z)]); }
    return Math.round(z * 100) / 100;
  });
  out.nodeGround = { dropped, bigDrops: bigDrops.length, firstBig: bigDrops.slice(0, 5) };

  // 4. The AI: Sullivan's color order (trigger 1106), the trigger-506 squad, both sides firing; real traces.
  const start = vec(entities.find(e => e.classname === 'info_player_start').origin);
  const player = { position: start.slice(), hits: 0 }, events = [];
  let traces = 0, blocked = 0;
  const world = { random: (() => { let x = 5; return () => (x = (x * 16807) % 2147483647) / 2147483647; })(), triggers,
    trace: r => { traces++; const t = cm.trace({ ...r, mask: r.mask === 1 ? 0x2810011 : r.mask ?? 0x2810011 }); if (t.fraction < .99) blocked++; return t; },
    player: { state: () => ({ position: player.position, stance: 'stand', velocity: [0, 0, 0], health: 100, downed: false }), damage: () => { player.hits++; return { downed: false }; } },
    emit: (e, d) => events.push([e, d]) };
  const ai = await createAI(world, { level, data: { pack, nodeGround } });
  // Makin: trigger 1106 ("y0 r2 o1 g0") and 506. Other levels: the first ally color trigger whose colors match a
  // placed forcecolor guy, and the first spawn trigger (it targets a spawner group); or --color N --spawn N.
  const arg = k => process.argv.includes(k) ? Number(process.argv[process.argv.indexOf(k) + 1]) : null;
  const placed = ai.state.actors.filter(a => a.team === 'allies');
  const forcecolors = new Set(pack.spawners.filter(x => !x.spawner && x.script_forcecolor).map(x => x.script_forcecolor));
  const colorTrig = arg('--color') ?? (level === 'mak' ? 1106 : pack.triggers.find(t => t.script_color_allies && String(t.script_color_allies).split(/\s+/).some(c => forcecolors.has(c[0])))?.index ?? null);
  const spawnTargets = new Set(pack.spawners.filter(x => x.spawner && x.team === 'axis' && x.targetname).map(x => x.targetname));
  const spawnTrig = arg('--spawn') ?? (level === 'mak' ? 506 : pack.triggers.find(t => t.target && spawnTargets.has(t.target))?.index ?? null);
  const colored = placed.filter(a => forcecolors.size && pack.spawners.some(x => x.index === a.spawnerIndex && x.script_forcecolor)), before = new Map(placed.map(a => [a.id, a.pos.slice()]));
  const t0 = performance.now(); let steps = 0;
  if (colorTrig !== null) ai.fireTrigger(colorTrig);
  for (let i = 0; i < 60 * 10; i++) { ai.step(1 / 60); steps++; }
  const movedColor = ai.state.actors.filter(a => a.team === 'allies' && a.color && before.has(a.id) && Math.hypot(a.pos[0] - before.get(a.id)[0], a.pos[1] - before.get(a.id)[1]) > 50);
  out.colors = { trigger: colorTrig, codes: colorTrig !== null ? pack.triggers.find(t => t.index === colorTrig).script_color_allies : null, placedAllies: placed.length, ordered: ai.state.actors.filter(a => a.color).length, movedToColor: movedColor.length };
  if (spawnTrig !== null) ai.fireTrigger(spawnTrig);
  out.spawnTrigger = spawnTrig;
  // --at-fight: the player stands where that fight happens (the spawn trigger, dropped to the floor), for levels whose
  // squad arrives by a scripted vehicle intro (pel1 amtracs) or is spawned by the level script (see1, oki2).
  if (process.argv.includes('--at-fight') && spawnTrig !== null) {
    const o = pack.triggers.find(t => t.index === spawnTrig).origin, t = cm.trace({ start: [o[0], o[1], o[2] + 64], end: [o[0], o[1], o[2] - 512], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 });
    player.position = [o[0], o[1], o[2] + 64 - 576 * t.fraction]; out.playerAt = player.position.map(Math.round);
  }
  const axisIds = new Set(ai.state.actors.filter(a => a.team === 'axis').map(a => a.id));
  const startPos = new Map(ai.state.actors.map(a => [a.id, a.pos.slice()]));
  for (let i = 0; i < 60 * 40; i++) { ai.step(1 / 60); steps++; }
  out.msPerStep = Math.round((performance.now() - t0) / steps * 100) / 100;
  const s = ai.state, fire = events.filter(e => e[0] === 'ai_fire');
  const shooters = new Set(fire.map(e => e[1].actorId)), teamOf = id => s.actors.find(a => a.id === id)?.team;
  const still = s.actors.filter(a => a.state !== 'dead' && startPos.has(a.id) && Math.hypot(a.pos[0] - startPos.get(a.id)[0], a.pos[1] - startPos.get(a.id)[1]) < 16 && !['idle'].includes(a.state));
  // Floating / sunk: AI feet vs the real floor under them.
  const off = s.actors.filter(a => a.state !== 'dead').map(a => { const t = cm.trace({ start: [a.pos[0], a.pos[1], a.pos[2] + 40], end: [a.pos[0], a.pos[1], a.pos[2] - 200], mins: [-8, -8, 0], maxs: [8, 8, 8], mask: 0x2810011 }); return t.startSolid || t.fraction >= 1 ? null : Math.round(a.pos[2] - (a.pos[2] + 40 - 240 * t.fraction)); }).filter(v => v !== null);
  out.fight = { axisSpawned: axisIds.size, alive: s.alive, deaths: events.filter(e => e[0] === 'ai_death').map(e => e[1].team), shots: fire.length, alliesFired: [...shooters].filter(id => teamOf(id) === 'allies').length, axisFired: [...shooters].filter(id => teamOf(id) === 'axis').length,
    hitsOnPlayer: player.hits, traces, blockedTraces: blocked, stillAfter40s: still.map(a => `${a.classname.replace('actor_', '')}:${a.state}`).slice(0, 8), stillCount: still.length,
    feetVsFloor: { n: off.length, floating: off.filter(v => v > 12).length, sunk: off.filter(v => v < -12).length, worst: off.reduce((m, v) => Math.abs(v) > Math.abs(m) ? v : m, 0) } };
  if (process.env.DEBUG_ACTORS) out.actors = s.actors.filter(a => a.state !== 'dead').map(a => ({ id: a.id, team: a.team, cls: a.classname.replace('actor_', ''), state: a.state, pos: a.pos, goal: a.goal, dbg: ai.debugActor?.(a.id) }));
  out.triggersFired = events.filter(e => e[0] === 'trigger').map(e => e[1].index);
  console.log(JSON.stringify(out, null, 1));
} finally { db.dispose(); }
