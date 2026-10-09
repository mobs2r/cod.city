import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { createNativeCollision } from '../web/runtime/native-collision.mjs';
import { createNativeWeapons } from '../web/runtime/native-weapons.mjs';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';

const base = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
const file = process.argv[2] ?? 'common_zombie.ff';
if (!['code_post_gfx_zombie.ff', 'common_zombie.ff', 'zombie_theater.ff'].includes(file)) throw new Error('Only the local Kino dependency zones are supported.');
const [dol, rel, compressed, fst] = await Promise.all([readFile(new URL('sys/main.dol', base)), readFile(new URL('files/wii_t5zombie_revf_rel.rel', base)), readFile(new URL('files/' + file, base)), readFile(new URL('sys/fst.bin', base))]);
const zone = inflateSync(compressed.subarray(12));
let previousThread = 0;
const threadTransitions = [];
const runtime = await factory(), db = createNativeDatabase(runtime, dol, rel, { onDispatch({ pc, memory }) {
  const bytes = memory.view(0x800000e4, 4), current = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
  if (current !== previousThread) {
    threadTransitions.push({ pc: `0x${pc.toString(16).toUpperCase()}`, previous: previousThread, current, consumed: runtime._codtendo_db_get_cursor() });
    if (previousThread && !current) throw new Error('Original scheduler stopped the only worker thread.');
    previousThread = current;
  }
} });
let report;
const preloads = [];
let activeSource = { file, compressed, zone };
const guestText = address => {
  try {
    const bytes = db.memory.view(address, 512), end = bytes.indexOf(0);
    if (end < 0 || !bytes.subarray(0, end).every(b => b === 9 || b === 10 || b === 13 || b >= 32 && b < 127)) return null;
    return new TextDecoder().decode(bytes.subarray(0, end));
  } catch { return null; }
};
try {
  db.installFileTable(fst);
  const dependencies = file === 'zombie_theater.ff'
    ? ['code_post_gfx_zombie.ff', 'common_zombie.ff', 'zombie_theater_loose.ff', 'common_level_temp_zombie.ff', 'zombie_theater_temp.ff']
    : file === 'common_zombie.ff' ? ['code_post_gfx_zombie.ff'] : [];
  for (const bootFile of dependencies) {
    const bytes = await readFile(new URL('files/' + bootFile, base));
    activeSource = { file: bootFile, compressed: bytes, zone: inflateSync(bytes.subarray(12)) };
    preloads.push({ file: bootFile, sha256: createHash('sha256').update(bytes).digest('hex'), nativeLoad: db.loadZone(activeSource.zone) });
  }
  activeSource = { file, compressed, zone };
  report = { status: 'native-zone-loaded', nativeLoad: db.loadZone(zone), gameplayReady: false };
  report.assets = Object.fromEntries([[24, 'm1911_zm'], [5, 'viewmodel_colt1911'], [4, 'viewmodel_colt1911_sw_reload_zm'], [17, 'maps/zombie_theater.d3dbsp'], [12, 'maps/zombie_theater.d3dbsp'], [16, 'maps/zombie_theater.d3dbsp'], [37, 'maps/zombie_theater.gsc']].map(([type, name]) => [`${type}:${name}`, db.findAsset(type, name)]));
  report.m1911 = db.describeWeapon('m1911_zm');
  if (report.m1911) report.m1911.modelStream = db.resolvePackedFile(report.m1911.viewmodels[0].name + '.xgm');
  const word = a => { const b = db.memory.view(a, 4); return new DataView(b.buffer, b.byteOffset, 4).getUint32(0); };
  report.packedFiles = Array.from({ length: 32 }, (_, i) => {
    const handle = 0x80e40000 - 21928 + i * 96, index = word(handle + 88);
    return index ? { handle, name: guestText(handle), index, words: Array.from({ length: 8 }, (_, j) => word(index + j * 4)) } : null;
  }).filter(Boolean);
  if (report.m1911) report.m1911.streamNameHash = db.call(0x808ddb58, [0x93746020]);
  if (report.m1911?.modelStream) {
    const stream = report.m1911.modelStream, pak = await readFile(new URL('files/' + stream.file, base));
    report.m1911.nativeStreamBinding = db.bindModelStream(report.m1911.viewmodels[0].address, pak.subarray(stream.offset, stream.offset + stream.size));
  }
  report.weaponDirectories = [...preloads.map(p => ({ file: p.file, nativeLoad: p.nativeLoad })), { file, nativeLoad: report.nativeLoad }].map(p => ({ file: p.file, weapons: db.zoneAssets(p.nativeLoad, 24) }));
  if (process.argv.includes('--weapons')) {
    const weapons = createNativeWeapons(db);
    weapons.initialize();
    try { report.weaponRegistry = { status: 'registered', m1911: weapons.register('m1911_zm'), repeatedM1911: weapons.register('m1911_zm') }; }
    catch (error) {
      if (!error.message.startsWith('Original zone ownership is not initialized:')) throw error;
      report.weaponRegistry = { status: 'blocked-original-zone-ownership', reason: error.message, originalPredicate: '0x808DB178', gameplayReady: false };
    }
  }
  if (process.argv.includes('--collision')) {
    const collision = createNativeCollision(db);
    report.collision = { ...collision.loadMap() };
    report.collision.traceThreadInfo = db.call(0x80a32480, [3]);
    report.collision.dvarPointer = word(0x80eeb030);
    report.collision.lowRamBefore = Array.from(db.memory.view(0x80000000, 64));
    report.collision.probe = collision.trace({ start: [0, 0, 1000], end: [0, 0, -1000] });
    report.collision.lowRamAfter = Array.from(db.memory.view(0x80000000, 64));
    const entity = db.findAsset(16, 'maps/zombie_theater.d3dbsp').address;
    report.collision.entityHeader = Array.from({ length: 8 }, (_, i) => word(entity + i * 4));
    report.collision.cases = Object.fromEntries([
      ['clear-above-map', { start: [0, 0, 2000], end: [100, 0, 2000] }],
      ['zero-length', { start: [0, 0, 2000], end: [0, 0, 2000] }],
      ['point-floor', { start: [0, 0, 1000], end: [0, 0, -1000] }],
      ['body-floor', { start: [0, 0, 1000], end: [0, 0, -1000], mins: [-15, -15, 0], maxs: [15, 15, 70] }],
      ['inside-geometry', { start: [0, 0, 835], end: [0, 0, 835] }],
    ].map(([name, request]) => [name, collision.trace(request)]));
  }
} catch (error) {
  report = { ...report, status: report?.nativeLoad ? 'native-post-load-stopped' : 'native-zone-stopped', ...db.inputStats(), message: error.message, pc: `0x${(runtime._codtendo_get_pc() >>> 0).toString(16).toUpperCase()}`, exception: runtime._codtendo_get_exception(), srr0: `0x${(runtime._codtendo_get_srr0() >>> 0).toString(16).toUpperCase()}`, registers: Array.from({ length: 8 }, (_, i) => `0x${(runtime._codtendo_get_gpr(i + 3) >>> 0).toString(16).toUpperCase()}`), gameplayReady: false };
  report.stack = `0x${(runtime._codtendo_get_gpr(1) >>> 0).toString(16).toUpperCase()}`;
  report.lastDispatch = `0x${(runtime._codtendo_get_last_dispatch_address() >>> 0).toString(16).toUpperCase()}`;
  const guestWord = address => { const b = db.memory.view(address, 4); return new DataView(b.buffer, b.byteOffset, 4).getUint32(0); };
  report.thread = { current: guestWord(0x800000e4), fileMutexOwner: guestWord(0x810ab088), fileMutexDepth: guestWord(0x810ab08c), r30: runtime._codtendo_get_gpr(30) >>> 0 };
  report.threadTransitions = threadTransitions;
  report.stackTrace = [];
  for (let stack = runtime._codtendo_get_gpr(1) >>> 0, depth = 0; depth < 16 && stack >= 0x81700000 && stack < 0x817ff000; depth++) {
    const bytes = db.memory.view(stack, 8), values = new DataView(bytes.buffer, bytes.byteOffset, 8), next = values.getUint32(0);
    if (next <= stack || next > 0x817ff000) break;
    const saved = db.memory.view(next + 4, 4), lr = new DataView(saved.buffer, saved.byteOffset, 4).getUint32(0);
    report.stackTrace.push(`0x${lr.toString(16).toUpperCase()}`); stack = next;
  }
  if ((runtime._codtendo_get_pc() >>> 0) === 0x80a26d30) {
    report.nativeError = { format: guestText(runtime._codtendo_get_gpr(4) >>> 0), arguments: [5, 6, 7, 8].map(i => guestText(runtime._codtendo_get_gpr(i) >>> 0)) };
  }
  process.exitCode = 1;
  const missing = runtime._codtendo_get_missing_address() >>> 0;
  if (missing && missing !== 0x80a26d30) {
    const path = new URL('../build/database-subset-growth.json', import.meta.url);
    const growth = await readFile(path, 'utf8').then(JSON.parse).catch(() => ({ addresses: [] }));
    const address = `0x${missing.toString(16).toUpperCase()}`;
    if (!growth.addresses.includes(address)) growth.addresses.push(address);
    await writeFile(path, JSON.stringify(growth, null, 2) + '\n');
  }
} finally { db.dispose(); }
report.requestedFile = file;
report.source = { file: activeSource.file, sha256: createHash('sha256').update(activeSource.compressed).digest('hex'), decompressedBytes: activeSource.zone.length };
report.preloads = preloads;
await writeFile(new URL('../.runtime/database-subset-wasm/zone-probe.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ status: report.status, source: report.source.file, message: report.message, pc: report.pc, consumed: report.nativeLoad?.consumed ?? report.consumed, assets: report.nativeLoad?.assets, preloads: report.preloads.map(p => p.file), m1911StreamBound: !!report.m1911?.nativeStreamBinding, gameplayReady: false }, null, 2));
