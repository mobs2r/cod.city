import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { parseEntityString } from '../web/runtime/native-map-ents.mjs';
import { findWiiScripts } from './kino-dependencies.mjs';

// World at War (Wii) campaign pack for web/game/ai/campaign-ai.mjs:
//  - the level's compiled AI path graph, read from the inline GameWorldSp
//    PathData in <level>.ff: the pathnode_t array (128 bytes, origin +20,
//    u16 totalLinkCount +62, inline Links* +64) is located by the MapEnts node
//    origins (every node must match), and the pathlink_t arrays (12 bytes:
//    fDist, u16 nodeNum, u8 disconnectCount, u8 negotiationLink) follow the
//    array in node order; every link distance is checked against the origins
//    (negotiation links carry their traversal cost instead);
//  - MapEnts (<level>/<level>.mapEnts): spawners (actor_*), triggers, color
//    chains (script_color_allies/axis), goal volumes, flags;
//  - the level's aitype scripts (accuracy, health, weapons, grenades,
//    engagement distances).
//   node tools/ai-build-waw-campaign-pack.mjs mak
const root = new URL('../', import.meta.url), level = process.argv[2] ?? 'mak';
const host = new URL('.runtime/host/RVYE52/DATA/files/', root), sha = b => createHash('sha256').update(b).digest('hex');
const vec = s => (s ?? '0 0 0').trim().split(/\s+/).map(Number);
const ffBytes = await readFile(new URL(`${level}.ff`, host)), entsText = await readFile(new URL(`${level}/${level}.mapEnts`, host), 'latin1');
let zone = null; for (let o = 8; o < 48 && !zone; o++) { try { zone = inflateSync(ffBytes.subarray(o)); } catch {} }
if (!zone) throw new Error(`${level}.ff has no zlib payload.`);
const entities = parseEntityString(entsText);
const nodeEnts = entities.filter(e => e.classname.startsWith('node_'));

// PathData: find the node array by node 0's origin, verify every node.
const STRIDE = 128, LINK = 12;
const key = Buffer.alloc(12); vec(nodeEnts[0].origin).forEach((v, i) => key.writeFloatBE(v, i * 4));
let start = -1;
for (let at = zone.indexOf(key); at >= 0 && start < 0; at = zone.indexOf(key, at + 1)) {
  const base = at - 20;
  if (nodeEnts.every((e, k) => vec(e.origin).every((v, j) => Math.abs(zone.readFloatBE(base + k * STRIDE + 20 + j * 4) - v) < .01))) start = base;
}
if (start < 0) throw new Error(`${level}: compiled node array not found.`);
const N = nodeEnts.length, origin = k => [0, 1, 2].map(j => zone.readFloatBE(start + k * STRIDE + 20 + j * 4));
let p = start + N * STRIDE, checked = 0, negotiation = 0;
const nodes = nodeEnts.map((e, k) => {
  const count = zone.readUInt16BE(start + k * STRIDE + 62), ptr = zone.readUInt32BE(start + k * STRIDE + 64), links = [];
  if (ptr === 0xffffffff) for (let l = 0; l < count; l++, p += LINK) {
    const dist = zone.readFloatBE(p), to = zone.readUInt16BE(p + 4), neg = zone[p + 7] !== 0;
    if (to >= N) throw new Error(`${level}: link ${k}->${to} out of range.`);
    // fDist is the 3D or the 2D node distance; negotiation links carry their cost.
    const a = origin(k), b = origin(to), d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), flat = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (neg) negotiation++; else if (Math.abs(d - dist) > 1 && Math.abs(flat - dist) > 1) throw new Error(`${level}: link ${k}->${to} distance ${dist} differs from ${d}.`);
    checked++; links.push([to, Math.round(dist * 100) / 100, neg ? 1 : 0]);
  } else if (count) throw new Error(`${level}: node ${k} has ${count} links and no inline array.`);
  return { origin: origin(k).map(v => Math.round(v * 1000) / 1000), angle: Number(vec(e.angles ?? '0 0 0')[1]), classname: e.classname, targetname: e.targetname ?? null, target: e.target ?? null, animscript: e.animscript ?? null,
    colorAllies: e.script_color_allies ?? null, colorAxis: e.script_color_axis ?? null, noteworthy: e.script_noteworthy ?? null, radius: e.radius ? Number(e.radius) : null,
    fallback: e.script_fallback !== undefined ? Number(e.script_fallback) : null, links };
});

// aitype scripts in the level zone: actor_<aitype> -> stats.
const aitypes = {};
for (const s of findWiiScripts(zone)) {
  const m = s.name.match(/^aitype\/(.+)\.gsc$/); if (!m) continue;
  const src = s.source, num = re => { const x = src.match(re); return x ? Number(x[1]) : null; }, str = re => src.match(re)?.[1] ?? null;
  const emin = src.match(/setEngagementMinDist\(\s*([\d.]+),\s*([\d.]+)\s*\)/), emax = src.match(/setEngagementMaxDist\(\s*([\d.]+),\s*([\d.]+)\s*\)/);
  aitypes['actor_' + m[1]] = { team: str(/self\.team\s*=\s*"(\w+)"/), type: str(/self\.type\s*=\s*"(\w+)"/), accuracy: num(/self\.accuracy\s*=\s*([\d.]+)/), health: num(/self\.health\s*=\s*(\d+)/),
    weapon: str(/self\.weapon\s*=\s*"([\w]*)"/), sidearm: str(/self\.sidearm\s*=\s*"([\w]*)"/), grenadeWeapon: str(/self\.grenadeWeapon\s*=\s*"([\w]*)"/), grenadeAmmo: num(/self\.grenadeAmmo\s*=\s*(\d+)/),
    engagementMin: emin ? [Number(emin[1]), Number(emin[2])] : null, engagementMax: emax ? [Number(emax[1]), Number(emax[2])] : null, sha256: s.sha256 };
}
const pick = (e, keys) => Object.fromEntries(keys.filter(k => e[k] !== undefined).map(k => [k, /^-?[\d.]+$/.test(e[k]) ? Number(e[k]) : e[k]]));
const SPAWNER_KEYS = ['targetname', 'target', 'count', 'spawnflags', 'script_noteworthy', 'script_forcecolor', 'script_forcespawn', 'script_killspawner', 'script_playerseek', 'script_forcegoal', 'script_goalvolume', 'script_banzai_spawn', 'script_flag_wait', 'script_delay', 'script_threatbiasgroup', 'script_startinghealth', 'script_grenades', 'script_ignoreme', 'script_ignoreall', 'script_friendname', 'script_fallback', 'script_fallback_group', 'script_animname', 'script_noenemyinfo'];
const spawners = entities.map((e, i) => ({ e, i })).filter(({ e }) => e.classname.startsWith('actor_')).map(({ e, i }) => ({ index: i, classname: e.classname, team: e.classname.startsWith('actor_axis') ? 'axis' : 'allies', origin: vec(e.origin), angles: vec(e.angles),
  spawner: ((Number(e.spawnflags ?? 0)) & 1) === 1, ...pick(e, SPAWNER_KEYS) }));
const TRIGGER_KEYS = ['targetname', 'target', 'spawnflags', 'script_noteworthy', 'script_color_allies', 'script_color_axis', 'script_flag', 'script_flag_wait', 'script_killspawner', 'script_noteworthy', 'script_delay', 'script_area', 'script_fallback', 'script_fallback_group', 'script_percent', 'script_ignoreall', 'radius', 'height', 'model'];
const triggers = entities.map((e, i) => ({ e, i })).filter(({ e }) => /^trigger_/.test(e.classname)).map(({ e, i }) => ({ index: i, classname: e.classname, origin: vec(e.origin), ...pick(e, TRIGGER_KEYS),
  shape: e.classname === 'trigger_radius' ? 'radius' : 'brush' }));
const volumes = entities.map((e, index) => ({ e, index })).filter(({ e }) => e.classname === 'info_volume').map(({ e, index }) => ({ index, targetname: e.targetname ?? null, model: e.model ?? null, origin: vec(e.origin), script_goalvolume: e.script_goalvolume ?? null }));
const playerStart = entities.find(e => e.classname === 'info_player_start');
const pack = { schemaVersion: 1, status: 'original-waw-campaign-pack', level, game: 'RVYE52',
  source: { zone: `${level}.ff`, zoneSha256: sha(ffBytes), mapEnts: `${level}/${level}.mapEnts`, mapEntsSha256: sha(Buffer.from(entsText, 'latin1')), pathData: 'inline GameWorldSp PathData (pathnode_t 128 B, pathlink_t 12 B)' },
  playerStart: playerStart ? { origin: vec(playerStart.origin), angles: vec(playerStart.angles) } : null,
  paths: { count: N, links: checked, negotiation, nodes }, aitypes, spawners, triggers, volumes,
  pending: ['brush trigger / goal volume bounds need the WaW (T4) clip map; until then brush triggers fire by their color/target chain from script or the nearest nodes'], gameplayReady: false };
await writeFile(new URL(`build/ai-campaign-pack-${level}.json`, root), JSON.stringify(pack) + '\n');
console.log(JSON.stringify({ level, nodes: N, links: checked, negotiation, cover: nodes.filter(n => /cover|concealment/.test(n.classname)).length, colorNodes: nodes.filter(n => n.colorAllies).length,
  spawners: spawners.length, axis: spawners.filter(s => s.team === 'axis').length, allies: spawners.filter(s => s.team === 'allies').length, triggers: triggers.length, radiusTriggers: triggers.filter(t => t.shape === 'radius').length, aitypes: Object.keys(aitypes).length }));
