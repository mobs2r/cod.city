import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';
import { createNativeDatabaseCore } from '../web/runtime/native-database-core.mjs';
import { createNativeCollisionCore, MP_COLLISION_ADDRESSES } from '../web/runtime/native-collision-core.mjs';
import { mpMap, mpZoneChain } from '../web/runtime/native-mp-maps.mjs';

// Child-process probe for the multiplayer DB subset: load a map's original
// zone chain through the multiplayer REL's own outer DB_LoadXZone. On a
// missing translated region, print it so tools/build-mp-database.mjs can
// grow the subset (the WASM module must be re-imported, hence a child).
// usage: node tools/probe-mp-zones.mjs <map> [--json out]
const root = new URL('../', import.meta.url);
const runtimeRoot = process.env.CODCITY_RUNTIME_ROOT
  ? pathToFileURL(resolve(process.env.CODCITY_RUNTIME_ROOT) + sep)
  : new URL('.runtime/', root);
const host = new URL('host/SC7E52/DATA/', runtimeRoot);
export const MP_ZONE_CHAIN = map => { const entry = mpMap(map); if (!entry) throw new Error(`Unknown multiplayer map ${map}.`); return mpZoneChain(entry).map(z => z.file.replace(/\.ff$/, '')); };

export async function probeMpZones(map, { factoryUrl = new URL('database-mp-subset-wasm/database-mp-subset.mjs', runtimeRoot), profile } = {}) {
  profile ??= JSON.parse(await readFile(new URL('build/native-mp-profile.json', root), 'utf8'));
  const { default: factory } = await import(factoryUrl.href);
  const runtime = await factory();
  const [dol, rel, fst] = await Promise.all([readFile(new URL('sys/main.dol', host)), readFile(new URL('files/wii_t5mp_revf_rel.rel', host)), readFile(new URL('sys/fst.bin', host))]);
  let dispatches = 0;
  const db = createNativeDatabaseCore(runtime, dol, rel, { profile, onDispatch() { dispatches++; } });
  const loaded = [], report = { map, profile: profile.id, loaded, gameplayReady: false };
  try {
    db.installFileTable(fst);
    for (const name of MP_ZONE_CHAIN(map)) {
      const before = dispatches;
      const result = db.loadOriginalZone(name, await readFile(new URL(`files/${name}.ff`, host)));
      loaded.push({ ...result, dispatches: dispatches - before });
    }
    report.status = 'zones-loaded';
    // Original CM_LoadMap + CM_BoxTrace on the map's clipMap (asset type 12).
    const clip = db.zoneAssets(loaded.at(-1), 12)[0];
    if (!clip) throw new Error(`${map} has no clipMap asset.`);
    const collision = createNativeCollisionCore(db, MP_COLLISION_ADDRESSES), info = collision.loadMap(clip.name);
    const floor = collision.trace({ start: [0, 0, 2000], end: [0, 0, -2000] });
    // Brush entities (script_brushmodel) clip through CM_TransformedBoxTrace.
    const sub = info.subModels > 1 ? collision.traceModel({ model: 1, start: [0, 0, 2000], end: [0, 0, -2000], mins: [-15, -15, 0], maxs: [15, 15, 70], origin: [0, 0, 0], angles: [0, 90, 0] }) : null;
    report.collision = { name: info.name, checksum: info.checksum, subModels: info.subModels, floor: { fraction: floor.fraction, normal: floor.normal, contents: floor.contents }, submodel1: sub && { fraction: sub.fraction, contents: sub.contents } };
    report.status = 'collision-loaded';
    report.collisionApi = collision;
  } catch (error) {
    const pc = runtime._codtendo_get_pc() >>> 0, missing = runtime._codtendo_get_missing_address() >>> 0;
    Object.assign(report, { status: 'stopped', message: error.message, zone: MP_ZONE_CHAIN(map)[loaded.length] ?? 'collision', pc: '0x' + pc.toString(16).toUpperCase(), missing: missing ? '0x' + missing.toString(16).toUpperCase() : null, exception: runtime._codtendo_get_exception(), dvdError: runtime._codtendo_dvd_get_error(), registers: Array.from({ length: 8 }, (_, i) => '0x' + (runtime._codtendo_get_gpr(i + 3) >>> 0).toString(16)) });
    if (profile.code.comError && pc === profile.code.comError) {
      const text = a => { try { const b = db.memory.view(a, 256), e = b.indexOf(0); return e > 0 ? new TextDecoder().decode(b.subarray(0, e)) : null; } catch { return null; } };
      report.nativeError = { format: text(runtime._codtendo_get_gpr(4) >>> 0), args: [5, 6, 7].map(i => text(runtime._codtendo_get_gpr(i) >>> 0) ?? runtime._codtendo_get_gpr(i) >>> 0) };
    }
  } finally {
    report.dispatches = dispatches;
    report.db = db;
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const map = process.argv[2] ?? 'mp_nuked', out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
  const report = await probeMpZones(map);
  report.db.dispose(); delete report.db; delete report.collisionApi;
  if (out) await writeFile(out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  process.exitCode = report.status === 'collision-loaded' ? 0 : 1;
}
