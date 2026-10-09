import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { findT5WeaponVariantDefs } from './analyze-host-weapon-structs.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';

const base = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
const [dol, rel, compressed] = await Promise.all([readFile(new URL('sys/main.dol', base)), readFile(new URL('files/wii_t5zombie_revf_rel.rel', base)), readFile(new URL('files/common_zombie.ff', base))]);
const zone = inflateSync(compressed.subarray(12)), parsed = parseT5WiiZone(zone);
const weapon = findT5WeaponVariantDefs(zone).find(w => w.internalName === (process.argv[2] ?? 'm1911_zm'));
if (!weapon) throw new Error('Weapon variant not found in original common Zombies fastfile.');
const runtime = await factory(), db = createNativeDatabase(runtime, dol, rel);
try {
  db.initializePools();
  const result = db.loadWeaponVariant(zone.subarray(weapon.bodyOffset), parsed.scriptStrings.length);
  const bytes = db.memory.view(result.weaponDefAddress, 2448);
  await writeFile(new URL('../.runtime/database-subset-wasm/weapondef.bin', import.meta.url), bytes);
  console.log(JSON.stringify({ weapon, nativeLoad: result }, null, 2));
} catch (error) { console.error(error.message, db.inputStats()); process.exitCode = 1; }
finally { db.dispose(); }
