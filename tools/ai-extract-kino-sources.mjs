import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { parseEntityString, readNativeStringTable } from '../web/runtime/native-map-ents.mjs';

// Zombies AI sources for Kino der Toten, all from the Wii retail data:
//  - MapEnts (zombie_theater.pak): info_volume zones, actor_zombie* spawners,
//    <zone>_rise / <zone>_dog structs, exterior_goal windows and which zone
//    enables them (script_noteworthy "<zone>_barriers"), player_respawn_point.
//  - GfxWorld (asset 17) brush model bounds for every info_volume "*N".
//  - mp/zombiemode.csv (asset 38) overrides for set_zombie_var.
//  - The extracted Wii GSC rawfiles: zombie_vars, zone adjacency, initial
//    zones, powerups, melee/score values.
// Output: build/ai-kino-sources.json (numbers, names and positions only).
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const scripts = new URL('.runtime/kino-dependencies/scripts/', root), hash = b => createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const gsc = async path => { const text = await readFile(new URL(path, scripts), 'utf8'); return { path, text, sha256: hash(text) }; };
const files = {
  zombiemode: await gsc('common_level_temp_zombie.ff/maps/_zombiemode.gsc'),
  spawner: await gsc('common_level_temp_zombie.ff/maps/_zombiemode_spawner.gsc'),
  zoneManager: await gsc('common_level_temp_zombie.ff/maps/_zombiemode_zone_manager.gsc'),
  powerups: await gsc('common_level_temp_zombie.ff/maps/_zombiemode_powerups.gsc'),
  score: await gsc('common_level_temp_zombie.ff/maps/_zombiemode_score.gsc'),
  blockers: await gsc('common_level_temp_zombie.ff/maps/_zombiemode_blockers.gsc'),
  theater: await gsc('zombie_theater_temp.ff/maps/zombie_theater.gsc'),
};
const vec = s => s.trim().split(/\s+/).map(Number);
const angles = e => e.angles ? vec(e.angles) : [0, 0, 0];

// --- native DB: GfxWorld brush model bounds + zombiemode.csv -------------
const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
let table, brushBounds;
try {
  db.installFileTable(fst);
  for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
  table = readNativeStringTable(db.memory, db.findAsset(38, 'mp/zombiemode.csv').address);
  const world = db.findAsset(17, 'maps/zombie_theater.d3dbsp');
  if (!world) throw new Error('Original Kino GfxWorld is absent.');
  const dv = (a, n) => { const b = db.memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  const head = dv(world.address, 472), count = head.getUint32(464), mv = dv(head.getUint32(468), count * 56);
  // GfxBrushModel: local bounds at +24 (mins) / +36 (maxs), 56 bytes each.
  brushBounds = Array.from({ length: count }, (_, k) => ({ mins: [0, 1, 2].map(i => mv.getFloat32(k * 56 + 24 + i * 4)), maxs: [0, 1, 2].map(i => mv.getFloat32(k * 56 + 36 + i * 4)) }));
} finally { db.dispose(); }

// --- MapEnts ---------------------------------------------------------------
const pak = await readFile(new URL('files/zombie_theater.pak', host)), s = manifest.mapEnts.stream, entsBytes = pak.subarray(s.offset, s.offset + s.size);
if (hash(entsBytes) !== s.sha256) throw new Error('MapEnts stream differs from verification.');
const entities = parseEntityString(new TextDecoder('latin1').decode(entsBytes));

// zone_init: info_volume entities with targetname = zone; volumes[0].target
// names the spawner group, "<target>_rise" / "<target>_dog" the structs.
const zoneNames = [...new Set(entities.filter(e => e.classname === 'info_volume' && e.targetname).map(e => e.targetname))];
const zones = {};
for (const name of zoneNames) {
  const volumes = entities.filter(e => e.classname === 'info_volume' && e.targetname === name).map(e => {
    const model = Number(e.model.slice(1)), origin = e.origin ? vec(e.origin) : [0, 0, 0], b = brushBounds[model];
    if (!b) throw new Error(`Zone ${name} volume ${e.model} has no brush model.`);
    return { model, origin, mins: b.mins.map((n, i) => n + origin[i]), maxs: b.maxs.map((n, i) => n + origin[i]), target: e.target ?? null };
  });
  const target = volumes[0].target;
  zones[name] = { volumes: volumes.map(({ target, ...v }) => v), spawnerGroup: target, spawners: [], riseLocations: [], dogLocations: [], barriers: [] };
  if (target) {
    zones[name].riseLocations = entities.filter(e => e.classname === 'script_struct' && e.targetname === target + '_rise').map(e => ({ origin: vec(e.origin), angles: angles(e), noteworthy: e.script_noteworthy ?? null, scriptString: e.script_string ?? null, target: e.target ?? null }));
    zones[name].dogLocations = entities.filter(e => e.classname === 'script_struct' && e.targetname === target + '_dog').map(e => ({ origin: vec(e.origin), angles: angles(e) }));
  }
}

// _zombiemode_spawner init: spawners with script_noteworthy zombie_spawner;
// is_spawner_targeted_by_blocker disables those behind zombie_door/debris.
const byTarget = name => entities.filter(e => e.target === name);
const targetedByBlocker = (ent, seen = new Set()) => {
  if (!ent.targetname || seen.has(ent.targetname)) return false; seen.add(ent.targetname);
  return byTarget(ent.targetname).some(t => t.targetname === 'zombie_door' || t.targetname === 'zombie_debris' || targetedByBlocker(t, seen));
};
const spawners = entities.filter(e => e.classname?.startsWith('actor_')).map((e, index) => {
  const zone = Object.entries(zones).find(([, z]) => z.spawnerGroup && z.spawnerGroup === e.targetname)?.[0] ?? null;
  const s = { index, classname: e.classname, targetname: e.targetname ?? null, noteworthy: e.script_noteworthy ?? null, scriptString: e.script_string ?? null, origin: vec(e.origin), angles: angles(e),
    target: e.target ?? null, zone, count: e.count ? Number(e.count) : null, spawnflags: e.spawnflags ? Number(e.spawnflags) : 0, enabled: !targetedByBlocker(e) };
  if (s.target) { const t = entities.find(x => x.targetname === s.target); s.targetOrigin = t?.origin ? vec(t.origin) : null; }
  return s;
});
for (const sp of spawners) if (sp.zone) zones[sp.zone].spawners.push(sp.index);

// Windows: exterior_goal structs. deactivate_initial_barrier_goals turns off
// every goal with a script_noteworthy; enable_zone(z) turns on those whose
// script_noteworthy is "<z>_barriers". The kino-map.json window index is the
// order of exterior_goal structs that have a target (same filter as build-kino-map).
const goals = entities.filter(e => e.targetname === 'exterior_goal' && e.target);
const windows = goals.map((g, index) => {
  const zone = g.script_noteworthy?.endsWith('_barriers') ? g.script_noteworthy.slice(0, -'_barriers'.length) : null;
  if (zone) zones[zone]?.barriers.push(index);
  return { index, name: g.target, origin: vec(g.origin), angles: angles(g), noteworthy: g.script_noteworthy ?? null, zone };
});
// Each window's climb-in is the zombie_mantle_over_40 negotiation pair whose
// begin node sits at the exterior_goal (build/kino-paths.json indices).
const paths = JSON.parse(await readFile(new URL('build/kino-paths.json', root), 'utf8'));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
for (const w of windows) {
  let best = null;
  paths.nodes.forEach((n, i) => { if (n.classname === 'node_negotiation_begin' && (!best || dist(n.origin, w.origin) < best.d)) best = { i, d: dist(n.origin, w.origin) }; });
  const begin = paths.nodes[best.i], link = begin.links.find(l => l[2]);
  if (best.d > 16 || begin.animscript !== 'zombie_mantle_over_40' || !link) throw new Error(`Window ${w.name} has no mantle negotiation at its goal.`);
  w.mantle = { begin: best.i, end: link[0], animscript: begin.animscript };
}
const respawnPoints =entities.filter(e => e.targetname === 'player_respawn_point').map(e => ({ origin: vec(e.origin), angles: angles(e), zone: e.script_noteworthy ?? null }));

// --- GSC values --------------------------------------------------------------
const csvColumn = 2; // difficulty_init: difficulty 1 -> column difficulty + 1
const tableValue = name => { const row = table.table.find(r => r[0] === name); return row?.[csvColumn] ? row[csvColumn] : null; };
const zombieVars = {};
for (const m of files.zombiemode.text.matchAll(/set_zombie_var\(\s*"([a-z0-9_]+)",\s*([-0-9.]+|true|false)\s*(?:,\s*(true|false))?/g)) {
  const raw = m[2] === 'true' ? 1 : m[2] === 'false' ? 0 : Number(m[2]), isFloat = m[3] === 'true', tv = tableValue(m[1]);
  zombieVars[m[1]] = { script: raw, table: tv, value: tv !== null ? (isFloat ? Number.parseFloat(tv) : Math.trunc(Number(tv))) : raw };
}
for (const m of files.powerups.text.matchAll(/set_zombie_var\(\s*"([a-z0-9_]+)",\s*([-0-9.]+|true|false)/g)) zombieVars[m[1]] ??= { script: Number(m[2]) || 0, table: tableValue(m[1]), value: tableValue(m[1]) !== null ? Number(tableValue(m[1])) : (m[2] === 'true' ? 1 : m[2] === 'false' ? 0 : Number(m[2])) };
const adjacency = [...files.theater.text.matchAll(/add_adjacent_zone\(\s*"([a-z0-9_]+)",\s*"([a-z0-9_]+)",\s*"([a-z0-9_]+)"(?:,\s*(true|false))?\s*\)/g)].map(m => ({ a: m[1], b: m[2], flag: m[3], oneWay: m[4] === 'true' }));
const initialZones = [...files.theater.text.matchAll(/init_zones\[\d+\]\s*=\s*"([a-z0-9_]+)"/g)].map(m => m[1]);
const powerups = [...files.theater.text.matchAll(/include_powerup\(\s*"([a-z_]+)"\s*\)/g)].map(m => m[1]);
const zombieMeleeDamage = Number(files.spawner.text.match(/self\.meleeDamage\s*=\s*(\d+)/)[1]);
const roundThink = files.zombiemode.text.match(/round_think\(\)[\s\S]*?\n\}/)[0];
const soloDelay = Number(roundThink.match(/players\.size == 1 \)\s*\{\s*delay = ([0-9.]+)/)[1]);
if (!adjacency.length || initialZones.length !== 2 || zombieMeleeDamage !== 50 || !zombieVars.zombie_spawn_delay) throw new Error('Original zombie GSC declarations changed.');
for (const a of adjacency) for (const z of [a.a, a.b]) if (!zones[z]) throw new Error(`Adjacent zone ${z} has no info_volume.`);

const report = {
  schemaVersion: 1, status: 'original-kino-zombies-ai-sources',
  sources: { mapEnts: s.sha256, gfxWorld: 'maps/zombie_theater.d3dbsp (type 17) GfxBrushModel bounds', stringTable: 'mp/zombiemode.csv column ' + csvColumn,
    gsc: Object.fromEntries(Object.entries(files).map(([k, f]) => [k, { path: f.path, sha256: f.sha256 }])) },
  zombieVars: Object.fromEntries(Object.entries(zombieVars).map(([k, v]) => [k, v.value])),
  zombieVarSources: zombieVars,
  rounds: {
    // round_think (Wii): solo spawn delay 3.0 until round 3 ends, then the
    // zombie_spawn_delay var; after rounds > 5, * 0.95 down to 0.08.
    soloSpawnDelay: soloDelay, spawnDelayRestoreAfterRound: 3, spawnDelayDecayAfterRound: 5, spawnDelayDecay: .95, spawnDelayFloor: .08,
    maxAliveCheck: Number(files.zombiemode.text.match(/get_enemy_count\(\) > (\d+) \|\| level\.zombie_total <= 0/)[1]),
    firstRoundScale: [.25, .3, .5, .7, .9], healthStepUntilRound: 10,
  },
  zoneAdjacency: adjacency, initialZones, zones, spawners, windows, respawnPoints,
  powerups, melee: { damage: zombieMeleeDamage },
  // zombie_theater_teleporter.gsc: create_zombie_point_of_interest(undefined, 30, 0, false) / (256, 15, 0, false),
  // attractor positions (4, 45); active only while every player is teleporting.
  teleporterPois: ['teleporter_poi1', 'teleporter_poi2'].map((name, i) => { const e = entities.find(x => x.targetname === name); return e && { name, origin: e.origin.trim().split(/\s+/).map(Number), maxDist: i === 0 ? null : 256, attractors: i === 0 ? 30 : 15, ringSpacing: 45, perRing: 4 }; }).filter(Boolean),
  // _zombiemode_traps.gsc trap entities (targetname zombie_trap, script_noteworthy = type); the volumes and activation are the game's.
  traps: entities.filter(e => e.targetname === 'zombie_trap').map(e => ({ type: e.script_noteworthy ?? null, origin: e.origin ? e.origin.trim().split(/\s+/).map(Number) : null, model: e.model ?? null, flag: e.script_flag_wait ?? null })),
  gameplayReady: false,
};
await writeFile(new URL('build/ai-kino-sources.json', root), JSON.stringify(report, null, 1) + '\n');
console.log(JSON.stringify({
  zones: Object.fromEntries(Object.entries(zones).map(([k, z]) => [k, `${z.volumes.length}v ${z.spawners.length}s ${z.riseLocations.length}r ${z.dogLocations.length}d ${z.barriers.length}w`])),
  spawners: spawners.length, spawnerClasses: [...new Set(spawners.map(s => s.classname + '/' + s.noteworthy))], disabled: spawners.filter(s => !s.enabled).length, unzoned: spawners.filter(s => !s.zone).length,
  windows: windows.length, windowZones: windows.map(w => w.zone ?? '-').join(' '), adjacency: adjacency.length, initialZones, powerups,
  vars: Object.fromEntries(['zombie_spawn_delay', 'zombie_health_start', 'zombie_health_increase', 'zombie_max_ai', 'zombie_ai_per_player', 'zombie_move_speed_multiplier', 'zombie_between_round_time', 'zombie_powerup_drop_max_per_round', 'zombie_powerup_drop_increment'].map(k => [k, zombieVars[k]?.value])),
}, null, 1));
