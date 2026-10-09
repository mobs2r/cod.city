import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { probeMpZones } from './probe-mp-zones.mjs';
import { probeMpWorld } from './probe-mp-world.mjs';
import { resolveInfantryModels } from '../web/game/survival-world.mjs';
import { originalMultiplayerSpawns } from '../web/runtime/native-mp-ents.mjs';
import { readNativeCharacterModel, flattenCharacterModel, readNativeModelBounds } from '../web/runtime/native-xmodel.mjs';
import { createNativeMaterialReader } from '../web/runtime/native-world.mjs';

// Survival stand-in readiness: bodies the map's own zones carry, that decode
// and have actor skeletons (build/mp-actors.json), and spawns whose player
// hull lands on collision within 256 units (kino-pmove placeSpawn).
async function survivalReadiness(db, collision, spawns) {
  const actors = await readFile(new URL('build/mp-actors.json', root), 'utf8').then(t => JSON.parse(t).actors ?? {}).catch(() => ({}));
  const materials = createNativeMaterialReader(db.memory, { tolerant: true });
  const decodes = name => { const a = db.findAsset(5, name); if (!a || !actors[name] || actors[name].absent || readNativeModelBounds(db.memory, a.address).streamBytes) return false; flattenCharacterModel(readNativeCharacterModel(db.memory, a.address, { material: x => materials.material(x) })); return true; };
  const { models, missing } = resolveInfantryModels(decodes);
  const points = [...spawns.start.flat(), ...spawns.respawn];
  const landing = points.filter(s => { const o = s.origin, t = collision.trace({ start: [o[0], o[1], o[2] + 1], end: [o[0], o[1], o[2] - 256], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 }); return !t.startSolid && !t.allSolid && t.fraction < 1; }).length;
  const bodies = Object.fromEntries(Object.entries(models).map(([k, v]) => [k, v[0] ?? null]));
  const ready = !missing.includes('soldier') && !missing.includes('dog') && landing >= Math.ceil(points.length * 0.9);
  return { ...bodies, missing, spawns: points.length, spawnsLanding: landing, ready, reason: ready ? null : [missing.length ? `no decodable ${missing.join('/')} body in this map's zones` : null, landing < Math.ceil(points.length * 0.9) ? `${points.length - landing} of ${points.length} spawns have no collision floor within 256 units` : null].filter(Boolean).join('; ') };
}
import { mpMap, mpZoneChain } from '../web/runtime/native-mp-maps.mjs';

// Verification record for the multiplayer native DB subset ONLY:
// build/native-mp-status.json. Hashes the subset WASM, its loader sources,
// profile and growth list, then loads each requested map's original zone
// chain and collision through the multiplayer REL, and records the browser
// descriptors (routes, sizes, SHA-256) the multiplayer session verifies
// against. It never touches the Kino record (build/native-database-status.json).
// Run automatically after every database-mp rebuild (tools/build-mp-database.mjs).
//   node tools/verify-native-mp.mjs [mp_nuked mp_firingrange ...]
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const HASHED = ['web/runtime/native-world.mjs', 'web/runtime/native-xmodel.mjs', 'web/runtime/native-collision-core.mjs', 'web/runtime/native-mp-maps.mjs', 'web/runtime/native-world-mp.mjs', 'web/runtime/native-mp-ents.mjs', 'web/runtime/native-mp-session.mjs', 'tools/probe-mp-world.mjs', 'tools/verify-native-mp.mjs',
  '.runtime/movement-subset-wasm/movement-subset.mjs', '.runtime/movement-subset-wasm/movement-subset.wasm','.runtime/database-mp-subset-wasm/database-mp-subset.wasm', '.runtime/database-mp-subset-wasm/database-mp-subset.mjs', 'web/runtime/native-database-core.mjs', 'build/native-mp-profile.json', 'build/database-mp-subset-growth.json', 'build/mp-rel-address-map.json', 'tools/probe-mp-zones.mjs'];
// Maps to verify: the ones named, plus every map already in the record (a
// rebuild must re-verify them all), plus Nuketown.
const named = process.argv.slice(2).filter(a => /^mp_[a-z0-9_]+$/.test(a));
const recorded = await readFile(new URL('build/native-mp-status.json', root), 'utf8').then(t => Object.keys(JSON.parse(t).maps ?? {})).catch(() => []);
const maps = [...new Set(['mp_nuked', ...recorded, ...named])];

async function descriptor(id, url) { const bytes = await readFile(url); return { id, route: `/api/slice/files/${id}`, bytes: bytes.length, sha256: sha(bytes) }; }
const sources = {};
for (const path of HASHED) sources[path] = sha(await readFile(new URL(path, root)).catch(() => Buffer.alloc(0)));
const executable = {
  dol: await descriptor('main-dol', new URL('sys/main.dol', host)),
  rel: await descriptor('multiplayer-rel', new URL('files/wii_t5mp_revf_rel.rel', host)),
  fst: await descriptor('kino-fst', new URL('sys/fst.bin', host)),
  module: await descriptor('database-mp-subset-module', new URL('.runtime/database-mp-subset-wasm/database-mp-subset.mjs', root)),
  wasm: await descriptor('database-mp-subset-wasm', new URL('.runtime/database-mp-subset-wasm/database-mp-subset.wasm', root)),
};
// Player movement runs the original PM_Accelerate / PM_ClipVelocity from the
// shared movement subset; those functions are byte-identical in both RELs
// (address map: 0x80816A64 -> 0x8081987C, 0x80815938 -> 0x808187A4), so the
// verified Zombies-REL movement module is reused with its own REL image.
const movement = {
  rel: await descriptor('zombies-rel', new URL('files/wii_t5zombie_revf_rel.rel', host)),
  module: await descriptor('movement-subset-module', new URL('.runtime/movement-subset-wasm/movement-subset.mjs', root)),
  wasm: await descriptor('movement-subset-wasm', new URL('.runtime/movement-subset-wasm/movement-subset.wasm', root)),
};
const profile = JSON.parse(await readFile(new URL('build/native-mp-profile.json', root), 'utf8'));
const previous = await readFile(new URL('build/native-mp-status.json', root), 'utf8').then(JSON.parse).catch(() => ({ maps: {} }));
const results = {};
// Results recorded against an older WASM/source set are stale, not verified.
const sameSources = JSON.stringify(previous.sources) === JSON.stringify(sources);
for (const [map, r] of Object.entries(previous.maps ?? {})) results[map] = sameSources ? r : { ...r, status: 'stale' };
for (const map of maps) {
  const entry = mpMap(map); if (!entry) throw new Error(`Unknown multiplayer map ${map}.`);
  const report = await probeMpZones(map);
  report.db.dispose();
  const chain = mpZoneChain(entry), zones = [];
  for (const [i, z] of report.loaded.entries()) zones.push({ ...await descriptor(chain[i].id, new URL('files/' + chain[i].file, host)), file: chain[i].file, zone: z.zone, flags: z.flags, assets: z.assets, compressedBytes: z.compressedBytes, decompressedBytes: z.decompressedBytes, dvdReads: z.dvdReads });
  const record = { status: report.status, slug: entry.slug, title: entry.title, zones, collision: report.collision ?? null, ...(report.status === 'collision-loaded' ? {} : { stoppedIn: report.zone, message: report.message, pc: report.pc, missing: report.missing, nativeError: report.nativeError ?? null }), verifiedAt: new Date().toISOString(), gameplayReady: false };
  // World geometry (stream ranges) and entities (spawns) for the browser session.
  if (report.status === 'collision-loaded') {
    try {
      const { result, db, collision, entities } = await probeMpWorld(map);
      try { record.survival = await survivalReadiness(db, collision, originalMultiplayerSpawns(entities.entities ?? entities, 'tdm')); } finally { db.dispose(); }
      record.world = { name: result.name, ...result.world };
      record.propStreams = result.propStreams;
      record.mapEnts = { name: result.name, numEntityChars: result.entities.numEntityChars, resident: result.entities.resident, stream: result.entities.stream, entityCount: result.entities.count, census: result.entities.census, worldspawn: result.entities.worldspawn };
      record.spawns = result.spawns;
      record.status = result.world.complete && result.spawns.tdm.respawn ? 'world-and-spawns-loaded' : 'world-incomplete';
    } catch (error) { record.status = 'world-failed'; record.message = error.message; }
  }
  results[map] = record;
  console.log(`${map}: ${record.status}${record.stoppedIn ? ' in ' + record.stoppedIn : ''} (${report.loaded.length} zone(s) loaded)${record.message ? ' - ' + record.message : ''}`);
}
const status = { schemaVersion: 1, subset: 'database-mp', rel: 'wii_t5mp_revf_rel.rel', sources, executable, movement, profile, maps: results, gameplayReady: false };
await writeFile(new URL('build/native-mp-status.json', root), JSON.stringify(status, null, 2) + '\n');
