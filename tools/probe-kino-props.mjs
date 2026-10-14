import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { readNativeCharacterModel, flattenCharacterModel, readNativeModelBounds } from '../web/runtime/native-xmodel.mjs';
import { readNativeStaticModels } from '../web/runtime/native-world.mjs';

// Kino prop XModels (Mystery Box, Pack-a-Punch, power, perk machines and the
// world models the box / Pack-a-Punch float) decoded from the resolved
// retail DB, with streamed geometry bound by the original .xgm callback.
// Every model's decoded LOD0 bounds must equal the bounds in its own header.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const hash = b => createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const weapons = JSON.parse(await readFile(new URL('build/kino-weapons.json', root), 'utf8')).weapons;
const map = JSON.parse(await readFile(new URL('build/kino-map.json', root), 'utf8'));
const fixed = ['zombie_treasure_box', 'zombie_treasure_box_lid', 'zombie_coast_bearpile', 'zombie_teddybear', 'zombie_vending_packapunch', 'zombie_vending_packapunch_on', 'zombie_power_lever_handle',
  ...['jugg', 'sleight', 'revive', 'doubletap'].flatMap(p => [`zombie_vending_${p}`, `zombie_vending_${p}_on`]),
  // Traps (zapper handles, cage lights) and thrown offhands (cymbal monkey bomb, frag world model).
  'zombie_zapper_handle', 'zombie_zapper_cagelight_red', 'zombie_zapper_cagelight_green', 'weapon_zombie_monkey_bomb', 'weapon_m67_grenade', 'weapon_claymore_no_legs_zm'];
const weaponNames = new Set();
for (const [name, info] of Object.entries(map.weapons)) if (info.inBox || info.upgrade) { weaponNames.add(name); if (info.upgrade) weaponNames.add(info.upgrade); }
const worldModels = [...new Set([...weaponNames].map(n => weapons[n]?.worldModel).filter(Boolean))].sort();
const names = [...fixed, ...worldModels];

const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
const paks = new Map(), pak = async file => { if (!paks.has(file)) paks.set(file, await readFile(new URL('files/' + file, host))); return paks.get(file); };
const props = [], failures = [];
try {
  db.installFileTable(fst);
  for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
  const world = db.findAsset(17, 'maps/zombie_theater.d3dbsp');
  for (const p of readNativeStaticModels(db.memory, world.address)) if (!names.includes(p.name)) names.push(p.name);
  // Geometry and bounds only here; images are decoded (or reported) by the session.
  const materialName = a => { const n = db.memory.view(a, 4), p = (n[0] << 24 | n[1] << 16 | n[2] << 8 | n[3]) >>> 0, b = db.memory.view(p, 128); return { name: new TextDecoder().decode(b.subarray(0, b.indexOf(0))) }; };
  for (const name of names) {
    try {
      const asset = db.findAsset(5, name);
      if (!asset) throw new Error('absent from the loaded zones');
      const header = readNativeModelBounds(db.memory, asset.address);
      let stream = null;
      if (header.streamBytes) {
        const f = db.resolvePackedFile(name + '.xgm');
        if (!f || f.size !== header.streamBytes) throw new Error('PAK lookup does not match the header stream size');
        const payload = (await pak(f.file)).subarray(f.offset, f.offset + f.size);
        db.bindModelStream(asset.address, payload);
        stream = { file: f.file, key: f.key, offset: f.offset, size: f.size, sha256: hash(payload) };
      }
      const flat = flattenCharacterModel(readNativeCharacterModel(db.memory, asset.address, { material: materialName }));
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const s of flat.surfaces) for (let i = 0; i < s.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], s.positions[i]); hi[i % 3] = Math.max(hi[i % 3], s.positions[i]); }
      if ([...lo, ...hi].some((v, i) => Math.abs(v - [...header.mins, ...header.maxs][i]) > .05)) throw new Error(`decoded bounds ${lo}/${hi} differ from header ${header.mins}/${header.maxs}`);
      props.push({ name, stream, surfaces: flat.surfaces.length, triangles: flat.surfaces.reduce((n, s) => n + s.triangles, 0), mins: header.mins, maxs: header.maxs, materials: flat.surfaces.map(s => s.material?.name ?? null) });
    } catch (error) { failures.push({ name, error: error.message }); }
  }
} finally { db.dispose(); }
const report = { status: failures.length ? 'original-kino-props-partial' : 'original-kino-props-verified', props, failures, gameplayReady: false };
await writeFile(new URL('.runtime/database-subset-wasm/props-probe.json', root), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ status: report.status, props: props.length, streamed: props.filter(p => p.stream).length, failures }));
if (props.length < fixed.length || failures.some(f => fixed.includes(f.name))) process.exit(1);
