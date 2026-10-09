import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createNativeDatabaseCore } from '../web/runtime/native-database-core.mjs';

// Headless probe: can the SP (cod5_revf) DB subset load a WaW multiplayer map zone
// (mp_asylum) for collision? Tries the SP chain with the map zone at the end, then
// CM_LoadMap + a downward hull trace at an mp_dm_spawn. AI-side tool (zm_asylum);
// gameplay owns the real T4 MP chain (cod5mp rel + its own profile).
//   node tools/ai-probe-t4-mp.mjs [mp_asylum] [--chain a,b,c]
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/RVYE52/DATA/', root);

export async function loadT4MpCollision(level = 'mp_asylum', { chain = ['code_post_gfx', 'common', 'common_level_temp', level] } = {}) {
  if (!/^[a-z0-9_]+$/.test(level)) throw new Error(`Invalid level ${level}.`);
  const profile = JSON.parse(await readFile(new URL('build/native-t4-profile.json', root), 'utf8'));
  const { default: factory } = await import(new URL('.runtime/database-t4-subset-wasm/database-t4-subset.mjs', root).href);
  const runtime = await factory();
  const [dol, rel, fst] = await Promise.all([readFile(new URL('sys/main.dol', host)), readFile(new URL('files/cod5_revf_rel.rel', host)), readFile(new URL('sys/fst.bin', host))]);
  const db = createNativeDatabaseCore(runtime, dol, rel, { profile });
  const report = { level, chain, loaded: [] }; let phase = 'init';
  try {
    db.installFileTable(fst); db.initializePools(); db.initializeStrings(); db.initializeFiles();
    for (const name of chain) { phase = name; report.loaded.push(db.loadOriginalZone(name, await readFile(new URL(`files/${name}.ff`, host)))); }
    phase = 'collision';
    report.clipAssets = [];
    for (const type of [11, 12, 13, 14]) for (const n of [`maps/mp/${level}.d3dbsp`, `maps/${level}.d3dbsp`]) if (db.findAsset(type, n)) report.clipAssets.push({ type, name: n });
    const { createNativeCollisionCore, T4_COLLISION_ADDRESSES } = await import('../web/runtime/native-collision-core.mjs');
    const collision = createNativeCollisionCore(db, T4_COLLISION_ADDRESSES);
    report.clip = collision.loadMap(`maps/mp/${level}.d3dbsp`);
    report.collision = collision; report.status = 'ok';
  } catch (error) {
    report.status = 'stopped'; report.phase = phase; report.message = error.message;
    try { report.pc = '0x' + (runtime._codtendo_get_pc() >>> 0).toString(16); const m = runtime._codtendo_get_missing_address() >>> 0; report.missing = m ? '0x' + m.toString(16) : null; } catch {}
  }
  report.db = db;
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const level = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'mp_asylum';
  const i = process.argv.indexOf('--chain'), chain = i > 0 ? process.argv[i + 1].split(',') : undefined;
  const r = await loadT4MpCollision(level, chain ? { chain } : {});
  if (r.status === 'ok') {
    const { parseEntityString } = await import('../web/runtime/native-map-ents.mjs');
    const ents = parseEntityString(new TextDecoder('latin1').decode(await readFile(new URL(`files/${level}/${level}.mapEnts`, host))).replace(/\0+$/, ''));
    const s = ents.find(e => e.classname === 'mp_dm_spawn').origin.split(/\s+/).map(Number);
    r.trace = r.collision.trace({ start: [s[0], s[1], s[2] + 64], end: [s[0], s[1], s[2] - 512], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 });
    r.spawn = s;
  }
  const { db, collision, ...out } = r; db.dispose?.();
  out.loaded = out.loaded.map(z => `${z.name}:${z.assets}`);
  console.log(JSON.stringify(out, null, 1).slice(0, 4000));
}
