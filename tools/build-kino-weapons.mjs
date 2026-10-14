import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { findWeaponFieldTable, weaponCombatStats, weaponWorldModel, weaponSoundAliases } from '../web/runtime/native-weapon-fields.mjs';

// Combat stats for every registered Kino weapon, read through the original
// WeaponFullDef field table from the resolved retail DB. Numbers only: no
// retail models, images or code are written. gameplayReady stays false.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const hash = b => createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
try {
  db.installFileTable(fst);
  for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
  const table = findWeaponFieldTable(db.memory);
  let catalog = { weapons: [] };
  try { catalog = JSON.parse(await readFile(new URL('.runtime/customization/catalog.json', root), 'utf8')); } catch {}
  const rigs = new Map(catalog.weapons.map(w => [w.id, !!w.motion && (w.id === 'm1911_zm' || w.animationReady === true)]));
  const weapons = {};
  for (const { name, index } of manifest.nativeArmory) {
    const w = db.describeWeapon(name);
    if (!w) throw new Error(`Registered weapon ${name} has no native definition.`);
    weapons[name] = { index, ...weaponCombatStats(db.memory, w.address, w.definition, table), viewmodelRig: rigs.get(name) === true, worldModel: weaponWorldModel(db.memory, w.definition), sounds: weaponSoundAliases(db.memory, w.address, w.definition, table), viewmodel: w.viewmodels.find(Boolean)?.name ?? null };
  }
  const m = weapons.m1911_zm;
  if (weapons.ak74u_zm.worldModel !== 't5_weapon_ak74u_world_zm' || weapons.ray_gun_zm.worldModel !== 'weapon_usa_ray_gun_zm') throw new Error('Original worldModel links differ from the verified reference.');
  if (m.clipSize !== 8 || m.damage !== 20 || m.fireTime !== 96 || m.startRounds !== 32 || m.maxRounds !== 80) throw new Error('M1911 field-table read differs from the verified reference.');
  const report = { schemaVersion: 1, status: 'original-kino-weapon-stats-from-retail-field-table', source: { fieldTable: '0x' + table.address.toString(16).toUpperCase(), rows: table.rows.length, relSha256: hash(rel), variantBytes: 228 },
    semantics: { ammo: 'ammoCountClipRelative ? count * clipSize : rounds', times: 'milliseconds', damageFalloff: 'damage within maxDamageRange, minDamage beyond minDamageRange, linear between' },
    weapons, gameplayReady: false };
  await writeFile(new URL('build/kino-weapons.json', root), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ weapons: Object.keys(weapons).length, withRigs: Object.values(weapons).filter(w => w.viewmodelRig).length, table: report.source.fieldTable }));
} finally { db.dispose(); }
