import { readFile, writeFile } from 'node:fs/promises';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { createNativeCollision } from '../web/runtime/native-collision.mjs';

// Which original path links each closed blocker cuts. Every door piece
// (build/kino-map.json doors) and the stage curtain clip is swept with the
// original CM_TransformedBoxTrace along each nearby link at its closed pose;
// a link is blocked while the blocker's flag is unset. Doors open with their
// trigger script_flag (zone flags), electric doors and the curtain clip
// (zombie_theater_movie_screen.gsc) with power_on.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const map = JSON.parse(await readFile(new URL('build/kino-map.json', root), 'utf8'));
const paths = JSON.parse(await readFile(new URL('build/kino-paths.json', root), 'utf8'));
const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });

const blockers = [];
for (const d of map.doors) {
  const electric = d.triggers.some(t => t.kind === 'electric_door'), flags = electric ? ['power_on'] : [...new Set(d.triggers.flatMap(t => t.flags))];
  blockers.push({ id: 'door:' + d.target, kind: 'door', flags, pieces: d.pieces.map(p => ({ model: p.model, origin: p.origin, angles: p.angles })) });
}
const curtains = map.brushEntities.filter(e => e.targetname === 'theater_curtains_clip');
if (curtains.length) blockers.push({ id: 'curtains', kind: 'clip', flags: ['power_on'], pieces: curtains.map(e => ({ model: e.model, origin: e.origin, angles: e.angles })) });

const HEIGHTS = [18, 40, 64], PAD = 96;
let traces = 0; const nodeGround = [];
try {
  db.installFileTable(fst);
  for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
  const collision = createNativeCollision(db); collision.loadMap();
  const world = db.findAsset(17, 'maps/zombie_theater.d3dbsp');
  const dv = (a, n) => { const b = db.memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  const head = dv(world.address, 472), count = head.getUint32(464), mv = dv(head.getUint32(468), count * 56);
  const bounds = m => ({ mins: [0, 1, 2].map(i => mv.getFloat32(m * 56 + 24 + i * 4)), maxs: [0, 1, 2].map(i => mv.getFloat32(m * 56 + 36 + i * 4)) });
  // Undirected links (each pair once), excluding negotiation traversals.
  const pairs = [];
  paths.nodes.forEach((n, a) => { for (const [b, , neg] of n.links) if (a < b && !neg) pairs.push([a, b]); });
  for (const blocker of blockers) {
    const cut = new Set();
    for (const piece of blocker.pieces) {
      const b = bounds(piece.model), r = Math.max(...b.mins.map(Math.abs), ...b.maxs.map(Math.abs)) || 256; // rotation-safe radius
      const lo = piece.origin.map(v => v - r - PAD), hi = piece.origin.map(v => v + r + PAD);
      for (const [a, c] of pairs) {
        const p = paths.nodes[a].origin, q = paths.nodes[c].origin;
        if ([0, 1, 2].some(i => Math.max(p[i], q[i]) < lo[i] || Math.min(p[i], q[i]) > hi[i])) continue;
        for (const h of HEIGHTS) {
          traces++;
          const t = collision.traceModel({ model: piece.model, start: [p[0], p[1], p[2] + h], end: [q[0], q[1], q[2] + h], mask: 0xffffffff, origin: piece.origin, angles: piece.angles });
          if (t.fraction < 1 || t.startSolid) { cut.add(a + ':' + c); break; }
        }
      }
    }
    blocker.links = [...cut].map(k => k.split(':').map(Number));
    delete blocker.pieces;
  }
  // The compiled nodes keep their MapEnts origins (placed above the floor);
  // drop each to the world floor below it for actor movement heights.
  for (const n of paths.nodes) {
    traces++;
    const t = collision.trace({ start: [n.origin[0], n.origin[1], n.origin[2] + 8], end: [n.origin[0], n.origin[1], n.origin[2] - 200], mask: 1 });
    nodeGround.push(t.startSolid || t.fraction >= 1 ? n.origin[2] : Math.round((n.origin[2] + 8 - 208 * t.fraction) * 100) / 100);
  }
} finally { db.dispose(); }

const report = { schemaVersion: 1, status: 'original-kino-path-blockers', method: 'CM_TransformedBoxTrace point sweeps at node +18/+40/+64 along each non-negotiation link, blocker at its closed MapEnts pose', blockers, nodeGround, gameplayReady: false };
await writeFile(new URL('build/ai-kino-blockers.json', root), JSON.stringify(report) + '\n');
console.log(JSON.stringify({ traces, dropped: nodeGround.filter((z, i) => paths.nodes[i].origin[2] - z > 2).length, maxDrop: Math.max(...nodeGround.map((z, i) => paths.nodes[i].origin[2] - z)), blockers: blockers.map(b => `${b.id}[${b.flags}]:${b.links.length}`) }));
