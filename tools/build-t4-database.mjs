import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSubsetWasm } from './build-kino-subset-wasm.mjs';
import { matchRelAddresses } from './match-rel-addresses.mjs';
import { ZOMBIE_DB_PROFILE, profileFromAddressMap } from '../web/runtime/native-database-core.mjs';
import { NATIVE_DATABASE } from '../web/runtime/native-database.mjs';

// World at War Wii (RVYE52, T4) native DB subset for the campaign maps: own
// translated slices (.runtime/dolrecomp-slice/waw-main + waw-campaign), own
// WASM (.runtime/database-t4-subset-wasm), growth list, profile and status
// (build/native-t4-status.json). The Kino and multiplayer loaders and their
// records are not touched.
//   node tools/build-t4-database.mjs                 map + profile + build + verify
//   node tools/build-t4-database.mjs --grow mak      also grow until Makin's zones load
const root = new URL('../', import.meta.url), cwd = fileURLToPath(root), node = process.execPath;
const hex = n => '0x' + (Number(n) >>> 0).toString(16).toUpperCase();
// Black Ops main.dol addresses the subset chassis uses (DVD boundaries and the
// r13-relative DVD SDK globals); mapped DOL->DOL into WaW's main.dol.
const BO_DVD = Object.freeze({ mount: 0x800C9B40, readAsync: 0x800C96B0, readSync: 0x800C97A0, lowRead: 0x800CDAD0 });
const BO_DVD_GLOBALS = Object.freeze({ shift: 0x80244680 - 29000, mountFlag: 0x80244680 - 28996 });
// Entries resolved by evidence where the automatic match is not unique
// (WaW is a different engine generation): recorded here, with the reason.
export const T4_OVERRIDES = Object.freeze({
  code: {
    outerZone: 0x80898030,      // literals patch/_load/_temp/common/FileBuf; calls %s%s.ff formatting and the fastfile header check with the same messages as BO 0x808DC700
    comError: 0x8099ABC4,       // "recursive error after: %s" / "Com_ERROR: %s"
    stringsInit: [0x80A60B68, 0x80A627D0, 0x80A68044], // gScrCompilePub / gScrMemTreeGlob / gScrStringGlob initialisers (BO 0x80B5AF48 / 0x80B5D134 / 0x80B627B0)
    stringsFinish: 0x80A66CC4,  // SL_Init(inst): the only caller of MT_Init 0x80A62174, then builds the string hash table free list
                                // (8333 16-byte entries), like BO 0x80B61398 (MT_Init 0x80B5CB08 + gScrStringGlobHashTable). With
                                // MT_Init alone the table stayed zeroed and SL lookups in "common" looped on entry 0.
    initializeMutexes: null,    // no BO-style critical-section table initialiser in WaW
    assetName: 0x808843FC,      // same thunk shape as BO 0x808C4C44 (mr/lwz/addi/b into the per-type name table)
    fileInit: 0x80B19E74,       // 60 instructions like BO 0x80CE23AC, forms the file-service state block, and sits directly before the
                                // mapped defaults 0x80B19F64 (BO init 0x80CE23AC precedes defaults 0x80CE249C); the automatic match picked a read helper
    modelStreamCallback: null,  // WaW Wii has no streamed .xgm model files
  },
  data: {},
  // WaW's zone record is 68 bytes: name[64] + requested flags (code_post_gfx at 0x80C00494 + 1*68 with zoneCount 1, common
  // at + 2*68); BO's is 72 with a loaded byte at +68.
  zoneRecord: { stride: 68, loadedByte: null, flagsOffset: 64 },
  // mak needs 28.5 MB of zone blocks after ~15 MB from common: with the BO arena end (0x93000000) its last physical block
  // (0x92E33D00 + 0x3FD168) ran over the 512 KB fastfile read ring and inflate failed ("invalid block type", code 107).
  memory: { zoneArenaEnd: 0x93700000 },
  dol: {
    getMsr: 0x8009986C, setMsr: 0x80099874, // exact mfmsr r3; blr / mtmsr r3; blr in the OS section next to the mapped OSInit
    osThreadStack: 0x802005D0,               // __init_registers lis/ori r1 (BO 0x8024E530)
  },
});
export const T4_SPEC = Object.freeze({
  main: ['dolrecomp-slice', 'waw-main', 'generated', 'generated'], rel: ['dolrecomp-slice', 'waw-campaign', 'generated', 'generated'],
  output: 'database-t4-subset-wasm', trace: 'database-t4-execution-trace.json', growth: 'database-t4-subset-growth.json',
  r2: '0x801F7B60', r13: '0x801F63E0', verifier: 'tools/verify-native-t4.mjs',
});

export async function writeT4AddressMap() {
  const code = new Set(), data = new Set();
  for (const v of Object.values(ZOMBIE_DB_PROFILE.code)) for (const n of [v].flat()) code.add(hex(n));
  for (const [k, v] of Object.entries(ZOMBIE_DB_PROFILE.data)) for (const n of [v].flat()) data.add(hex(n));
  for (const [k, v] of Object.entries(ZOMBIE_DB_PROFILE.dol)) (k === 'osStartupSetting' || k === 'osThreadStack' ? data : code).add(hex(v));
  for (const n of Object.values(NATIVE_DATABASE)) code.add(hex(n));
  for (const n of Object.values(BO_DVD)) code.add(hex(n));
  for (const n of Object.values(BO_DVD_GLOBALS)) data.add(hex(n));
  const request = { code: [...code].sort(), data: [...data].sort(), targetRel: 'cod5_revf_rel.rel', targetDisc: 'RVYE52' };
  await writeFile(new URL('build/t4-rel-address-request.json', root), JSON.stringify(request, null, 1) + '\n');
  const result = await matchRelAddresses(request);
  const map = { schemaVersion: 1, status: result.failures.length ? 'partial' : 'complete', source: 'SC7E52 wii_t5zombie_revf_rel.rel + main.dol', target: 'RVYE52 cod5_revf_rel.rel + main.dol', ...result };
  await writeFile(new URL('build/t4-rel-address-map.json', root), JSON.stringify(map, null, 2) + '\n');
  return map;
}
export async function writeT4Profile(map) {
  // The file-state global only feeds diagnostic byte counts: null when unmapped.
  const overrides = { ...T4_OVERRIDES, data: { ...T4_OVERRIDES.data, ...(map.data[hex(ZOMBIE_DB_PROFILE.data.fileState)] ? {} : { fileState: null }) } };
  const profile = profileFromAddressMap('t4-campaign', map, ZOMBIE_DB_PROFILE, overrides);
  await writeFile(new URL('build/native-t4-profile.json', root), JSON.stringify(profile, null, 2) + '\n');
  return profile;
}
export function t4Spec(map, profile) {
  const mapped = a => map.code[hex(a)], dvd = Object.fromEntries(Object.entries(BO_DVD).map(([k, v]) => [k, mapped(v)])), globals = Object.fromEntries(Object.entries(BO_DVD_GLOBALS).map(([k, v]) => [k, map.data[hex(v)]]));
  const missing = [...Object.entries(dvd), ...Object.entries(globals)].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`WaW DVD boundary mapping is incomplete: ${missing.join(', ')}.`);
  return {
    ...T4_SPEC, entry: hex(profile.code.outerZone), dbInput: mapped(NATIVE_DATABASE.readInput) ?? undefined,
    dvdBoundaries: [dvd.mount, dvd.readAsync, dvd.readSync, dvd.lowRead].map(Number),
    defines: [`CODTENDO_DVD_MOUNT=${dvd.mount}u`, `CODTENDO_DVD_READ_ASYNC=${dvd.readAsync}u`, `CODTENDO_DVD_READ_SYNC=${dvd.readSync}u`, `CODTENDO_DVD_LOW_READ=${dvd.lowRead}u`,
      `CODTENDO_DVD_SHIFT_GLOBAL=${globals.shift}u`, `CODTENDO_DVD_MOUNT_FLAG=${globals.mountFlag}u`, 'CODTENDO_DVD_TITLE=1', 'CODTENDO_FST_MAX=262144u',
      // OSInitSystemCall stub: 0x20 before the mapped OSInitSystemCall, same 9 words as BO 0x800B4730.
      `CODTENDO_SYSCALL_STUB=0x${(profile.dol.cacheVectors - 0x20).toString(16).toUpperCase()}u`],
    componentEntries: [hex(profile.code.outerZone)],
    extraAddresses: [...new Set([...Object.values(profile.code).flat().filter(Boolean).map(hex), ...Object.values(profile.dol).filter(v => v && v !== profile.dol.osThreadStack && v !== profile.dol.osStartupSetting).map(hex)])],
  };
}

async function grow(map, spec, limit) {
  const growthPath = new URL(`build/${T4_SPEC.growth}`, root);
  for (let round = 0; round < limit; round++) {
    const probe = spawnSync(node, ['tools/probe-t4-zones.mjs', map], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
    const line = probe.stdout.trim().split('\n').pop();
    let report; try { report = JSON.parse(line); } catch { throw new Error(`Probe produced no report:\n${probe.stderr.slice(-3000)}`); }
    if (report.status === 'zones-loaded') { console.log(`${map}: zones loaded after ${round} growth round(s).`); return report; }
    if (!report.missing) { console.log(JSON.stringify(report, null, 2)); return report; }
    const growth = await readFile(growthPath, 'utf8').then(JSON.parse).catch(() => ({ addresses: [] }));
    if (growth.addresses.includes(report.missing)) { console.log('Missing region already selected:', JSON.stringify(report, null, 2)); return report; }
    growth.addresses.push(report.missing);
    await writeFile(growthPath, JSON.stringify(growth, null, 2) + '\n');
    console.log(`round ${round + 1}: ${report.zone} needs ${report.missing} (${growth.addresses.length} growth regions)`);
    await buildSubsetWasm('database-t4', { ...spec, deferVerify: true });
  }
  throw new Error('Growth limit reached.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const map = await writeT4AddressMap(), profile = await writeT4Profile(map), spec = t4Spec(map, profile);
  console.log(`address map: ${Object.keys(map.code).length} code, ${Object.keys(map.data).length} data, ${map.failures.length} unmapped; checks: strings ${map.stringCheck.agree}/${map.stringCheck.disagree.length}, calls ${map.callCheck.agree}/${map.callCheck.disagree.length}`);
  const growIndex = process.argv.indexOf('--grow');
  if (growIndex > 0) {
    const level = process.argv[growIndex + 1] ?? 'mak';
    await buildSubsetWasm('database-t4', { ...spec, deferVerify: true });
    await grow(level, spec, Number(process.env.T4_GROW_LIMIT ?? 400));
  }
  await buildSubsetWasm('database-t4', { ...spec, deferVerify: false });
}
