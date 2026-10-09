import { readFile } from 'node:fs/promises';
import { probeT4Zones } from './probe-t4-zones.mjs';
import { readNativeMapEntsHeader, parseEntityString } from '../web/runtime/native-map-ents.mjs';

// Cross-checks a campaign pack (build/ai-campaign-pack-<level>.json) against
// the level loaded through WaW's own zone loader: the MapEnts entity list
// (trigger and spawner indices, node origins in entity order) must match the
// pack exactly, since the AI keys triggers by entity index.
//   node tools/ai-check-waw-pack.mjs mak
const root = new URL('../', import.meta.url), level = process.argv[2] ?? 'mak';
const pack = JSON.parse(await readFile(new URL(`build/ai-campaign-pack-${level}.json`, root), 'utf8'));
const report = await probeT4Zones(level);
if (report.status !== 'zones-loaded') { report.db?.dispose(); throw new Error(`${level}: ${report.status} ${report.message ?? ''}`); }
const db = report.db, name = `maps/${level}.d3dbsp`;
try {
  // MapEnts asset type differs per title: find the one whose header parses to an entity string.
  let entities = null, type = null;
  for (let t = 0; t < 40 && !entities; t++) {
    const asset = db.findAsset(t, name); if (!asset) continue;
    try {
      const h = readNativeMapEntsHeader(db.memory, asset.address);
      if (!h.entityStringAddress || h.numEntityChars < 100 || h.numEntityChars > 8e6) continue;
      const text = new TextDecoder('latin1').decode(db.memory.view(h.entityStringAddress, h.numEntityChars)).replace(/\0+$/, '');
      if (!text.includes('"classname"')) continue;
      entities = parseEntityString(text); type = t;
    } catch {}
  }
  if (!entities) throw new Error(`${name}: no MapEnts asset found.`);
  const mismatch = [];
  for (const t of pack.triggers) { const e = entities[t.index]; if (!e || e.classname !== t.classname || e.origin && Math.hypot(...e.origin.trim().split(/\s+/).map(Number).map((v, i) => v - t.origin[i])) > .5) mismatch.push(['trigger', t.index, t.classname, e?.classname]); }
  for (const s of pack.spawners) { const e = entities[s.index]; if (!e || e.classname !== s.classname) mismatch.push(['spawner', s.index, s.classname, e?.classname]); }
  const nodeEnts = entities.filter(e => e.classname?.startsWith('node_'));
  let worst = 0; pack.paths.nodes.forEach((n, i) => { const e = nodeEnts[i]; if (!e) { worst = Infinity; return; } worst = Math.max(worst, Math.hypot(...e.origin.trim().split(/\s+/).map(Number).map((v, k) => v - n.origin[k]))); });
  console.log(JSON.stringify({ level, mapEntsType: type, entities: entities.length, triggers: pack.triggers.length, spawners: pack.spawners.length, nodes: [pack.paths.count, nodeEnts.length], worstNodeOrigin: worst, mismatches: mismatch.length, first: mismatch.slice(0, 5) }));
} finally { db.dispose(); }
