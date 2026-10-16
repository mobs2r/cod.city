import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSubsetWasm } from './build-kino-subset-wasm.mjs';
import { matchRelAddresses } from './match-rel-addresses.mjs';
import { profileFromAddressMap } from '../web/runtime/native-database-core.mjs';
import { T4_COLLISION_ADDRESSES } from '../web/runtime/native-collision-core.mjs';
import { T4_SPEC } from './build-t4-database.mjs';

// World at War Wii multiplayer (RVYE52 cod5mp_revf_rel.rel) native DB subset:
// the verified campaign profile (build/native-t4-profile.json, cod5_revf_rel.rel)
// mapped REL->REL into the MP module (same engine generation, same main.dol),
// with its own translated slice (.runtime/dolrecomp-slice/waw-mp, DolRecomp of
// the MP REL), WASM (.runtime/database-t4mp-subset-wasm), growth list, profile
// (build/native-t4mp-profile.json) and status (build/native-t4mp-status.json).
//   node tools/build-t4mp-database.mjs                     map + profile + build + verify
//   node tools/build-t4mp-database.mjs --grow mp_asylum    also grow until the map's zones load
const root = new URL('../', import.meta.url), cwd = fileURLToPath(root), node = process.execPath;
const hex = n => '0x' + (Number(n) >>> 0).toString(16).toUpperCase();
const isRel = n => Number(n) >= 0x80800000 && Number(n) < 0x81000000;
export const T4MP_SPEC = Object.freeze({
  main: T4_SPEC.main, rel: ['dolrecomp-slice', 'waw-mp', 'generated', 'generated'],
  output: 'database-t4mp-subset-wasm', trace: 'database-t4mp-execution-trace.json', growth: 'database-t4mp-subset-growth.json',
  r2: T4_SPEC.r2, r13: T4_SPEC.r13, verifier: 'tools/verify-native-t4mp.mjs',
});
// The MP REL's Sys_IsDatabaseThread (0x80970E00) compares the current thread with thread
// table slot 2 (+8), not the campaign's slot 4 (+16): without it common_mp's DB_FindXAssetHeader
// (0x808C91B4) waits forever for a missing asset (sound 'weap_pickup') instead of using the default.
export const T4MP_DB_THREAD_OFFSET = 8;
// mp_asylum's zone needs ~280 KB more of the second MEM2 zone arena than the 0x90800000 split
// leaves ('Need 279252 more bytes of 'mp_asylum' physical ram'); a 7 MB first arena loads the
// whole MP chain (a 9 MB first arena breaks it the other way).
export const T4MP_ZONE_ARENA_SPLIT = 0x90700000;
const COLLISION_KEYS = ['initializeHunk', 'loadMap', 'boxTrace', 'transformedBoxTrace', 'allocateDvars', 'dvarPool', 'registerBool', 'map'];

export async function writeT4mpAddressMap() {
  const campaign = JSON.parse(await readFile(new URL('build/native-t4-profile.json', root), 'utf8'));
  const code = new Set(), data = new Set();
  for (const v of Object.values(campaign.code)) for (const n of [v].flat()) if (n && isRel(n)) code.add(hex(n));
  for (const [k, v] of Object.entries(campaign.data)) for (const n of [v].flat()) if (n && isRel(n) && k !== 'eventLabels') data.add(hex(n));
  for (const n of campaign.data.eventLabels ?? []) if (isRel(n)) data.add(hex(n));
  for (const k of COLLISION_KEYS) { const n = T4_COLLISION_ADDRESSES[k]; if (n && isRel(n)) (k === 'dvarPool' || k === 'map' ? data : code).add(hex(n)); }
  const tspec = JSON.parse(await readFile(new URL('build/t4-rel-address-map.json', root), 'utf8'));
  const dbInput = tspec.code['0x808C516C']; if (dbInput && isRel(dbInput)) code.add(hex(dbInput));
  const request = { code: [...code].sort(), data: [...data].sort(), sourceRel: 'cod5_revf_rel.rel', targetRel: 'cod5mp_revf_rel.rel', sourceDisc: 'RVYE52', targetDisc: 'RVYE52' };
  await writeFile(new URL('build/t4mp-rel-address-request.json', root), JSON.stringify(request, null, 1) + '\n');
  const result = await matchRelAddresses(request);
  // Evidence overrides: the campaign event structs are a contiguous 0x1C-stride
  // array; events[1..3] match with one delta (0xC5490), so events[0] has it too.
  const events = campaign.data.events ?? [], deltas = events.slice(1).map(e => result.data[hex(e)] ? Number(result.data[hex(e)]) - e : null);
  if (events.length && !result.data[hex(events[0])] && deltas.length && deltas.every(d => d !== null && d === deltas[0])) {
    result.data[hex(events[0])] = hex(events[0] + deltas[0]);
    result.failures = result.failures.filter(f => f.address !== hex(events[0]));
    result.overrides = [...(result.overrides ?? []), { address: hex(events[0]), value: hex(events[0] + deltas[0]), reason: 'event array stride 0x1C, shared delta of events[1..3]' }];
  }
  const map = { schemaVersion: 1, status: result.failures.length ? 'partial' : 'complete', source: 'RVYE52 cod5_revf_rel.rel (verified t4-campaign profile)', target: 'RVYE52 cod5mp_revf_rel.rel', ...result, dbInput: dbInput ? hex(dbInput) : null };
  await writeFile(new URL('build/t4mp-rel-address-map.json', root), JSON.stringify(map, null, 2) + '\n');
  return map;
}
export async function writeT4mpProfile(map) {
  const campaign = JSON.parse(await readFile(new URL('build/native-t4-profile.json', root), 'utf8'));
  // main.dol addresses are shared (same disc); only REL addresses are translated.
  const base = profileFromAddressMap('t4-multiplayer', map, campaign, { zoneRecord: campaign.zoneRecord, memory: { ...campaign.memory, zoneDispatchLimit: 268435456, dbThreadOffset: T4MP_DB_THREAD_OFFSET, zoneArenaSplit: T4MP_ZONE_ARENA_SPLIT }, dol: campaign.dol });
  const mapped = n => !n ? null : !isRel(n) ? n : Number(map.code[hex(n)] ?? map.data[hex(n)] ?? 0) || null;
  const profile = { ...base, collision: Object.fromEntries(COLLISION_KEYS.map(k => [k, mapped(T4_COLLISION_ADDRESSES[k])])) };
  await writeFile(new URL('build/native-t4mp-profile.json', root), JSON.stringify(profile, null, 2) + '\n');
  return profile;
}
export async function t4mpSpec(map, profile) {
  const t4 = JSON.parse(await readFile(new URL('build/native-t4-status.json', root), 'utf8').catch(() => '{}'));
  const tspecMap = JSON.parse(await readFile(new URL('build/t4-rel-address-map.json', root), 'utf8'));
  const dvd = ['0x800C9B40', '0x800C96B0', '0x800C97A0', '0x800CDAD0'].map(a => Number(tspecMap.code[a]));
  const globals = [0x80244680 - 29000, 0x80244680 - 28996].map(a => Number(tspecMap.data[hex(a)]));
  if (dvd.some(n => !n) || globals.some(n => !n)) throw new Error('WaW DVD boundary mapping is incomplete.');
  const dbInput = map.dbInput ? Number(map.code[map.dbInput]) || undefined : undefined;
  return {
    ...T4MP_SPEC, entry: hex(profile.code.outerZone), dbInput, dvdBoundaries: dvd,
    defines: [`CODTENDO_DVD_MOUNT=${dvd[0]}u`, `CODTENDO_DVD_READ_ASYNC=${dvd[1]}u`, `CODTENDO_DVD_READ_SYNC=${dvd[2]}u`, `CODTENDO_DVD_LOW_READ=${dvd[3]}u`,
      `CODTENDO_DVD_SHIFT_GLOBAL=${globals[0]}u`, `CODTENDO_DVD_MOUNT_FLAG=${globals[1]}u`, 'CODTENDO_DVD_TITLE=1', 'CODTENDO_FST_MAX=262144u',
      `CODTENDO_SYSCALL_STUB=0x${(profile.dol.cacheVectors - 0x20).toString(16).toUpperCase()}u`],
    componentEntries: [hex(profile.code.outerZone)],
    extraAddresses: [...new Set([...Object.values(profile.code).flat().filter(Boolean).map(hex), ...Object.values(profile.dol).filter(v => v && v !== profile.dol.osThreadStack && v !== profile.dol.osStartupSetting).map(hex),
      ...['initializeHunk', 'loadMap', 'boxTrace', 'transformedBoxTrace', 'allocateDvars', 'registerBool'].map(k => profile.collision[k]).filter(Boolean).map(hex),
      // Asylum's first populated brush trace reaches VectorSubtract and the
      // native brush leaf trace, previously masked by the overlapping hunk.
      '0x808154C4','0x808E371C'])],
    t4Levels: Object.keys(t4.levels ?? {}),
  };
}

async function grow(level, spec, limit) {
  const growthPath = new URL(`build/${T4MP_SPEC.growth}`, root);
  for (let round = 0; round < limit; round++) {
    const probe = spawnSync(node, ['tools/probe-t4mp-zones.mjs', level], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
    const line = probe.stdout.trim().split('\n').pop();
    let report; try { report = JSON.parse(line); } catch { throw new Error(`Probe produced no report:\n${probe.stderr.slice(-3000)}`); }
    if (report.status === 'zones-loaded') { console.log(`${level}: zones and collision loaded after ${round} growth round(s).`); return report; }
    if (!report.missing) { console.log(JSON.stringify(report, null, 2)); return report; }
    const growth = await readFile(growthPath, 'utf8').then(JSON.parse).catch(() => ({ addresses: [] }));
    if (growth.addresses.includes(report.missing)) { console.log('Missing region already selected:', JSON.stringify(report, null, 2)); return report; }
    growth.addresses.push(report.missing);
    await writeFile(growthPath, JSON.stringify(growth, null, 2) + '\n');
    console.log(`round ${round + 1}: ${report.zone} needs ${report.missing} (${growth.addresses.length} growth regions)`);
    await buildSubsetWasm('database-t4mp', { ...spec, deferVerify: true });
  }
  throw new Error('Growth limit reached.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const map = await writeT4mpAddressMap(), profile = await writeT4mpProfile(map), spec = await t4mpSpec(map, profile);
  console.log(`address map: ${Object.keys(map.code).length} code, ${Object.keys(map.data).length} data, ${map.failures.length} unmapped; checks: strings ${map.stringCheck.agree}/${map.stringCheck.disagree.length}, calls ${map.callCheck.agree}/${map.callCheck.disagree.length}`);
  console.log('collision', JSON.stringify(Object.fromEntries(Object.entries(profile.collision).map(([k, v]) => [k, v && hex(v)]))));
  const growIndex = process.argv.indexOf('--grow');
  if (growIndex > 0) {
    const level = process.argv[growIndex + 1] ?? 'mp_asylum';
    await buildSubsetWasm('database-t4mp', { ...spec, deferVerify: true });
    await grow(level, spec, Number(process.env.T4MP_GROW_LIMIT ?? 400));
  }
  await buildSubsetWasm('database-t4mp', { ...spec, deferVerify: false });
}
