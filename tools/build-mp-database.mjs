import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSubsetWasm } from './build-kino-subset-wasm.mjs';
import { matchRelAddresses } from './match-rel-addresses.mjs';
import { ZOMBIE_DB_PROFILE, profileFromAddressMap } from '../web/runtime/native-database-core.mjs';
import { NATIVE_DATABASE } from '../web/runtime/native-database.mjs';
import { MP_COLLISION_ADDRESSES } from '../web/runtime/native-collision-core.mjs';

// Multiplayer native DB subset. Own WASM (.runtime/database-mp-subset-wasm),
// own growth list, own profile and own status file; the Kino database subset
// and build/native-database-status.json are never read for writing here.
//   node tools/build-mp-database.mjs            map + profile + build + verify
//   node tools/build-mp-database.mjs --grow mp_nuked   also grow until the map's zones load
const root = new URL('../', import.meta.url), cwd = fileURLToPath(root);
const hex = n => '0x' + (Number(n) >>> 0).toString(16).toUpperCase();
const node = process.execPath;
// Zombie-REL addresses the native components use (collision, weapons, player
// movement, model streams). They are mapped too, so later MP components reuse
// the same map; the loader profile itself is only the DB lifecycle subset.
const COMPONENT_ENTRIES = ['0x80A1CB5C', '0x80A209FC', '0x80838BA4', '0x808370A8', '0x800CDAD0', '0x808DC700', '0x80A1CBE8', '0x80A32480', '0x80C1DBB0'];
const ZOMBIE_EXTRAS = ['0x808DDBF8', '0x808C516C', '0x808CA6D0', '0x808CB5E0', '0x80004350', '0x8005DE50', '0x80BC7514', '0x808D5D1C', '0x80A9E988', '0x800C5F80', '0x808DA004', '0x80A9AEAC', '0x800B4AD0', '0x80A8B0B4', '0x800AA890', '0x800A9410', '0x80B627B0', '0x80B5AF48', '0x80B5D134', '0x8005D434', '0x80064258', '0x8006D310'];
const ZOMBIE_DATA = [0x80e60000 - 21168, 0x80e60000 + 11648, 0x80e40000 - 24248 + 1636, 0x80e60000 + 12168, 0x80e40000 - 22284, 0x80e5aa48, 0x80f20000 + 17608 + 13616, 0x80eeb030, 0x80d922b0, 0x80ed4300, 0x80e16038, 0x80e16048, 0x80d60000 - 16928];
export const MP_SPEC = Object.freeze({
  main: ['dolrecomp-slice', 'main', 'generated'], rel: ['dolrecomp-slice', 'multiplayer', 'generated'],
  output: 'database-mp-subset-wasm', trace: 'database-mp-execution-trace.json', growth: 'database-mp-subset-growth.json',
  r2: '0x802459C0', r13: '0x80244680',
});

function profileAddresses(profile) {
  const code = new Set(), data = new Set();
  for (const v of Object.values(profile.code)) for (const n of [v].flat()) code.add(hex(n));
  for (const [k, v] of Object.entries(profile.data)) if (k !== 'eventLabels') for (const n of [v].flat()) data.add(hex(n));
  data.add(hex(profile.data.eventLabels[0]));
  return { code, data };
}

export async function writeAddressMap() {
  const { code, data } = profileAddresses(ZOMBIE_DB_PROFILE);
  for (const n of Object.values(NATIVE_DATABASE)) code.add(hex(n));
  for (const a of [...COMPONENT_ENTRIES, ...ZOMBIE_EXTRAS]) code.add(hex(a));
  for (const a of ZOMBIE_DATA) data.add(hex(a));
  const request = { code: [...code].sort(), data: [...data].sort() };
  await writeFile(new URL('build/mp-rel-address-request.json', root), JSON.stringify(request, null, 1) + '\n');
  const result = await matchRelAddresses(request);
  const map = { schemaVersion: 1, status: result.failures.length ? 'partial' : 'complete', source: 'wii_t5zombie_revf_rel.rel', target: 'wii_t5mp_revf_rel.rel', ...result };
  await writeFile(new URL('build/mp-rel-address-map.json', root), JSON.stringify(map, null, 2) + '\n');
  if (map.stringCheck.disagree.length || map.callCheck.disagree.length) throw new Error('REL address map failed its string/call-graph cross-checks; see build/mp-rel-address-map.json.');
  return map;
}

// Summit's zone runs past 0x92D9C000, where CM_LoadMap's high-side allocation
// lands with the default 0x93000000 arena end, and overwrote its clip map
// (aabb trees and brushes: 47 of 58 spawns had no floor). The arena extends to
// the loader tables, as for World at War.
export const MP_PROFILE_OVERRIDES = Object.freeze({ memory: Object.freeze({ zoneArenaEnd: 0x93700000 }) });
export async function writeProfile(map) {
  const profile = profileFromAddressMap('multiplayer', map, ZOMBIE_DB_PROFILE, MP_PROFILE_OVERRIDES);
  await writeFile(new URL('build/native-mp-profile.json', root), JSON.stringify(profile, null, 2) + '\n');
  return profile;
}

export async function mpSpec(map, profile) {
  const mapped = a => map.code[hex(a)];
  return {
    ...MP_SPEC,
    entry: hex(profile.code.outerZone),
    dbInput: mapped(NATIVE_DATABASE.readInput),
    componentEntries: [profile.code.outerZone].map(hex),
    extraAddresses: [...new Set([...Object.values(profile.code).flat().map(hex), ...Object.values(NATIVE_DATABASE).map(mapped), ...ZOMBIE_EXTRAS.map(mapped),
      ...Object.entries(MP_COLLISION_ADDRESSES).filter(([k]) => !['dvarPool', 'doubleSidedDvar', 'doubleSidedName', 'map'].includes(k)).map(([, a]) => hex(a))].filter(Boolean))],
  };
}

// buildSubsetWasm re-runs tools/verify-native-mp.mjs (build/native-mp-status.json)
// after every database-mp link; only grow rounds defer, and grow always ends here.
export async function buildMpDatabase(spec) {
  await buildSubsetWasm('database-mp', { ...spec, deferVerify: false });
}

// --grow: zones + collision (probe-mp-zones). --grow-clip: also the world,
// entities and player-hull traces through brush entities (probe-mp-world).
async function grow(map, spec, limit, { clip = false } = {}) {
  const growthPath = new URL(`build/${MP_SPEC.growth}`, root);
  const command = clip ? ['tools/probe-mp-world.mjs', map, '--grow-report'] : ['tools/probe-mp-zones.mjs', map];
  for (let round = 0; round < limit; round++) {
    const probe = spawnSync(node, command, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
    const line = probe.stdout.trim().split('\n').pop();
    let report; try { report = JSON.parse(line); } catch { throw new Error(`Probe produced no report:\n${probe.stderr.slice(-3000)}`); }
    if (report.status === (clip ? 'clip-verified' : 'collision-loaded')) { console.log(`${map}: ${clip ? 'clip traces' : 'zones and collision'} complete after ${round} growth round(s).`); return report; }
    if (!report.missing || report.missing === hex(spec.comError ?? 0)) { console.log(JSON.stringify(report, null, 2)); return report; }
    const growth = await readFile(growthPath, 'utf8').then(JSON.parse).catch(() => ({ addresses: [] }));
    if (growth.addresses.includes(report.missing)) { console.log('Missing region already selected:', JSON.stringify(report, null, 2)); return report; }
    growth.addresses.push(report.missing);
    await writeFile(growthPath, JSON.stringify(growth, null, 2) + '\n');
    console.log(`round ${round + 1}: ${report.zone} needs ${report.missing} (${growth.addresses.length} growth regions)`);
    await buildSubsetWasm('database-mp', { ...spec, deferVerify: true });
  }
  throw new Error('Growth limit reached.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const map = await writeAddressMap();
  const profile = await writeProfile(map), spec = await mpSpec(map, profile);
  console.log(`address map: ${Object.keys(map.code).length} code, ${Object.keys(map.data).length} data, ${map.failures.length} unmapped (not used by the loader profile)`);
  const clip = process.argv.includes('--grow-clip'), growIndex = Math.max(process.argv.indexOf('--grow'), process.argv.indexOf('--grow-clip'));
  if (growIndex > 0) {
    const map = process.argv[growIndex + 1] ?? 'mp_nuked';
    await buildSubsetWasm('database-mp', { ...spec, deferVerify: true });
    await grow(map, { ...spec, comError: profile.code.comError }, Number(process.env.MP_GROW_LIMIT ?? 400), { clip });
    // Final verified build: every recorded map plus the one just grown.
    await buildSubsetWasm('database-mp', { ...spec, deferVerify: true });
    const verified = spawnSync(node, ['tools/verify-native-mp.mjs', map], { cwd, stdio: 'inherit', windowsHide: true });
    if (verified.status !== 0) throw new Error('Multiplayer native verification failed after the grow loop.');
  } else await buildMpDatabase(spec);
}
