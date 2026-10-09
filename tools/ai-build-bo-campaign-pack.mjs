import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { parseEntityString } from '../web/runtime/native-map-ents.mjs';
import { readNativePathData } from '../web/runtime/native-paths.mjs';
import { findWiiScripts } from './kino-dependencies.mjs';
import { probeBoSp } from './ai-probe-bo-sp.mjs';

// Black Ops (Wii, SC7E52) campaign pack for web/game/ai/campaign-ai.mjs, map-generic, same shape as
// tools/ai-build-waw-campaign-pack.mjs (T4):
//  - the level's AI path graph from its GameWorldSp PathData (readNativePathData, as build-kino-paths),
//    joined to the MapEnts node_* entities by index (every origin must match);
//  - MapEnts (the <level>.pak entity text): spawners, triggers, color chains, flags, volumes;
//  - teams: T5 actor classnames are actor_<faction>_<a|e>_... (a = ally, e = enemy) or a named hero;
//    the level's aitype script (self.team) decides first;
//  - brush trigger / volume bounds from the clipMap submodels (cmodel_t mins/maxs).
// Needs the SP level zone loaded through the zombie-REL database: BO_DB_MODULE may point at a build of
// native-database.mjs whose loadZone dispatch cap admits ~30 MB SP zones (the shipped cap is Kino-sized).
//   node tools/ai-build-bo-campaign-pack.mjs fullahead_b
const root = new URL('../', import.meta.url), level = process.argv[2] ?? 'fullahead_b';
const files = new URL('.runtime/host/SC7E52/DATA/files/', root), sha = b => createHash('sha256').update(b).digest('hex');
const vec = s => String(s ?? '0 0 0').trim().split(/\s+/).map(Number);
// MapEnts text from the pak
const pak = await readFile(new URL(`${level}.pak`, files)); let entsBytes = null;
for (const e of readWiiPak(pak)) { if (e.size < 1000) continue; let b = pak.subarray(e.offset, e.offset + e.size); if (b[0] !== 0x7b) { try { b = inflateSync(b); } catch { continue; } } if (b[0] === 0x7b && /"classname" "worldspawn"/.test(b.subarray(0, 4000).toString('latin1'))) { entsBytes = b; break; } }
if (!entsBytes) throw new Error(`${level}: MapEnts text not found in ${level}.pak.`);
const entities = parseEntityString(entsBytes.toString('latin1').replace(/\0+$/, ''));
// zone: path data + collision submodels
const report = await probeBoSp(level, { collision: true, chain: ['code_post_gfx', 'common', level] });
if (report.status !== 'ok') { report.db?.dispose(); throw new Error(`${level}: ${report.status} at ${report.phase}: ${report.message}`); }
const db = report.db; let data, brushModels = [];
try {
  const world = db.findAsset(14, `maps/${level}.d3dbsp`); if (!world) throw new Error('GameWorldSp is absent.');
  data = readNativePathData(db.memory, world.address);
  // clipMap submodels: count at map+140, array pointer at map+144; the cmodel_t stride is found by
  // checking that each entry starts with mins <= maxs (T4 is 72 bytes; T5 is probed, not assumed).
  const MAP = 0x80ed4300, mv = db.memory.view(MAP, 160), dv = new DataView(mv.buffer, mv.byteOffset, 160), count = dv.getUint32(140), ptr = dv.getUint32(144);
  for (const stride of [72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120, 124, 128]) {
    const raw = db.memory.view(ptr, count * stride), cv = new DataView(raw.buffer, raw.byteOffset, count * stride);
    const models = Array.from({ length: count }, (_, i) => ({ mins: [0, 4, 8].map(o => cv.getFloat32(i * stride + o)), maxs: [12, 16, 20].map(o => cv.getFloat32(i * stride + o)) }));
    const ok = models.slice(1).filter(m => m.mins.every((v, k) => Number.isFinite(v) && v <= m.maxs[k] && Math.abs(v) < 1e6)).length;
    if (ok >= (count - 1) * .95) { brushModels = models; report.cmodelStride = stride; break; }
  }
} finally { db.dispose(); }
const nodeEnts = entities.filter(e => e.classname.startsWith('node_'));
if (nodeEnts.length !== data.count) throw new Error(`${level}: ${data.count} path nodes vs ${nodeEnts.length} MapEnts nodes.`);
let worst = 0, negotiation = 0;
const nodes = data.nodes.map((n, i) => {
  const e = nodeEnts[i], d = Math.hypot(...vec(e.origin).map((v, k) => v - n.origin[k])); worst = Math.max(worst, d);
  if (d > 1) throw new Error(`${level}: node ${i} is ${d} from its entity.`);
  for (const l of n.links) if (l.negotiation) negotiation++;
  return { origin: n.origin.map(v => Math.round(v * 1000) / 1000), angle: n.angle, classname: e.classname, targetname: e.targetname ?? null, target: e.target ?? null, animscript: e.animscript ?? null,
    colorAllies: e.script_color_allies ?? null, colorAxis: e.script_color_axis ?? null, noteworthy: e.script_noteworthy ?? null, radius: e.radius ? Number(e.radius) : null, fallback: e.script_fallback !== undefined ? Number(e.script_fallback) : null,
    links: n.links.map(l => [l.to, Math.round(l.dist * 100) / 100, l.negotiation ? 1 : 0]) };
});
// aitypes from the level zone scripts
const ff = await readFile(new URL(`${level}.ff`, files)); let zone = null; for (let o = 8; o < 48 && !zone; o++) { try { zone = inflateSync(ff.subarray(o)); } catch {} }
const aitypes = {};
for (const s of findWiiScripts(zone)) {
  const m = s.name.match(/^aitype\/(.+)\.gsc$/); if (!m) continue;
  const src = s.source, num = re => { const x = src.match(re); return x ? Number(x[1]) : null; }, str = re => src.match(re)?.[1] ?? null;
  aitypes['actor_' + m[1]] = { team: str(/self\.team\s*=\s*"(\w+)"/), type: str(/self\.type\s*=\s*"(\w+)"/), accuracy: num(/self\.accuracy\s*=\s*([\d.]+)/), health: num(/self\.health\s*=\s*(\d+)/),
    weapon: str(/self\.weapon\s*=\s*"([\w]*)"/), grenadeAmmo: num(/self\.grenadeAmmo\s*=\s*(\d+)/), sha256: s.sha256 };
}
const lower = Object.fromEntries(Object.entries(aitypes).map(([k, v]) => [k.toLowerCase(), v]));
const teamOf = cls => { const t = lower[cls.toLowerCase()]?.team; if (t) return t === 'axis' || t === 'team3' ? 'axis' : 'allies'; return /_e_/i.test(cls) ? 'axis' : 'allies'; };
const pick = (e, keys) => Object.fromEntries(keys.filter(k => e[k] !== undefined).map(k => [k, /^-?[\d.]+$/.test(e[k]) ? Number(e[k]) : e[k]]));
const SPAWNER_KEYS = ['targetname', 'target', 'count', 'spawnflags', 'script_noteworthy', 'script_forcecolor', 'script_forcespawn', 'script_killspawner', 'script_playerseek', 'script_forcegoal', 'script_goalvolume', 'script_flag_wait', 'script_delay', 'script_startinghealth', 'script_ignoreme', 'script_ignoreall', 'script_friendname', 'script_fallback', 'script_fallback_group', 'script_animname', 'script_aigroup'];
const spawners = entities.map((e, i) => ({ e, i })).filter(({ e }) => e.classname.startsWith('actor_')).map(({ e, i }) => ({ index: i, classname: e.classname, team: teamOf(e.classname), origin: vec(e.origin), angles: vec(e.angles),
  spawner: ((Number(e.spawnflags ?? 0)) & 1) === 1, ...pick(e, SPAWNER_KEYS) }));
for (const s of spawners) if (lower[s.classname.toLowerCase()]) aitypes[s.classname] ??= lower[s.classname.toLowerCase()];
const TRIGGER_KEYS = ['targetname', 'target', 'spawnflags', 'script_noteworthy', 'script_color_allies', 'script_color_axis', 'script_flag', 'script_flag_set', 'script_flag_wait', 'script_killspawner', 'script_delay', 'script_area', 'script_fallback', 'script_percent', 'script_ignoreall', 'radius', 'height', 'model'];
const triggers = entities.map((e, i) => ({ e, i })).filter(({ e }) => /^trigger_/.test(e.classname)).map(({ e, i }) => {
  const t = { index: i, classname: e.classname, origin: vec(e.origin), ...pick(e, TRIGGER_KEYS), shape: e.classname === 'trigger_radius' ? 'radius' : 'brush' };
  const m = /^\*(\d+)$/.exec(e.model ?? ''); if (m && brushModels[Number(m[1])]) { const b = brushModels[Number(m[1])]; t.mins = b.mins.map((v, k) => Math.round(v + t.origin[k])); t.maxs = b.maxs.map((v, k) => Math.round(v + t.origin[k])); t.center = t.mins.map((v, k) => Math.round((v + t.maxs[k]) / 2)); }
  if (t.script_flag_set && !t.script_flag) t.script_flag = t.script_flag_set; // T5 sets flags with script_flag_set as well
  return t; });
const volumes = entities.map((e, index) => ({ e, index })).filter(({ e }) => e.classname === 'info_volume').map(({ e, index }) => ({ index, targetname: e.targetname ?? null, model: e.model ?? null, origin: vec(e.origin), script_goalvolume: e.script_goalvolume ?? null }));
const playerStart = entities.find(e => e.classname === 'info_player_start');
const pack = { schemaVersion: 1, status: 'original-bo-campaign-pack', level, game: 'SC7E52',
  source: { zone: `${level}.ff`, zoneSha256: sha(ff), mapEnts: `${level}.pak entity text`, mapEntsSha256: sha(entsBytes), pathData: 'GameWorldSp PathData (readNativePathData)', cmodelStride: report.cmodelStride ?? null },
  playerStart: playerStart ? { origin: vec(playerStart.origin), angles: vec(playerStart.angles) } : null,
  paths: { count: nodes.length, links: nodes.reduce((n, x) => n + x.links.length, 0), negotiation, nodes }, aitypes, spawners, triggers, volumes,
  pending: [], gameplayReady: false };
await writeFile(new URL(`build/ai-campaign-pack-${level}.json`, root), JSON.stringify(pack) + '\n');
console.log(JSON.stringify({ level, nodes: nodes.length, links: pack.paths.links, negotiation, worst, cmodelStride: report.cmodelStride ?? null, brushBounds: triggers.filter(t => t.mins).length + '/' + triggers.filter(t => t.shape === 'brush').length,
  spawners: spawners.length, axis: spawners.filter(s => s.team === 'axis').length, allies: spawners.filter(s => s.team === 'allies').length, triggers: triggers.length, colorTriggers: triggers.filter(t => t.script_color_allies || t.script_color_axis).length, flagTriggers: triggers.filter(t => t.script_flag).length, aitypes: Object.keys(aitypes).length, playerStart: pack.playerStart }));
