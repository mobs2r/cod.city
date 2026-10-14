import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { parseEntityString, readNativeStringTable } from '../web/runtime/native-map-ents.mjs';

// Kino buyables from original sources: costs/rules from the extracted retail
// GSC (maps/_zombiemode_weapons.gsc, maps/zombie_theater.gsc), overrides from
// the original mp/zombiemode.csv string table, positions from the verified
// MapEnts text. Output holds numbers, names and positions only.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const scripts = new URL('.runtime/kino-dependencies/scripts/', root), hash = b => createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const weaponsGsc = await readFile(new URL('common_level_temp_zombie.ff/maps/_zombiemode_weapons.gsc', scripts), 'utf8');
const theaterGsc = await readFile(new URL('zombie_theater_temp.ff/maps/zombie_theater.gsc', scripts), 'utf8');
const bowieGsc = await readFile(new URL('common_level_temp_zombie.ff/maps/_zombiemode_bowie.gsc', scripts), 'utf8');
const vec = s => s.trim().split(/\s+/).map(Number);
const roundUpToTen = n => Math.ceil(n / 10) * 10; // _zombiemode_utility round_up_to_ten

// add_zombie_weapon( name, upgrade, hint, cost, vo, voResp, ammo_cost )
const added = new Map();
for (const m of weaponsGsc.matchAll(/^add_zombie_weapon\(\s*"([a-z0-9_]+)",\s*(?:"([a-z0-9_]+)"|undefined),\s*&"([A-Z0-9_]+)",\s*(\d+),\s*"([a-z_]*)",\s*"[^"]*",\s*(\d+|undefined)\s*\);/gm))
  added.set(m[1], { upgrade: m[2] ?? null, hint: m[3], cost: Number(m[4]), vo: m[5], ammoCost: m[6] === 'undefined' ? null : Number(m[6]) });
// include_weapon( name, in_box = true, collector )
const included = new Map();
for (const m of theaterGsc.matchAll(/include_weapon\(\s*"([a-z0-9_]+)"(?:,\s*(true|false))?(?:,\s*(true|false))?\s*\);/g)) included.set(m[1], { inBox: m[2] !== 'false' });
const limited = Object.fromEntries([...theaterGsc.matchAll(/add_limited_weapon\(\s*"([a-z0-9_]+)",\s*(\d+)\s*\)/g)].map(m => [m[1], Number(m[2])]));
if (added.size < 25 || included.size < 40) throw new Error('Original weapon script declarations changed.');

const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
let table;
try {
  db.installFileTable(fst);
  for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
  table = readNativeStringTable(db.memory, db.findAsset(38, 'mp/zombiemode.csv').address);
} finally { db.dispose(); }
const tableRow = name => table.table.find(r => r[0] === name);

// add_zombie_weapon: table cost (col 1) and ammo cost (col 2) override script
// values; ammo defaults to round_up_to_ten(cost * 0.5).
const weapons = {};
for (const [name, inc] of included) {
  const a = added.get(name); if (!a) continue; // upgraded variants carry no buy entry
  const row = tableRow(name);
  let cost = a.cost, ammoCost = a.ammoCost;
  if (row?.[1]) cost = roundUpToTen(Number(row[1]));
  if (row?.[2]) ammoCost = roundUpToTen(Number(row[2]));
  if (ammoCost === null) ammoCost = roundUpToTen(Math.trunc(cost * .5));
  weapons[name] = { cost, ammoCost, upgrade: a.upgrade, hint: a.hint, inBox: inc.inBox, limit: limited[name] ?? null, tableOverride: !!(row?.[1] || row?.[2]) };
}

const pak = await readFile(new URL('files/zombie_theater.pak', host)), s = manifest.mapEnts.stream, entsBytes = pak.subarray(s.offset, s.offset + s.size);
if (hash(entsBytes) !== s.sha256) throw new Error('MapEnts stream differs from verification.');
const entities = parseEntityString(new TextDecoder('latin1').decode(entsBytes));
// Several targetnames are shared by a script_model and its clip brush (e.g.
// vending_revive: the machine at the floor plus a centred "*276" clip); the
// model piece wins so props sit at the model's own origin and angles.
const byTarget = new Map();
for (const e of entities) if (e.targetname && (!byTarget.has(e.targetname) || (e.classname === 'script_model' && byTarget.get(e.targetname).classname !== 'script_model'))) byTarget.set(e.targetname, e);
// weapon_upgrade triggers (init_weapon_upgrade) and the claymore purchase trigger.
const wallBuys = entities.filter(e => e.classname === 'trigger_use' && e.zombie_weapon_upgrade && ['weapon_upgrade', 'claymore_purchase'].includes(e.targetname)).map(e => {
  const weapon = e.zombie_weapon_upgrade, info = weapons[weapon];
  if (!info) throw new Error(`Wall buy ${weapon} is not an included zombie weapon.`);
  const model = byTarget.get(e.target);
  return { weapon, origin: vec(e.origin), brushModel: e.model, kind: e.targetname === 'claymore_purchase' ? 'claymore' : 'weapon', cost: info.cost, ammoCost: weapon === 'frag_grenade_zm' || weapon === 'claymore_zm' ? info.cost : info.ammoCost,
    wallModel: model ? { origin: vec(model.origin), angles: model.angles ? vec(model.angles) : [0, 0, 0] } : null };
});

// Bowie has a separate retail script/trigger, not zombie_weapon_upgrade.
// It changes ps.meleeWeapon and never occupies either firearm slot.
const bowieCost = Number(theaterGsc.match(/level\.bowie_cost\s*=\s*(\d+)/)?.[1] ?? bowieGsc.match(/else\s*\{\s*cost\s*=\s*(\d+)/)?.[1]);
if (!Number.isSafeInteger(bowieCost) || bowieCost < 1) throw Error('Original Bowie cost is unresolved.');
for (const e of entities.filter(e => e.classname === 'trigger_use' && e.targetname === 'bowie_upgrade')) {
  const model = byTarget.get(e.target);
  wallBuys.push({ weapon: 'bowie_knife_zm', kind: 'melee', cost: bowieCost, ammoCost: 0, origin: vec(e.origin), brushModel: e.model,
    wallModel: model ? { origin: vec(model.origin), angles: model.angles ? vec(model.angles) : [0, 0, 0] } : null });
}

// Mystery Box chests (treasure_chest_init / get_chest_pieces): trigger ->
// lid -> origin -> box by target links; rubble by script_noteworthy within
// 100 units of the trigger.
const angles = e => e.angles ? vec(e.angles) : [0, 0, 0];
const piece = e => ({ model: e.model ?? null, origin: vec(e.origin), angles: angles(e) });
const chests = entities.filter(e => e.targetname === 'treasure_chest_use').map(e => {
  const lid = byTarget.get(e.target), org = lid && byTarget.get(lid.target), box = org && byTarget.get(org.target);
  if (!lid || !org || !box) throw new Error(`Chest ${e.script_noteworthy} pieces are incomplete.`);
  const origin = vec(e.origin);
  const rubble = entities.filter(r => r.script_noteworthy === e.script_noteworthy + '_rubble' && vec(r.origin).reduce((n, v, i) => n + (v - origin[i]) ** 2, 0) < 10000).map(piece);
  return { name: e.script_noteworthy, origin, brushModel: e.model, cost: Number(e.zombie_cost ?? 950), startExclude: e.start_exclude === '1',
    lid: piece(lid), org: piece(org), box: { ...piece(box), behind: box.script_string === 'behind' }, rubble };
});
if (chests.length !== 9 || !chests.some(c => c.startExclude)) throw new Error('Original Kino chest set changed.');
// Pack-a-Punch (vending_weapon_upgrade): trigger -> perk machine model.
const papTrigger = entities.find(e => e.targetname === 'zombie_vending_upgrade'), papMachine = papTrigger && byTarget.get(papTrigger.target);
if (!papMachine) throw new Error('Original Pack-a-Punch entities are missing.');
const packAPunch = { origin: vec(papTrigger.origin), brushModel: papTrigger.model, cost: 5000, timeout: 15, machine: piece(papMachine) };
// Power (zombie_theater.gsc electric_switch / wait_for_power).
const powerTrigger = entities.find(e => e.targetname === 'use_elec_switch'), powerHandle = byTarget.get('elec_switch');
if (!powerTrigger || !powerHandle) throw new Error('Original power switch entities are missing.');
const power = { origin: vec(powerTrigger.origin), brushModel: powerTrigger.model, handle: piece(powerHandle) };
// Perk machines (zombie_vending triggers), positioned for milestone 6.
const perks = entities.filter(e => e.targetname === 'zombie_vending').map(e => ({ perk: e.script_noteworthy, origin: vec(e.origin), brushModel: e.model, machine: piece(byTarget.get(e.target)) }));

// Barriers (_zombiemode_blockers.gsc blocker_init): each exterior_goal
// struct targets a clip, its board chunks (script_brushmodel "*N") and the
// rebuild trigger_location struct (radius/height).
const windows = entities.filter(e => e.targetname === 'exterior_goal' && e.target).map(goal => {
  const targets = entities.filter(t => t.targetname === goal.target);
  const clip = targets.find(t => t.script_noteworthy === 'clip'), place = targets.find(t => t.classname === 'script_struct');
  const chunks = targets.filter(t => t.classname === 'script_brushmodel' && t !== clip).map(t => ({ model: Number(t.model.slice(1)), origin: vec(t.origin), angles: angles(t), noteworthy: t.script_noteworthy ?? null, parameters: t.script_parameters ?? null }));
  if (!clip || !place || !chunks.length || chunks.some(c => !Number.isInteger(c.model))) throw new Error(`Barrier ${goal.target} pieces are incomplete.`);
  return { name: goal.target, origin: vec(goal.origin), angles: angles(goal), cost: Number(goal.zombie_cost ?? 10), clip: Number(clip.model.slice(1)),
    trigger: { origin: vec(place.origin), radius: Number(place.radius ?? 96), height: Number(place.height ?? 96) }, chunks };
});
// Doors (_zombiemode_blockers.gsc door_init / door_classify): zombie_door
// triggers grouped by target (all triggers sharing a target open together).
// Pieces: clip (script_noteworthy "clip"), rotate (script_angles), move
// (script_vector); transition 1 s unless script_transition_time.
const doorGroups = new Map();
for (const t of entities.filter(e => e.targetname === 'zombie_door')) {
  if (!doorGroups.has(t.target)) {
    const pieces = entities.filter(p => p.targetname === t.target && p.classname === 'script_brushmodel').map(p => {
      const kind = p.script_noteworthy === 'clip' ? 'clip' : p.script_string ?? (p.script_angles ? 'rotate' : p.script_vector ? 'move' : 'static');
      return { model: Number(p.model.slice(1)), origin: vec(p.origin), angles: angles(p), kind, scriptAngles: p.script_angles ? vec(p.script_angles) : null, scriptVector: p.script_vector ? vec(p.script_vector) : null, time: Number(p.script_transition_time ?? 1) };
    });
    if (!pieces.length) throw new Error(`Door ${t.target} has no pieces.`);
    doorGroups.set(t.target, { target: t.target, pieces, triggers: [] });
  }
  doorGroups.get(t.target).triggers.push({ origin: vec(t.origin), model: Number(t.model.slice(1)), cost: Number(t.zombie_cost ?? 1000), kind: t.script_noteworthy ?? 'default', flags: t.script_flag ? t.script_flag.split(',') : [] });
}
const doors = [...doorGroups.values()];
// Traps (_zombiemode_traps.gsc trap_init): each zombie_trap trigger_multiple is
// the damage volume; its target names the use triggers, zapper handles and
// cage lights. No zombie_cost key on Kino -> 1000; power required; duration 40,
// cooldown 60 (trap_activate_electric / _fire).
const traps = entities.filter(e => e.targetname === 'zombie_trap').map(e => {
  const parts = entities.filter(p => p.targetname === e.target);
  const piece = p => ({ classname: p.classname, model: p.model ?? null, origin: vec(p.origin), angles: angles(p), noteworthy: p.script_noteworthy ?? null });
  return { type: e.script_noteworthy, name: e.script_string ?? e.target, target: e.target, volume: { model: Number(e.model.slice(1)), origin: vec(e.origin) }, cost: Number(e.zombie_cost ?? 1000), duration: 40, cooldown: 60,
    uses: parts.filter(p => p.classname === 'trigger_use').map(p => ({ model: Number(p.model.slice(1)), origin: vec(p.origin) })),
    handles: parts.filter(p => p.model === 'zombie_zapper_handle').map(piece), lights: parts.filter(p => p.model === 'zombie_zapper_cagelight').map(piece), fx: parts.filter(p => p.classname === 'script_struct').map(p => vec(p.origin)) };
});
if (traps.length !== 5 || traps.filter(t => t.type === 'electric').length !== 4 || traps.some(t => !t.uses.length || t.handles.length !== 2 || t.lights.length !== 2)) throw new Error('Original Kino trap set changed.');
// Teleporter (zombie_theater_teleporter.gsc): stage core pad -> foyer link pad,
// cost 0, transport delay 1.8, projection room 30 s, cooldown 90, relink after.
const core = entities.find(e => e.targetname === 'trigger_teleport_pad_0'), linkPad = core && entities.find(e => e.targetname === core.target);
const structsNamed = re => entities.filter(e => ['script_struct', 'script_origin'].includes(e.classname) && re.test(e.targetname ?? '')).map(e => ({ name: e.targetname, origin: vec(e.origin), angles: angles(e) })).sort((a, b) => a.name.localeCompare(b.name));
if (!core || !linkPad) throw new Error('Original Kino teleporter entities are missing.');
const teleporter = { core: { model: Number(core.model.slice(1)), origin: vec(core.origin) }, linkPad: { model: linkPad.model?.startsWith('*') ? Number(linkPad.model.slice(1)) : null, origin: vec(linkPad.origin) },
  cost: 0, delay: 1.8, projectionSeconds: 30, bonusSeconds: 4, bonusChance: 75, cooldown: 90, nukeRange: 300,
  projection: structsNamed(/^projroom_teleport_player\d$/), bonus: structsNamed(/^ee_teleport_player\d$/), theater: structsNamed(/^theater_teleport_player\d$/),
  pois: entities.filter(e => /^teleporter_poi\d$/.test(e.targetname ?? '')).map(e => ({ name: e.targetname, origin: vec(e.origin) })) };
if (!teleporter.projection.length || !teleporter.theater.length) throw new Error('Original Kino teleporter destinations are missing.');
if (doors.length < 8) throw new Error('Original Kino door set changed.');
// Every surfaced script_brushmodel, with the hides the Kino scripts apply at start.
const startHidden = new Set(['screen_image', 'teleporter_link_cable_on', 'theater_extracam_screen']);
const brushEntities = entities.filter(e => e.classname === 'script_brushmodel' && e.model?.startsWith('*')).map(e => ({ model: Number(e.model.slice(1)), origin: vec(e.origin), angles: angles(e), targetname: e.targetname ?? null, noteworthy: e.script_noteworthy ?? null, hidden: startHidden.has(e.targetname) }));

const report = { schemaVersion: 1, status: 'original-kino-buyables', sources: {
  weaponsGsc: { path: 'common_level_temp_zombie.ff/maps/_zombiemode_weapons.gsc', sha256: hash(weaponsGsc) },
  theaterGsc: { path: 'zombie_theater_temp.ff/maps/zombie_theater.gsc', sha256: hash(theaterGsc) },
  bowieGsc: { path: 'common_level_temp_zombie.ff/maps/_zombiemode_bowie.gsc', sha256: hash(bowieGsc) },
  mapEnts: s.sha256, stringTable: 'mp/zombiemode.csv' },
  rules: { weaponLimit: 2, upgradedAmmoCost: 4500, ammoRefill: 'GiveStartAmmo when stock < WeaponStartAmmo', grenadeAmmoCost: 'cost' },
  weapons, wallBuys, chests, packAPunch, power, perks, windows, doors, brushEntities, traps, teleporter,
  box: { randomStart: /level\.random_pandora_box_start\s*=\s*true/.test(theaterGsc), limited },
  gameplayReady: false };
await writeFile(new URL('build/kino-map.json', root), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ weapons: Object.keys(weapons).length, wallBuys: wallBuys.map(w => `${w.weapon}:${w.cost}/${w.ammoCost}`).join(' '), chests: chests.map(c => `${c.name}${c.startExclude ? '*' : ''}:${c.rubble.length}`).join(' '), perks: perks.map(p => p.perk).join(' '), windows: windows.length, boards: windows.reduce((n, w) => n + w.chunks.length, 0), brushEntities: brushEntities.length, doors: doors.map(d => d.target + ':' + d.triggers.map(t => t.kind === 'electric_door' ? 'power' : t.cost).join('/') + ':' + d.pieces.map(p => p.kind[0]).join('')).join(' ') }));
