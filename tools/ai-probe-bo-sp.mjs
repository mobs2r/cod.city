import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

// Black Ops (SC7E52) single-player level probe, AI side: can the BO databases we have load an SP
// level's zone chain (code_post_gfx, common, common_level_temp, <level>_temp, <level>), and then
// CM_LoadMap + a trace on maps/<level>.d3dbsp? Tries the zombie REL database (Kino; zombie maps
// are SP-type worlds) and reports the asset census needed for the BO survey: GSC rawfiles,
// MapEnts presence, vehicle defs. Bounded: every zone load is timed, the whole run is capped.
//   node tools/ai-probe-bo-sp.mjs <level> [--collision]
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
// The MapEnts text of a BO SP level: the <level>.pak entry that is an entity string (worldspawn first).
export async function readBoMapEnts(level) {
  const { readWiiPak } = await import('../web/runtime/wii-stream-model.mjs'), { parseEntityString } = await import('../web/runtime/native-map-ents.mjs');
  const pak = await readFile(new URL(`files/${level}.pak`, host));
  for (const e of readWiiPak(pak)) { if (e.size < 1000) continue; let b = pak.subarray(e.offset, e.offset + e.size); if (b[0] !== 0x7b) { try { b = inflateSync(b); } catch { continue; } } if (b[0] === 0x7b && /"classname" "worldspawn"/.test(b.subarray(0, 4000).toString('latin1'))) return parseEntityString(b.toString('latin1').replace(/\0+$/, '')); }
  throw new Error(`: MapEnts text not found.`);
}
export const BO_SP_CHAIN = level => ['code_post_gfx', 'common', 'common_level_temp', `${level}_temp`, `${level}_loose`, level];

export async function probeBoSp(level, { collision = false, chain = BO_SP_CHAIN(level) } = {}) {
  if (!/^[a-z0-9_]+$/.test(level)) throw new Error(`Invalid level ${level}.`);
  const { default: factory } = await import(new URL('.runtime/database-subset-wasm/database-subset.mjs', root).href);
  const { createNativeDatabase } = await import(process.env.BO_DB_MODULE ?? '../web/runtime/native-database.mjs');
  const runtime = await factory();
  const [dol, rel, fst] = await Promise.all([readFile(new URL('sys/main.dol', host)), readFile(new URL('files/wii_t5zombie_revf_rel.rel', host)), readFile(new URL('sys/fst.bin', host))]);
  const db = createNativeDatabase(runtime, dol, rel, {});
  const report = { level, rel: 'wii_t5zombie_revf_rel', loaded: [], status: 'start' };
  let phase = 'init';
  try {
    db.installFileTable(fst);
    for (const name of chain) {
      phase = name; let bytes;
      try { bytes = await readFile(new URL(`files/${name}.ff`, host)); } catch { report.loaded.push({ name, missing: true }); continue; }
      const t0 = performance.now(), load = db.loadZone(inflateSync(bytes.subarray(12)));
      report.loaded.push({ name, ms: Math.round(performance.now() - t0), assets: load?.assets ?? null, load });
    }
    phase = 'census';
    const last = report.loaded.filter(z => z.load).at(-1)?.load, d3 = `maps/${level}.d3dbsp`;
    const list = (z, type) => { try { return db.zoneAssets(z, type).map(a => a.name); } catch { return null; } };
    report.census = { clipMap: !!db.findAsset(12, d3), gfxWorld: !!db.findAsset(17, d3), mapEnts: !!db.findAsset(16, d3), gameWorld: [14, 15].map(t => !!db.findAsset(t, d3)) };
    const raw = report.loaded.filter(z => z.load).flatMap(z => list(z.load, 37) ?? []);
    report.gsc = raw.filter(n => /\.gsc$/.test(n) && new RegExp(`maps/(${level.replace(/_[ab]$/, '')}|_)`).test(n)).sort();
    report.rawfiles = raw.length;
    if (collision) {
      phase = 'collision';
      const { createNativeCollision } = await import('../web/runtime/native-collision.mjs');
      const c = createNativeCollision(db); report.collision = { ...c.loadMap(d3) };
      report.collision.floor = c.trace({ start: [0, 0, 4000], end: [0, 0, -4000] });
      report.collisionApi = c;
    }
    report.status = 'ok';
  } catch (error) {
    report.status = 'stopped'; report.phase = phase; report.message = error.message;
    try { report.pc = '0x' + (runtime._codtendo_get_pc() >>> 0).toString(16); const m = runtime._codtendo_get_missing_address() >>> 0; report.missing = m ? '0x' + m.toString(16) : null; } catch {}
  }
  for (const z of report.loaded) delete z.load;
  report.db = db;
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const level = process.argv[2] ?? 'kowloon', ci = process.argv.indexOf('--chain'), r = await probeBoSp(level, { collision: process.argv.includes('--collision'), ...(ci > 0 ? { chain: process.argv[ci + 1].split(',') } : {}) });
  const { db, collisionApi, ...out } = r; try { db.dispose(); } catch {}
  console.log(JSON.stringify(out, null, 1));
}
