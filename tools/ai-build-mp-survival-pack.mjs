import { writeFile } from 'node:fs/promises';
import { probeMpWorld } from './probe-mp-world.mjs';
import { readNativePathData } from '../web/runtime/native-paths.mjs';
import { originalMultiplayerSpawns } from '../web/runtime/native-mp-ents.mjs';

// Survival/DiRECTOR pack for a Black Ops multiplayer map (stand-ins until MP3
// Underground loads): the map's own compiled AI path graph (GameWorldMp,
// asset 15, PathData at +4 like Kino's GameWorldSp; Combat Training bots use
// it), joined to the MapEnts node_* entities by index (origins must match),
// node floor heights from the original CM_BoxTrace, and the original free-for-all
// respawn points as enemy spawns.
//   node tools/ai-build-mp-survival-pack.mjs mp_nuked
const root = new URL('../', import.meta.url), map = process.argv[2] ?? 'mp_nuked';
const { world, entities, db, collision } = await probeMpWorld(map);
let pack;
try {
  const asset = db.findAsset(15, `maps/mp/${map}.d3dbsp`);
  if (!asset) throw new Error(`${map}: GameWorldMp is absent.`);
  const data = readNativePathData(db.memory, asset.address);
  const nodeEnts = entities.filter(e => e.classname?.startsWith('node_'));
  if (nodeEnts.length !== data.count) throw new Error(`${map}: ${data.count} compiled nodes vs ${nodeEnts.length} MapEnts nodes.`);
  let worst = 0;
  const nodes = data.nodes.map((n, i) => {
    const e = nodeEnts[i], o = e.origin.trim().split(/\s+/).map(Number), d = Math.hypot(...o.map((v, k) => v - n.origin[k])); worst = Math.max(worst, d);
    if (d > 1) throw new Error(`${map}: node ${i} differs from its MapEnts entity by ${d}.`);
    return { origin: n.origin.map(v => Math.round(v * 1000) / 1000), angle: n.angle, classname: e.classname, targetname: e.targetname ?? null, target: e.target ?? null, animscript: e.animscript ?? null, links: n.links.map(l => [l.to, Math.round(l.dist * 100) / 100, l.negotiation ? 1 : 0]) };
  });
  const nodeGround = nodes.map(n => { const t = collision.trace({ start: [n.origin[0], n.origin[1], n.origin[2] + 8], end: [n.origin[0], n.origin[1], n.origin[2] - 200], mask: 1 }); return t.startSolid || t.fraction >= 1 ? n.origin[2] : Math.round((n.origin[2] + 8 - 208 * t.fraction) * 100) / 100; });
  const spawns = originalMultiplayerSpawns(entities, 'ffa').respawn.map(s => ({ origin: s.origin, angles: s.angles }));
  pack = { schemaVersion: 1, status: 'survival-pack', map, standIn: true, note: 'Black Ops multiplayer map stand-in until MW3 Underground loads.', waves: 'sp/survival_waves.csv',
    paths: { count: nodes.length, links: nodes.reduce((n, x) => n + x.links.length, 0), maxOriginError: worst, nodes }, nodeGround, spawns, blockers: null, sources: null,
    source: { pathData: `GameWorldMp maps/mp/${map}.d3dbsp (type 15)`, spawns: 'mp_dm_spawn (originalMultiplayerSpawns ffa)' }, gameplayReady: false };
} finally { db.dispose(); }
await writeFile(new URL(`build/ai-survival-pack-${map}.json`, root), JSON.stringify(pack) + '\n');
console.log(JSON.stringify({ map, nodes: pack.paths.count, links: pack.paths.links, negotiation: pack.paths.nodes.filter(n => n.classname === 'node_negotiation_begin').length, spawns: pack.spawns.length, maxOriginError: pack.paths.maxOriginError }));
