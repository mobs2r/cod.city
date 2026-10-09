import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { probeT4Zones, T4_ZONE_CHAIN } from './probe-t4-zones.mjs';
import { readNativeCharacterModel, T4_XMODEL_LAYOUT } from '../web/runtime/native-xmodel.mjs';
import { createNativeMaterialReader, T4_MATERIAL_LAYOUT } from '../web/runtime/native-world.mjs';
import { readT4ActorData } from '../web/runtime/native-t4-actors.mjs';
import { readNativeWorldT4, t4StreamRouteId } from '../web/runtime/native-world-t4.mjs';
import { readdir } from 'node:fs/promises';

// WaW Makin bodies for world.infantry.spawn (US Raiders, Imperial Japanese
// infantry): resident skinned/rigid geometry read with the T4 layouts.
export const T4_BODIES = Object.freeze({ mak: Object.freeze(['charw_usa_raider_1', 'charw_usa_raider_2', 'charw_usa_raider_3', 'charw_usa_raider_4', 'charw_usa_raider_sullivan', 'charw_usa_raider_roebuck',
  'charw_jap_impinf_body5_1', 'charw_jap_impinf_body5_2', 'charw_jap_impinf_body5_3']) });
export function readT4Body(db, zone, name) {
  const asset = db.zoneAssets(zone, 5).find(a => a.name === name);
  if (!asset) throw new Error(`WaW body ${name} is absent.`);
  const materials = createNativeMaterialReader(db.memory, { tolerant: true, layout: T4_MATERIAL_LAYOUT });
  const model = readNativeCharacterModel(db.memory, asset.address, { layout: T4_XMODEL_LAYOUT, material: a => materials.material(a) });
  return { model, materials, actor: readT4ActorData(db.memory, asset.address, model) };
}

// Verification record for the World at War (T4) native DB subset only:
// build/native-t4-status.json. Hashes the subset WASM, loader sources,
// profile and growth list, then loads each requested level's original zone
// chain through WaW's own loader. Runs after every database-t4 rebuild.
//   node tools/verify-native-t4.mjs [mak pel1 ...]
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/RVYE52/DATA/', root);
const sha = b => createHash('sha256').update(b).digest('hex');
const HASHED = ['web/runtime/native-database-core.mjs', 'web/runtime/native-xmodel.mjs', 'web/runtime/native-world.mjs', 'web/runtime/native-t4-actors.mjs', 'web/runtime/native-collision-core.mjs', 'web/runtime/native-map-ents.mjs', 'web/runtime/native-world-t4.mjs', 'web/runtime/gx-texture.mjs', '.runtime/database-t4-subset-wasm/database-t4-subset.wasm', '.runtime/database-t4-subset-wasm/database-t4-subset.mjs', 'build/native-t4-profile.json', 'build/database-t4-subset-growth.json', 'build/t4-rel-address-map.json', 'tools/probe-t4-zones.mjs', 'tools/verify-native-t4.mjs', 'runtime/recomp/subset_chassis.c'];
const previous = await readFile(new URL('build/native-t4-status.json', root), 'utf8').then(JSON.parse).catch(() => ({ levels: {} }));
const levels = [...new Set(['mak', ...Object.keys(previous.levels ?? {}), ...process.argv.slice(2).filter(a => /^[a-z0-9]+$/.test(a))])];
const sources = {};
for (const path of HASHED) sources[path] = sha(await readFile(new URL(path, root)).catch(() => Buffer.alloc(0)));
async function descriptor(id, url) { const bytes = await readFile(url); return { id, route: `/api/slice/files/${id}`, bytes: bytes.length, sha256: sha(bytes) }; }
const results = {};
for (const level of levels) {
  const report = await probeT4Zones(level);
  const bodies = {};
  let world = null;
  try {
    // GfxWorld: resident surfaces plus every loose .sgm cell of the level folder.
    if (report.status === 'zones-loaded') {
      const folder = new URL(`files/${level}/`, host), files = (await readdir(folder)).filter(f => f.endsWith('.sgm')).sort(), cells = [], streams = [];
      for (const f of files) { const payload = await readFile(new URL(f, folder)); cells.push({ name: f, payload }); streams.push({ name: f, ...await descriptor(t4StreamRouteId(level, f), new URL(f, folder)) }); }
      const w = readNativeWorldT4(report.db.memory, report.db.findAsset(17, `maps/${level}.d3dbsp`).address, { streamCells: cells, tolerant: true });
      world = { name: w.name, surfaceCount: w.surfaceCount, complete: w.complete, triangles: w.surfaces.reduce((n, s) => n + s.triangleCount, 0), materials: w.materials.length, images: w.images.length, brushModels: w.brushModels.length,
        undecodedImages: w.materials.flatMap(m => m.textures).filter(t => t.imageError).length, streams };
    }
    if (report.status === 'zones-loaded') for (const name of T4_BODIES[level] ?? []) {
      const { model, materials, actor } = readT4Body(report.db, report.loaded.at(-1), name);
      bodies[name] = { numBones: model.numBones, numRootBones: model.numRootBones, namedBones: actor.bones.filter(b => !b.startsWith('#')).length, hitBoxes: actor.hitBoxes?.filter(Boolean).length ?? 0,
        partClasses: actor.partClassification ? [...new Set(actor.partClassification)].sort((a, b) => a - b) : [], head: actor.bones.includes('j_head'), surfaces: model.surfaces.map(s => ({ kind: s.kind, triangles: s.corners.length / 3, material: s.material?.name ?? null,
        colorMap: (() => { const t = s.material?.textures.find(x => x.nameHash === 2695565377 && x.imageId !== null); return t ? materials.images.get(t.imageId)?.name ?? null : null; })() })) };
    }
  } finally { report.db.dispose(); }
  const zones = [];
  for (const [i, z] of report.loaded.entries()) zones.push({ ...await descriptor(`waw-${T4_ZONE_CHAIN(level)[i].replace(/_/g, '-')}`, new URL(`files/${T4_ZONE_CHAIN(level)[i]}.ff`, host)), file: `${T4_ZONE_CHAIN(level)[i]}.ff`, zone: z.zone, assets: z.assets, dvdReads: z.dvdReads });
  const c = report.collision;
  const collision = c ? { name: c.name, checksum: c.checksum, subModels: c.subModels, entities: c.entities, playerStart: c.playerStart, hull: { fraction: c.hull.fraction, normal: c.hull.normal, startSolid: c.hull.startSolid }, model: c.model && { fraction: c.model.fraction, startSolid: c.model.startSolid }, addresses: 'T4_COLLISION_ADDRESSES' } : null;
  const mapEnts = report.status === 'zones-loaded' ? { ...await descriptor(`waw-${level}-mapents`, new URL(`files/${level}/${level}.mapEnts`, host)), name: `maps/${level}.d3dbsp`, entities: c?.entities ?? null } : null;
  results[level] = { status: report.status, zones, bodies, collision, mapEnts, world, ...(report.status === 'zones-loaded' ? {} : { stoppedIn: report.zone, message: report.message, pc: report.pc, missing: report.missing, nativeError: report.nativeError ?? null }), verifiedAt: new Date().toISOString(), gameplayReady: false };
  console.log(`${level}: ${report.status}${report.zone ? ' in ' + report.zone : ''} (${report.loaded.length} zone(s) loaded)${report.message ? ' - ' + report.message : ''}`);
}
// Executables the browser session fetches (server routes of the same ids).
const wasmDir = new URL('.runtime/database-t4-subset-wasm/', root);
const executable = { dol: await descriptor('waw-dol', new URL('sys/main.dol', host)), rel: await descriptor('waw-rel', new URL('files/cod5_revf_rel.rel', host)), fst: await descriptor('waw-fst', new URL('sys/fst.bin', host)),
  module: await descriptor('database-t4-subset-module', new URL('database-t4-subset.mjs', wasmDir)), wasm: await descriptor('database-t4-subset-wasm', new URL('database-t4-subset.wasm', wasmDir)) };
const profile = JSON.parse(await readFile(new URL('build/native-t4-profile.json', root), 'utf8'));
await writeFile(new URL('build/native-t4-status.json', root), JSON.stringify({ schemaVersion: 1, subset: 'database-t4', disc: 'RVYE52', rel: 'cod5_revf_rel.rel', sources, executable, profile, levels: results, gameplayReady: false }, null, 2) + '\n');
