import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ZOMBIE_DB_PROFILE, profileFromAddressMap, DEFAULT_ZONE_RECORD, DEFAULT_ZONE_ARENA_END } from '../web/runtime/native-database-core.mjs';
import { NATIVE_DATABASE } from '../web/runtime/native-database.mjs';
import { MP_COLLISION_ADDRESSES } from '../web/runtime/native-collision-core.mjs';

const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/files/', root);
const hex = n => '0x' + (n >>> 0).toString(16).toUpperCase();

test('the zombie DB profile matches the verified Kino loader constants', () => {
  for (const key of ['allocatePools', 'initializePools', 'initializeArena', 'initializeMutexes']) assert.equal(ZOMBIE_DB_PROFILE.code[key], NATIVE_DATABASE[key]);
  // An identity map reproduces the zombie profile exactly.
  const identity = { code: new Proxy({}, { get: (_, k) => k }), data: new Proxy({}, { get: (_, k) => k }) };
  assert.deepEqual(JSON.parse(JSON.stringify(profileFromAddressMap('zombie', identity))), JSON.parse(JSON.stringify(ZOMBIE_DB_PROFILE)));
  assert.throws(() => profileFromAddressMap('x', { code: {}, data: {} }), /missing \d+ loader address/);
});

test('the multiplayer profile is anchored by the multiplayer REL itself', async context => {
  let map, mp;
  try { map = JSON.parse(await readFile(new URL('build/mp-rel-address-map.json', root), 'utf8')); mp = await readFile(new URL('wii_t5mp_revf_rel.rel', host)); }
  catch (e) { if (e.code === 'ENOENT') return context.skip('Local retail inputs or the address map are unavailable.'); throw e; }
  const { load } = await import('../tools/match-rel-addresses.mjs');
  const img = load(mp), text = a => { let s = ''; for (let n = 0; n < 64; n++) { const b = (img.word(((a + n) & ~3) >>> 0) >>> (24 - 8 * ((a + n) & 3))) & 255; if (!b) break; s += String.fromCharCode(b); } return s; };
  assert.deepEqual(map.stringCheck.disagree, []); assert.deepEqual(map.callCheck.disagree, []);
  const profile = profileFromAddressMap('multiplayer', map);
  // Look-alike functions the masked match alone got wrong, fixed by their literals.
  assert.equal(hex(profile.code.allocatePools), '0x8093C8B0');
  assert.equal(hex(profile.code.dbThreadInit), '0x80AA305C');
  assert.deepEqual(profile.data.eventLabels.map(text), ['wakeDatabaseEvent', 'databaseCompletedEvent', 'databaseCompletedEvent2', 'resumedDatabaseEvent']);
  assert.equal(text(MP_COLLISION_ADDRESSES.doubleSidedName), 'doublesided_raycasts');
  // Dvar_Init in the multiplayer REL stores its pool at base 0x80FE40E0 + 0x39E0.
  const init = MP_COLLISION_ADDRESSES.allocateDvars;
  assert.equal(img.word(init + 16), 0x3fe080fe); assert.equal(img.word(init + 20), 0x3bff40e0); assert.equal(img.word(init + 60) & 0xffff, 0x39e0);
  for (const value of Object.values(profile.code).flat()) assert.ok(value < 0x80800000 || img.inText(value), hex(value));
});

test('zone record layout: BO default (72 bytes, loaded byte) and the WaW override (68 bytes, flags)', async () => {
  assert.deepEqual(DEFAULT_ZONE_RECORD, { stride: 72, loadedByte: 68, flagsOffset: null });
  const identity = { code: new Proxy({}, { get: (_, k) => k }), data: new Proxy({}, { get: (_, k) => k }) };
  assert.equal(profileFromAddressMap('zombie', identity).zoneRecord, undefined, 'profiles without an override use the default');
  const { T4_OVERRIDES } = await import('../tools/build-t4-database.mjs');
  assert.deepEqual(T4_OVERRIDES.zoneRecord, { stride: 68, loadedByte: null, flagsOffset: 64 });
  assert.deepEqual(profileFromAddressMap('t4', identity, ZOMBIE_DB_PROFILE, { zoneRecord: T4_OVERRIDES.zoneRecord }).zoneRecord, T4_OVERRIDES.zoneRecord);
  // mak's 28.5 MB of zone blocks overran the BO arena end into the fastfile read ring.
  assert.equal(DEFAULT_ZONE_ARENA_END, 0x93000000);
  const t4 = profileFromAddressMap('t4', identity, ZOMBIE_DB_PROFILE, { memory: T4_OVERRIDES.memory });
  assert.equal(t4.memory.zoneArenaEnd, 0x93700000); assert.equal(profileFromAddressMap('zombie', identity).memory, undefined);
});
