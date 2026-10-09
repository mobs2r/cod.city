import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createNativeDatabaseCore } from '../web/runtime/native-database-core.mjs';

// Child-process probe for the World at War (T4) DB subset: load a campaign
// level's original zone chain through WaW's own outer zone loader (the Kino
// order: boot, common, common_level_temp, <level>_temp, <level>). A missing
// translated region is printed so tools/build-t4-database.mjs can grow the subset.
// usage: node tools/probe-t4-zones.mjs <level> [--json out]
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/RVYE52/DATA/', root);
export const T4_ZONE_CHAIN = level => { if (!/^[a-z0-9]+$/.test(level)) throw new Error(`Invalid WaW level ${level}.`); return ['code_post_gfx', 'common', 'common_level_temp', `${level}_temp`, level]; };

export async function probeT4Zones(level, { factoryUrl = new URL('.runtime/database-t4-subset-wasm/database-t4-subset.mjs', root), profile, withCollision = true } = {}) {
  profile ??= JSON.parse(await readFile(new URL('build/native-t4-profile.json', root), 'utf8'));
  const { default: factory } = await import(factoryUrl.href);
  const runtime = await factory();
  const [dol, rel, fst] = await Promise.all([readFile(new URL('sys/main.dol', host)), readFile(new URL('files/cod5_revf_rel.rel', host)), readFile(new URL('sys/fst.bin', host))]);
  let dispatches = 0, phase = 'start';
  const db = createNativeDatabaseCore(runtime, dol, rel, { profile, onDispatch() { dispatches++; } });
  const loaded = [], report = { level, profile: profile.id, loaded, gameplayReady: false };
  try {
    phase = 'file-table'; db.installFileTable(fst);
    phase = 'pools'; db.initializePools();
    phase = 'strings'; db.initializeStrings();
    phase = 'files'; db.initializeFiles();
    for (const name of T4_ZONE_CHAIN(level)) {
      phase = name; const before = dispatches;
      const result = db.loadOriginalZone(name, await readFile(new URL(`files/${name}.ff`, host)));
      loaded.push({ ...result, dispatches: dispatches - before });
    }
    // WaW's own CM_LoadMap and a downward trace through T4_COLLISION_ADDRESSES.
    if (withCollision) {
      phase = 'collision';
      const { createNativeCollisionCore, T4_COLLISION_ADDRESSES } = await import('../web/runtime/native-collision-core.mjs');
      const collision = createNativeCollisionCore(db, T4_COLLISION_ADDRESSES), clip = collision.loadMap(`maps/${level}.d3dbsp`);
      // Player-hull trace down at the level's info_player_start (loose
      // <level>/<level>.mapEnts) and a transformed trace through *1.
      const { parseEntityString, T4_MAP_ENTS } = await import('../web/runtime/native-map-ents.mjs');
      const ents = parseEntityString(new TextDecoder('latin1').decode(await readFile(new URL(`files/${T4_MAP_ENTS.looseFile(level)}`, host))).replace(/\0+$/, ''));
      const s = (ents.find(e => e.classname === 'info_player_start')?.origin ?? '0 0 0').split(/\s+/).map(Number);
      const hull = collision.trace({ start: [s[0], s[1], s[2] + 64], end: [s[0], s[1], s[2] - 512], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 });
      const brush = ents.find(e => e.model === '*1'), o = (brush?.origin ?? '0 0 0').split(/\s+/).map(Number);
      const model = brush ? collision.traceModel({ model: 1, start: [o[0], o[1], o[2] + 256], end: [o[0], o[1], o[2] - 256], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011, origin: o, angles: [0, 0, 0] }) : null;
      report.collision = { ...clip, entities: ents.length, playerStart: s, hull, model };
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
  const level = process.argv[2] ?? 'mak', out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
  const report = await probeT4Zones(level);
  report.db.dispose(); delete report.db; delete report.collisionCore;
  if (out) await writeFile(out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  process.exitCode = report.status === 'zones-loaded' ? 0 : 1;
}
