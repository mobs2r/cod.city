import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { probeMpZones } from './probe-mp-zones.mjs';
import { findWeaponFieldTable, weaponCombatStats, weaponWorldModel } from '../web/runtime/native-weapon-fields.mjs';

// Multiplayer weapon stats read through the multiplayer REL's own WeaponFullDef
// field table, from the weapons registered by a map's original zone chain.
// Each weapon also records its first-person model; a Wii viewmodel rig in the
// local armory bundle is linked only when the model names are identical
// (same Wii asset), never by a guessed mapping. Numbers only are written.
const root = new URL('../', import.meta.url), map = process.argv[2] ?? 'mp_nuked';
const hash = b => createHash('sha256').update(b).digest('hex');
const report = await probeMpZones(map);
if (report.status !== 'collision-loaded') throw new Error(`${map}: ${report.status} (${report.message})`);
const db = report.db;
try {
  const table = findWeaponFieldTable(db.memory);
  let catalog = { weapons: [] };
  try { catalog = JSON.parse(await readFile(new URL('.runtime/customization/catalog.json', root), 'utf8')); } catch {}
  let kino = { weapons: {} };
  try { kino = JSON.parse(await readFile(new URL('build/kino-weapons.json', root), 'utf8')); } catch {}
  // Rig model names from the Zombies field-table build (viewmodel per weapon id).
  const names = new Set();
  for (const zone of report.loaded) for (const w of db.zoneAssets(zone, 24)) if (w.name && w.name !== 'none') names.add(w.name);
  const weapons = {};
  for (const name of [...names].sort()) {
    const w = db.describeWeapon(name);
    if (!w) continue;
    const viewmodel = w.viewmodels.find(Boolean)?.name ?? null;
    weapons[name] = { ...weaponCombatStats(db.memory, w.address, w.definition, table), viewmodel, hands: w.hands?.name ?? null, worldModel: weaponWorldModel(db.memory, w.definition) };
  }
  // Link rigs: a Zombies armory entry whose weapon uses the same viewmodel XModel.
  const zombieViewmodels = Object.fromEntries(Object.entries(kino.weapons).map(([id, w]) => [id, w.viewmodel ?? null]));
  const hasRig = id => catalog.weapons.some(c => c.id === id && c.motion);
  for (const [name, w] of Object.entries(weapons)) {
    const rig = Object.entries(zombieViewmodels).find(([id, vm]) => vm === w.viewmodel && hasRig(id));
    w.rig = rig ? rig[0] : null;
    // Multiplayer viewmodels (*_mp XModels) are not in the armory bundle yet.
    // Until they are decoded, the same weapon's Wii Zombies rig stands in
    // (labelled rigStandIn; stats stay the multiplayer ones).
    const base = name.replace(/_mp$/, '');
    w.rigStandIn = !w.rig && hasRig(`${base}_zm`) ? `${base}_zm` : null;
  }
  const rel = await readFile(new URL('.runtime/host/SC7E52/DATA/files/wii_t5mp_revf_rel.rel', root));
  const out = { schemaVersion: 1, status: 'original-multiplayer-weapon-stats-from-retail-field-table', map, source: { fieldTable: '0x' + table.address.toString(16).toUpperCase(), rows: table.rows.length, relSha256: hash(rel) }, weapons, gameplayReady: false };
  await writeFile(new URL('build/mp-weapons.json', root), JSON.stringify(out, null, 2) + '\n');
  console.log(JSON.stringify({ weapons: Object.keys(weapons).length, withRigs: Object.values(weapons).filter(w => w.rig).length, standIns: Object.entries(weapons).filter(([, w]) => w.rigStandIn).map(([n]) => n), table: out.source.fieldTable, sample: Object.fromEntries(['m16_mp', 'ak47_mp', 'm1911_mp', 'famas_mp', 'knife_mp', 'frag_grenade_mp'].filter(n => weapons[n]).map(n => [n, { damage: weapons[n].damage, minDamage: weapons[n].minDamage, fireTime: weapons[n].fireTime, clip: weapons[n].clipSize, viewmodel: weapons[n].viewmodel, rig: weapons[n].rig, type: weapons[n].weaponType }])) }, null, 1));
} finally { db.dispose(); }
