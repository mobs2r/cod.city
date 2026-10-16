import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createNativeDatabaseCore } from '../web/runtime/native-database-core.mjs';

// Child-process probe for the World at War multiplayer (T4 MP) DB subset: a
// map's original zone chain through the MP REL's own outer zone loader, then
// WaW's CM_LoadMap and traces (collision addresses from the mapped profile).
// A missing translated region is printed so tools/build-t4mp-database.mjs grows.
// usage: node tools/probe-t4mp-zones.mjs <map> [--json out]
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/RVYE52/DATA/', root);
export const t4mpRuntimeDirectory = () => {
  const name=process.env.CODCITY_T4MP_RUNTIME_DIR || 'database-t4mp-subset-wasm';
  if(!/^[a-z0-9-]+$/.test(name))throw Error('Invalid T4 MP runtime directory.');
  return name;
};
export const T4MP_ZONE_CHAIN = map => { if (!/^mp_[a-z0-9_]+$/.test(map)) throw new Error(`Invalid WaW MP map ${map}.`); return ['code_post_gfx_mp', 'ui_mp', 'common_mp', 'common_level_temp_mp', map]; }; // ui_mp before common_mp: common_mp waits on its assets (e.g. sound 'weap_pickup')
export function t4mpCollisionAddresses(profile, base) {
  const c = profile.collision ?? {};
  for (const k of ['initializeHunk', 'loadMap', 'boxTrace', 'transformedBoxTrace', 'allocateDvars', 'dvarPool', 'registerBool', 'map']) if (!c[k]) throw new Error(`WaW MP collision entry ${k} is unmapped.`);
  return Object.freeze({ ...base, ...c });
}

export async function probeT4mpZones(map, { factoryUrl = new URL(`.runtime/${t4mpRuntimeDirectory()}/database-t4mp-subset.mjs`, root), profile, withCollision = true } = {}) {
  profile ??= JSON.parse(await readFile(new URL('build/native-t4mp-profile.json', root), 'utf8'));
  const { default: factory } = await import(factoryUrl.href);
  const runtime = await factory();
  const [dol, rel, fst] = await Promise.all([readFile(new URL('sys/main.dol', host)), readFile(new URL('files/cod5mp_revf_rel.rel', host)), readFile(new URL('sys/fst.bin', host))]);
  let dispatches = 0, phase = 'start';
  const db = createNativeDatabaseCore(runtime, dol, rel, { profile, onDispatch() { dispatches++; } });
  const loaded = [], report = { map, profile: profile.id, loaded, gameplayReady: false };
  try {
    phase = 'file-table'; db.installFileTable(fst);
    phase = 'pools'; db.initializePools();
    phase = 'strings'; db.initializeStrings();
    phase = 'files'; db.initializeFiles();
    for (const name of T4MP_ZONE_CHAIN(map)) {
      phase = name; const before = dispatches;
      const result = db.loadOriginalZone(name, await readFile(new URL(`files/${name}.ff`, host)));
      loaded.push({ ...result, dispatches: dispatches - before });
    }
    if (withCollision) {
      phase = 'collision';
      const { createNativeCollisionCore, T4_COLLISION_ADDRESSES, T4MP_HUNK_RESERVE } = await import('../web/runtime/native-collision-core.mjs');
      const collision = createNativeCollisionCore(db, {...t4mpCollisionAddresses(profile, T4_COLLISION_ADDRESSES),hunkReserve:T4MP_HUNK_RESERVE}), clip = collision.loadMap(`maps/mp/${map}.d3dbsp`);
      const { parseEntityString } = await import('../web/runtime/native-map-ents.mjs');
      const ents = parseEntityString(new TextDecoder('latin1').decode(await readFile(new URL(`files/${map}/${map}.mapEnts`, host))).replace(/\0+$/, ''));
      const start = ents.find(e => /^mp_(tdm_spawn|dm_spawn)/.test(e.classname)) ?? ents.find(e => e.classname === 'info_player_start');
      const s = (start?.origin ?? '0 0 0').split(/\s+/).map(Number);
      const hull = collision.trace({ start: [s[0], s[1], s[2] + 64], end: [s[0], s[1], s[2] - 512], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 });
      // Zero-size trace through the same column: tells a hull/mask problem from an empty column.
      const point = collision.trace({ start: [s[0], s[1], s[2] + 64], end: [s[0], s[1], s[2] - 512], mins: [0, 0, 0], maxs: [0, 0, 0], mask: 0x2810011 });
      const brush = ents.find(e => e.model === '*1'), o = (brush?.origin ?? '0 0 0').split(/\s+/).map(Number);
      const model = brush ? collision.traceModel({ model: 1, start: [o[0], o[1], o[2] + 256], end: [o[0], o[1], o[2] - 256], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011, origin: o, angles: [0, 0, 0] }) : null;
      report.collision = { ...clip, entities: ents.length, spawn: s, spawnClass: start?.classname ?? null, hull, point, model };
      report.collisionCore = collision;
    }
    report.status = 'zones-loaded';
  } catch (error) {
    const pc = runtime._codtendo_get_pc() >>> 0, missing = runtime._codtendo_get_missing_address() >>> 0;
    Object.assign(report, { status: 'stopped', phase, message: error.message, zone: phase, pc: '0x' + pc.toString(16).toUpperCase(), missing: missing ? '0x' + missing.toString(16).toUpperCase() : null, exception: runtime._codtendo_get_exception(), dvdError: runtime._codtendo_dvd_get_error(), registers: Array.from({ length: 8 }, (_, i) => '0x' + (runtime._codtendo_get_gpr(i + 3) >>> 0).toString(16)) });
    if (profile.code.comError && pc === profile.code.comError) {
      const text = a => { try { const b = db.memory.view(a, 256), e = b.indexOf(0); return e > 0 ? new TextDecoder().decode(b.subarray(0, e)) : null; } catch { return null; } };
      report.nativeError = { format: text(runtime._codtendo_get_gpr(4) >>> 0), args: [5, 6, 7].map(i => text(runtime._codtendo_get_gpr(i) >>> 0) ?? runtime._codtendo_get_gpr(i) >>> 0) };
    }
  } finally { report.dispatches = dispatches; report.db = db; }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const map = process.argv[2] ?? 'mp_asylum', out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
  const report = await probeT4mpZones(map);
  report.db.dispose(); delete report.db; delete report.collisionCore;
  if (out) await writeFile(out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  process.exitCode = report.status === 'zones-loaded' ? 0 : 1;
}
