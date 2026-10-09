import { readFile, writeFile } from 'node:fs/promises';
import factory from '../.runtime/player-subset-wasm/player-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { createNativeWeapons } from '../web/runtime/native-weapons.mjs';
import { createNativeCollision } from '../web/runtime/native-collision.mjs';
import { createNativePlayerStartup, NATIVE_PLAYER_STARTUP } from '../web/runtime/native-player-startup.mjs';

// Dependency discovery ONLY. A blank diagnostic player is not a retail spawn;
// no speed/gravity defaults, dvars or game handler functions are fabricated.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const [dol, rel, fst, manifest] = await Promise.all([readFile(new URL('sys/main.dol', host)), readFile(new URL('files/wii_t5zombie_revf_rel.rel', host)), readFile(new URL('sys/fst.bin', host)), readFile(new URL('build/native-database-status.json', root), 'utf8').then(JSON.parse)]);
const runtime = await factory(), db = createNativeDatabase(runtime, dol, rel, { zoneLifecycle: true, zoneArenaSplit: 0x90600000 });
const playerStartup = createNativePlayerStartup(db);
const PS = 0x93f00000, PM = PS + 0x4000;
const word = address => { const b = db.memory.view(address, 4); return new DataView(b.buffer, b.byteOffset, 4).getUint32(0); };
const milestones = [];
const recent = [];
const errors = [];
const scriptStartup = [];
const readText = address => {
  try { const b = db.memory.view(address, 512), end = b.indexOf(0); return end >= 0 && b.subarray(0, end).every(c => c === 9 || c === 10 || c === 13 || c >= 32 && c < 127) ? new TextDecoder().decode(b.subarray(0, end)) : null; } catch { return null; }
};
// Record call sites, including a NULL virtual dispatch; PC=0 with an unbalanced
// stack is never interpreted as a successful original function return.
const step = runtime._codtendo_step;
runtime._codtendo_step = () => {
  const pc = runtime._codtendo_get_pc() >>> 0;
  // Collapse tight native loops so startup's earlier call chain isn't lost in
  // hundreds of identical dispatch PCs.
  if (recent.at(-1) !== pc) { recent.push(pc); if (recent.length > 128) recent.shift(); }
  if ([0x80b62978, 0x80b61398, 0x80b627b0, 0x80b5d134, 0x80b5af48, 0x8096deb8].includes(pc)) {
    const strings = word(0x81010000 - 32232), variables = word(0x81010000 - 32200);
    scriptStartup.push({ pc, arguments: [3, 4, 5].map(i => runtime._codtendo_get_gpr(i) >>> 0), strings, variables });
    if (pc === 0x80b62978 && (!variables || !word(variables))) throw new Error('Original script diagnostics reached an uninitialized server variable pool; refusing NULL physical-RAM reads.');
  }
  if ([0x80a26d30, 0x80adad60, 0x800666d0].includes(pc)) {
    const arguments_ = [3, 4, 5, 6, 7, 8].map(i => ({ value: runtime._codtendo_get_gpr(i) >>> 0, text: readText(runtime._codtendo_get_gpr(i) >>> 0) }));
    errors.push({ pc: `0x${pc.toString(16)}`, arguments: arguments_ });
    throw new Error(`Original engine error at 0x${pc.toString(16)}: ${arguments_.find(a => a.text)?.text ?? 'see native arguments'}`);
  }
  if (pc === 0x80a20e84 && phase === 'original-server-game-startup' && !milestones.some(m => m.stage === 'original-server-animation-bindings')) {
    // Observe G_InitGame's own writes at 8096E224..E2D8. This is not a host
    // callback table, and it does not yet prove the animation scripts loaded.
    const context = word(NATIVE_PLAYER_STARTUP.serverState), scriptData = word(NATIVE_PLAYER_STARTUP.serverState + 8);
    const expected = [[36, 0x80a3a298], [40, 0x8096d724], [44, 0x8096e008], [48, 0x8096d728], [52, 0x8096d72c], [56, 0x8096d734], [60, 0x809cd234], [64, 0x809cd334], [68, 0x8094f1dc], [72, 0x8094f450]];
    if (!context || !scriptData || word(context) !== scriptData || word(context + 16) !== 1 || expected.some(([offset, callback]) => word(context + offset) !== callback)) throw new Error('Original G_InitGame did not bind its expected server animation callbacks.');
    milestones.push({ stage: 'original-server-animation-bindings', originalCaller: 0x8096e108, context, scriptData, callbacks: expected.map(([offset, address]) => ({ offset, address })), animationScriptsLoaded: false, gameplayReady: false, retailSpawnInitialized: false });
  }
  const result = step();
  if (runtime._codtendo_get_mmio_reads() || runtime._codtendo_get_mmio_writes()) throw new Error('Native player startup accessed the non-RAM bus. This may be an invalid pointer, not a Wii hardware dependency; startup is not valid.');
  return result;
};
let report;
let phase = 'platform', constructorIndex = -1;
const constructors = [];
for (let i = 0; i < 256; i++) {
  const b = db.memory.view(0x80d115e8 + i * 4, 4), address = new DataView(b.buffer, b.byteOffset, 4).getUint32(0);
  if (!address) break;
  if (i === 255 || address < 0x80800000 || address >= 0x80d00000) throw new Error('Invalid original static constructor table.');
  constructors.push(address);
}
try {
  db.initializePools();
  // Dedicated platform RAM, disjoint from zones, FS, model streams and CM.
  // The ORIGINAL heap initializer sets its pointer, pools and free lists.
  db.memory.clear(0x93c00000, 0x100000);
  db.call(0x80cd3d0c, [0x93c00000, 0x100000]);
  // The actual constructor table walked by 80ADD794..80ADD7B8. Do NOT call
  // 80ADD778's trailing full engine boot (80ADD5BC), which needs IOS/MMIO.
  phase = 'static-constructors';
  for (const [index, address] of constructors.entries()) {
    constructorIndex = index;
    if (address === NATIVE_PLAYER_STARTUP.allocateServerState) milestones.push({ stage: 'original-server-allocation', constructorIndex: index, ...playerStartup.allocateServerState() });
    else db.call(address);
  }
  // The constructor table allocates DB pools at 808DD71C. Re-run the ORIGINAL
  // free-list/hash initialization for those allocations, not stale early pools.
  db.call(0x808da004);
  phase = 'zones';
  db.installFileTable(fst);
  for (const zone of manifest.zones) { phase = `zone:${zone.id}`; db.loadOriginalZone(zone.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + zone.file, host))); }
  const weapons = createNativeWeapons(db); weapons.initialize(); weapons.register('m1911_zm');
  const collision = createNativeCollision(db); collision.loadMap();
  phase = 'original-bg-dvar-registration';
  milestones.push({ stage: phase, ...playerStartup.registerGameplayDvars() });
  phase = 'original-pmove-constructor';
  db.memory.clear(PS, 0x8000);
  milestones.push({ stage: phase, ...playerStartup.constructServerMovement(PM) });
  phase = 'original-bg-initialization';
  milestones.push({ stage: phase, ...playerStartup.initializeMovementAnimations() });
  phase = 'original-server-allocation';
  playerStartup.allocateServerState(); // Already executed at its native ctor-table position.
  phase = 'original-server-dvar-registration';
  db.call(0x8096bfbc); db.call(0x8096cad0); db.call(0x8096ca90);
  milestones.push({ stage: phase, originalEntries: [0x8096bfbc, 0x8096cad0, 0x8096ca90], gameplayReady: false, retailSpawnInitialized: false });
  phase = 'original-server-script-workspace';
  milestones.push({ stage: phase, ...playerStartup.initializeScriptWorkspace() });
  phase = 'original-server-script-vm-initialization';
  milestones.push({ stage: phase, ...playerStartup.initializeServerScriptVm() });
  phase = 'original-server-game-startup';
  // Fresh-level diagnostic: time 0, no restart or savegame. The original
  // function owns context binding, callbacks and script initialization. Do not
  // run Pmove with a blank PS and NULL bgs: condition writes alias physical
  // low RAM and can corrupt OS data before the invalid pointer reaches MMIO.
  const saveResult = PS + 0x8000;
  db.memory.clear(saveResult, 4);
  db.call(0x8096e108, [0, 0, 0, 1, 0, saveResult]);
  report = { status: 'original-server-startup-returned-spawn-unverified', gameplayReady: false, retailSpawnInitialized: false };
} catch (error) {
  const pc = runtime._codtendo_get_pc() >>> 0, missing = runtime._codtendo_get_missing_address() >>> 0;
  report = { status: 'native-player-initialization-required', message: error.message, pc: `0x${pc.toString(16).toUpperCase()}`, missing: `0x${missing.toString(16).toUpperCase()}`, exception: runtime._codtendo_get_exception(), registers: Array.from({ length: 32 }, (_, i) => runtime._codtendo_get_gpr(i) >>> 0), recent: recent.map(a => `0x${a.toString(16).toUpperCase()}`), gameplayReady: false, retailSpawnInitialized: false };
  if (missing && missing !== 0x80a26d30) {
    const path = new URL('build/player-subset-growth.json', root), growth = JSON.parse(await readFile(path, 'utf8')), address = `0x${missing.toString(16).toUpperCase()}`;
    if (!growth.addresses.includes(address)) growth.addresses.push(address);
    for (const entry of constructors) {
      const text = `0x${entry.toString(16).toUpperCase()}`;
      if (!growth.addresses.includes(text)) growth.addresses.push(text);
    }
    await writeFile(path, JSON.stringify(growth, null, 2) + '\n');
  }
} finally {
  report.phase = phase; report.constructorIndex = constructorIndex;
  report.mmioReads = runtime._codtendo_get_mmio_reads(); report.mmioWrites = runtime._codtendo_get_mmio_writes();
  report.errors = errors; report.lastMmioRead = `0x${(runtime._codtendo_get_last_mmio_read() >>> 0).toString(16)}`;
  report.scriptStartup = scriptStartup;
  report.arenas = [8, 560].map(offset => {
    const address = 0x80f30000 + 15608 + offset;
    return { base: word(address + 4), bytes: word(address + 544), free: word(address + 548), lowCursor: word(address + 16), highCursor: word(address + 284) };
  });
  report.milestones = milestones;
  report.constructors = constructors.map(a => `0x${a.toString(16).toUpperCase()}`); db.dispose();
}
await writeFile(new URL('.runtime/database-subset-wasm/player-probe.json', root), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ status: report.status, phase, message: report.message, pc: report.pc, missing: report.missing, constructorIndex, constructorCount: constructors.length, mmioReads: report.mmioReads, mmioWrites: report.mmioWrites, gameplayReady: false }, null, 2));
