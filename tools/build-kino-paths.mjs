import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { readNativePathData } from '../web/runtime/native-paths.mjs';
import { parseEntityString } from '../web/runtime/native-map-ents.mjs';

// Kino's compiled AI path graph (GameWorldSp PathData) joined to the MapEnts
// node entities by index: every node origin must match its entity. Output
// holds positions, links and node keys (animscript for traversals) only.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const hash = b => createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
let data;
try {
  db.installFileTable(fst);
  for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
  const world = db.findAsset(14, 'maps/zombie_theater.d3dbsp');
  if (!world) throw new Error('Original Kino GameWorldSp is absent.');
  data = readNativePathData(db.memory, world.address);
} finally { db.dispose(); }
const pak = await readFile(new URL('files/zombie_theater.pak', host)), s = manifest.mapEnts.stream, entsBytes = pak.subarray(s.offset, s.offset + s.size);
if (hash(entsBytes) !== s.sha256) throw new Error('MapEnts stream differs from verification.');
const nodeEnts = parseEntityString(new TextDecoder('latin1').decode(entsBytes)).filter(e => e.classname.startsWith('node_'));
if (nodeEnts.length !== data.count) throw new Error(`Path node count ${data.count} differs from ${nodeEnts.length} MapEnts nodes.`);
let worst = 0, asymmetric = 0, negotiation = 0;
const nodes = data.nodes.map((n, i) => {
  const e = nodeEnts[i], o = e.origin.trim().split(/\s+/).map(Number), d = Math.hypot(...o.map((v, k) => v - n.origin[k]));
  worst = Math.max(worst, d);
  if (d > 1) throw new Error(`Path node ${i} origin differs from its MapEnts entity by ${d}.`);
  for (const l of n.links) { if (!data.nodes[l.to].links.some(b => b.to === i)) asymmetric++; if (l.negotiation) negotiation++; }
  return { origin: n.origin.map(v => Math.round(v * 1000) / 1000), angle: n.angle, classname: e.classname, targetname: e.targetname ?? null, target: e.target ?? null, animscript: e.animscript ?? null,
    links: n.links.map(l => [l.to, Math.round(l.dist * 100) / 100, l.negotiation ? 1 : 0]) };
});
const report = { schemaVersion: 1, status: 'original-kino-path-graph', source: { asset: 'GameWorldSp maps/zombie_theater.d3dbsp (type 14)', mapEnts: s.sha256 },
  count: nodes.length, links: nodes.reduce((n, x) => n + x.links.length, 0), negotiationLinks: negotiation, asymmetricLinks: asymmetric, maxOriginError: worst, nodes, gameplayReady: false };
await writeFile(new URL('build/kino-paths.json', root), JSON.stringify(report) + '\n');
console.log(JSON.stringify({ nodes: report.count, links: report.links, negotiationLinks: negotiation, asymmetric, maxOriginError: worst }));
