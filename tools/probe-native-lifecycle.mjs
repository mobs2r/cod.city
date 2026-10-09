import { readFile, writeFile } from 'node:fs/promises';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeWeapons } from '../web/runtime/native-weapons.mjs';
import { createNativeCollision } from '../web/runtime/native-collision.mjs';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';

// Probe the ORIGINAL outer DB_LoadXZone, including file reads, decompression,
// block allocation and ownership. No slot-0 asset-body shortcut in this path.
const base = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
const [dol, rel, fst, file] = await Promise.all([readFile(new URL('sys/main.dol', base)), readFile(new URL('files/wii_t5zombie_revf_rel.rel', base)), readFile(new URL('sys/fst.bin', base)), readFile(new URL('files/code_post_gfx_zombie.ff', base))]);
let dispatches = 0;
const progress = [];
const runtime = await factory(), db = createNativeDatabase(runtime, dol, rel, { zoneLifecycle: true, onDispatch({ pc }) {
  if (++dispatches % 131072 === 0) progress.push({ dispatches, pc: `0x${pc.toString(16)}`, stream: Array.from({ length: 14 }, (_, i) => word(0x80e40000 - 24760 + 40 + i * 4)), registers: [15, 18, 19, 20, 21, 23, 25].map(i => runtime._codtendo_get_gpr(i) >>> 0) });
} });
const word = a => { const b = db.memory.view(a, 4); return new DataView(b.buffer, b.byteOffset, 4).getUint32(0); };
const text = a => {
  if (!a) return null;
  try { const b = db.memory.view(a, 512), end = b.indexOf(0); return end >= 0 && b.subarray(0, end).every(c => c === 9 || c === 10 || c === 13 || c >= 32 && c < 127) ? new TextDecoder().decode(b.subarray(0, end)) : null; }
  catch { return null; }
};
let report;
const loaded = [];
const weaponNames = new Set();
try {
  db.installFileTable(fst); db.initializeFiles();
  const names = ['code_post_gfx_zombie'];
  if (process.argv.includes('--common') || process.argv.includes('--kino')) names.push('common_zombie');
  if (process.argv.includes('--kino')) names.push('zombie_theater_loose', 'common_level_temp_zombie', 'zombie_theater_temp', 'zombie_theater');
  for (const name of names) {
    const bytes = name === names[0] ? file : await readFile(new URL(`files/${name}.ff`, base));
    // Native API flags=2 is an explicit probe input, NOT a claim that the retail
    // startup sequence and its complete zone flag plan have been recovered.
    // The stream totals prove forward progress through the original inflater.
    const before = dispatches;
    const result = db.loadOriginalZone(name, bytes);
    // Independent host inflate is ONLY an oracle; none of these bytes enter
    // guest RAM. The retail inflater above does the actual zone decompression.
    const oracle = inflateSync(bytes.subarray(parseFastfileEnvelope(bytes).zlibOffset), { info: true });
    assert.equal(result.compressedBytes, oracle.engine.bytesWritten);
    assert.equal(result.decompressedBytes, oracle.buffer.length);
    loaded.push({ ...result, dispatches: dispatches - before });
    for (const weapon of db.zoneAssets(result, 24)) if (weapon.name !== 'none') weaponNames.add(weapon.name);
    console.log(`Original outer loader completed: ${name}`);
  }
  report = { status: 'native-outer-zone-returned', loaded, dvdReads: runtime._codtendo_dvd_get_reads(), gameplayReady: false };
  if (names.length > 1) {
    const weapons = createNativeWeapons(db); weapons.initialize();
    report.m1911 = weapons.register('m1911_zm');
    if (process.argv.includes('--armory')) {
      report.armory = [];
      for (const name of weaponNames) report.armory.push(weapons.register(name));
    }
  }
  if (names.length === 6) {
    const collision = createNativeCollision(db);
    report.collision = { ...collision.loadMap(), floor: collision.trace({ start: [0, 0, 1000], end: [0, 0, -1000] }) };
  }
} catch (error) {
  const pc = runtime._codtendo_get_pc() >>> 0, missing = runtime._codtendo_get_missing_address() >>> 0;
  report = { status: 'native-outer-zone-stopped', message: error.message, pc: `0x${pc.toString(16).toUpperCase()}`, missing: `0x${missing.toString(16).toUpperCase()}`, exception: runtime._codtendo_get_exception(), dvdError: runtime._codtendo_dvd_get_error(), dvdReads: runtime._codtendo_dvd_get_reads(), registers: Array.from({ length: 8 }, (_, i) => runtime._codtendo_get_gpr(i + 3) >>> 0), gameplayReady: false };
  if (pc === 0x80a26d30) report.nativeError = { format: text(runtime._codtendo_get_gpr(4) >>> 0), args: [5, 6, 7, 8].map(i => text(runtime._codtendo_get_gpr(i) >>> 0)) };
  if (missing && missing !== 0x80a26d30) {
    const path = new URL('../build/database-subset-growth.json', import.meta.url);
    const growth = JSON.parse(await readFile(path, 'utf8')), address = `0x${missing.toString(16).toUpperCase()}`;
    if (!growth.addresses.includes(address)) growth.addresses.push(address);
    await writeFile(path, JSON.stringify(growth, null, 2) + '\n');
  }
  process.exitCode = 1;
} finally {
  report.activeZone = word(0x80e5aa48 - 1716);
  report.loaded = loaded;
  report.dispatches = dispatches;
  report.progress = progress;
  report.allRegisters = Array.from({ length: 32 }, (_, i) => runtime._codtendo_get_gpr(i) >>> 0);
  report.stream = Array.from({ length: 14 }, (_, i) => word(0x80e40000 - 24760 + 40 + i * 4));
  const state = report.allRegisters[25];
  if (state >= 0x90000000 && state < 0x94000000 || state >= 0x80000000 && state < 0x81800000) report.inflateState = Array.from({ length: 24 }, (_, i) => word(state + i * 4));
  report.fileServiceState = Array.from({ length: 8 }, (_, i) => word(0x80e40000 - 24760 + i * 4));
  db.dispose();
}
await writeFile(new URL('../.runtime/database-subset-wasm/lifecycle-probe.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ...report, progress: `${progress.length} samples saved locally` }, null, 2));
