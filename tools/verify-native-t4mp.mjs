import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { probeT4mpZones, T4MP_ZONE_CHAIN, t4mpRuntimeDirectory } from './probe-t4mp-zones.mjs';
import { readNativeWorldT4 } from '../web/runtime/native-world-t4.mjs';
import { t4mpZoneId, t4mpStreamId } from '../web/runtime/native-t4mp-routes.mjs';
export { t4mpZoneId, t4mpStreamId };

// Verification record for the World at War multiplayer (T4 MP) native DB
// subset only: build/native-t4mp-status.json. Hashes the subset WASM, loader
// sources, profile and growth list, then loads each map's original zone chain
// through the MP REL's own loader, WaW's CM_LoadMap and the GfxWorld (resident
// surfaces plus any loose .sgm cells). Runs after every database-t4mp rebuild.
//   node tools/verify-native-t4mp.mjs [mp_asylum ...]
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/RVYE52/DATA/', root), runtimeDirectory=t4mpRuntimeDirectory();
const sha = b => createHash('sha256').update(b).digest('hex');
const HASHED = ['web/runtime/native-database-core.mjs', 'web/runtime/native-world.mjs', 'web/runtime/native-collision-core.mjs', 'web/runtime/native-map-ents.mjs', 'web/runtime/native-world-t4.mjs', 'web/runtime/gx-texture.mjs',
  `.runtime/${runtimeDirectory}/database-t4mp-subset.wasm`, `.runtime/${runtimeDirectory}/database-t4mp-subset.mjs`, 'build/native-t4mp-profile.json', 'build/database-t4mp-subset-growth.json', 'build/t4mp-rel-address-map.json',
  'tools/probe-t4mp-zones.mjs', 'tools/build-t4mp-database.mjs', 'tools/verify-native-t4mp.mjs', 'runtime/recomp/subset_chassis.c'];
const previous = await readFile(new URL('build/native-t4mp-status.json', root), 'utf8').then(JSON.parse).catch(() => ({ maps: {} }));
const maps = [...new Set(['mp_asylum', ...Object.keys(previous.maps ?? {}), ...process.argv.slice(2).filter(a => /^mp_[a-z0-9_]+$/.test(a))])];
const sources = {};
for (const path of HASHED) sources[path] = sha(await readFile(new URL(path, root)).catch(() => Buffer.alloc(0)));
async function descriptor(id, url) { const bytes = await readFile(url); return { id, route: `/api/slice/files/${id}`, bytes: bytes.length, sha256: sha(bytes) }; }
const results = {};
for (const map of maps) {
  const report = await probeT4mpZones(map);
  let world = null;
  try {
    if (report.status === 'zones-loaded') {
      const folder = new URL(`files/${map}/`, host), files = (await readdir(folder).catch(() => [])).filter(f => f.endsWith('.sgm')).sort(), cells = [], streams = [];
      for (const f of files) { const payload = await readFile(new URL(f, folder)); cells.push({ name: f, payload }); streams.push({ name: f, ...await descriptor(t4mpStreamId(map, f), new URL(f, folder)) }); }
      const asset = report.db.findAsset(17, `maps/mp/${map}.d3dbsp`);
      if (asset) {
        const w = readNativeWorldT4(report.db.memory, asset.address, { streamCells: cells, tolerant: true });
        world = { name: w.name, surfaceCount: w.surfaceCount, complete: w.complete, triangles: w.surfaces.reduce((n, s) => n + s.triangleCount, 0), materials: w.materials.length, images: w.images.length, brushModels: w.brushModels.length,
          undecodedImages: w.materials.flatMap(m => m.textures).filter(t => t.imageError).length, streamCells: w.streamCells, emptySurfaceIds: w.emptySurfaceIds, pendingStreamIds: w.pendingStreamIds.slice(0, 32), pendingStreams: w.pendingStreamIds.length, streams };
      }
    }
  } finally { report.db.dispose(); }
  const chain = T4MP_ZONE_CHAIN(map), zones = [];
  for (const [i, z] of report.loaded.entries()) zones.push({ ...await descriptor(t4mpZoneId(chain[i]), new URL(`files/${chain[i]}.ff`, host)), file: `${chain[i]}.ff`, zone: z.zone, assets: z.assets, dvdReads: z.dvdReads });
  const c = report.collision;
  const collision = c ? { name: c.name, checksum: c.checksum, subModels: c.subModels, entities: c.entities, spawn: c.spawn, spawnClass: c.spawnClass, hull: { fraction: c.hull.fraction, normal: c.hull.normal, startSolid: c.hull.startSolid }, point: c.point && { fraction: c.point.fraction, normal: c.point.normal, startSolid: c.point.startSolid }, model: c.model && { fraction: c.model.fraction, startSolid: c.model.startSolid }, addresses: 'profile.collision' } : null;
  const mapEnts = report.status === 'zones-loaded' ? { ...await descriptor(`waw-mp-${map.replace(/_/g, '-')}-mapents`, new URL(`files/${map}/${map}.mapEnts`, host)), name: `maps/mp/${map}.d3dbsp`, entities: c?.entities ?? null } : null;
  results[map] = { status: report.status, zones, collision, mapEnts, world, ...(report.status === 'zones-loaded' ? {} : { stoppedIn: report.zone, message: report.message, pc: report.pc, missing: report.missing, nativeError: report.nativeError ?? null }), verifiedAt: new Date().toISOString(), gameplayReady: false };
  console.log(`${map}: ${report.status}${report.zone ? ' in ' + report.zone : ''} (${report.loaded.length} zone(s) loaded)${report.message ? ' - ' + report.message : ''}`);
}
const wasmDir = new URL(`.runtime/${runtimeDirectory}/`, root);
const executable = { dol: await descriptor('waw-dol', new URL('sys/main.dol', host)), rel: await descriptor('waw-mp-rel', new URL('files/cod5mp_revf_rel.rel', host)), fst: await descriptor('waw-fst', new URL('sys/fst.bin', host)),
  module: await descriptor('database-t4mp-subset-module', new URL('database-t4mp-subset.mjs', wasmDir)), wasm: await descriptor('database-t4mp-subset-wasm', new URL('database-t4mp-subset.wasm', wasmDir)) };
const profile = JSON.parse(await readFile(new URL('build/native-t4mp-profile.json', root), 'utf8'));
await writeFile(new URL('build/native-t4mp-status.json', root), JSON.stringify({ schemaVersion: 1, subset: 'database-t4mp', disc: 'RVYE52', rel: 'cod5mp_revf_rel.rel', sources, executable, profile, maps: results, gameplayReady: false }, null, 2) + '\n');
