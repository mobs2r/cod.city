import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { readNativeWorld, readNativeWorldStreamDirectory } from '../web/runtime/native-world.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { readNativeMapEntsHeader, parseEntityString, originalZombiesSpawns } from '../web/runtime/native-map-ents.mjs';
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const runtime = await factory();
const db = createNativeDatabase(runtime, await readFile(new URL('sys/main.dol', host)), await readFile(new URL('files/wii_t5zombie_revf_rel.rel', host)), { zoneLifecycle: true });
try {
  db.installFileTable(await readFile(new URL('sys/fst.bin', host)));
  for (const name of ['code_post_gfx_zombie', 'common_zombie', 'zombie_theater_loose', 'common_level_temp_zombie', 'zombie_theater_temp', 'zombie_theater']) db.loadOriginalZone(name, await readFile(new URL('files/' + name + '.ff', host)));
  const worldAsset = db.findAsset(17, 'maps/zombie_theater.d3dbsp'); assert.ok(worldAsset);
  const inline = readNativeWorld(db.memory, worldAsset.address), pak = await readFile(new URL('files/zombie_theater.pak', host));
  const pakEntries = readWiiPak(pak), descriptors = [], streamCells = [];
  for (const source of readNativeWorldStreamDirectory(db.memory, worldAsset.address)) {
    const file = db.resolvePackedFile(source.name);
    assert.equal(file?.file, 'zombie_theater.pak'); assert.equal(file.size, source.bytes);
    assert.equal(pakEntries.filter(e => e.key === file.key && e.offset === file.offset && e.size === file.size).length, 1);
    const payload = pak.subarray(file.offset, file.offset + file.size);
    descriptors.push({ name: source.name, file: file.file, key: file.key, offset: file.offset, size: file.size, sha256: hash(payload), route: '/api/slice/files/kino-pak' });
    streamCells.push({ name: source.name, payload });
  }
  const world = readNativeWorld(db.memory, worldAsset.address, { streamCells });
  assert.equal(world.surfaceCount, 6040); assert.equal(world.complete, true); assert.equal(world.surfaces.length, 6040);
  // GfxBrushModel table: one entry per collision submodel; model 0 owns the
  // static world surfaces, submodels own the rest in entity-local space.
  assert.equal(world.brushModels.length, 463);
  const localSurfaces = world.brushModels.slice(1).reduce((n, m) => n + m.surfaceCount, 0);
  assert.equal(world.brushModels[0].surfaceCount + localSurfaces, world.surfaceCount);
  const report = { schemaVersion: 1, status: 'original-kino-world-geometry-and-image-bindings-verified', name: world.name,
    surfaceCount: world.surfaceCount, inlineSurfaces: inline.surfaces.length, streamedSurfaces: world.surfaces.length - inline.surfaces.length,
    triangles: world.surfaces.reduce((n, s) => n + s.triangleCount, 0), materials: world.materials.length, images: world.images.length,
    brushModels: { count: world.brushModels.length, worldSurfaces: world.brushModels[0].surfaceCount, localSurfaces },
    streams: descriptors, geometryComplete: world.complete, shaderTranslationReady: false, gameplayReady: false };
  await writeFile(new URL('.runtime/database-subset-wasm/world-probe.json', root), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ...report, streams: report.streams.length }));
  // MapEnts keeps numEntityChars beside a NULL entityString. The text is the
  // ONE zombie_theater.pak entry of exactly that size; require uniqueness and
  // strict entity parsing rather than choosing among candidates.
  const entsAsset = db.findAsset(16, 'maps/zombie_theater.d3dbsp'); assert.ok(entsAsset);
  const header = readNativeMapEntsHeader(db.memory, entsAsset.address);
  assert.equal(header.entityStringAddress, 0);
  const candidates = pakEntries.filter(e => e.size === header.numEntityChars);
  assert.equal(candidates.length, 1, 'MapEnts text must be the unique exact-size PAK entry.');
  const entsBytes = pak.subarray(candidates[0].offset, candidates[0].offset + candidates[0].size);
  const entities = parseEntityString(new TextDecoder('latin1').decode(entsBytes)), spawns = originalZombiesSpawns(entities);
  assert.equal(entities[0].classname, 'worldspawn');
  const mapEnts = { schemaVersion: 1, status: 'original-kino-map-entities-verified', name: header.name, assetType: 16, numEntityChars: header.numEntityChars, entityStringResident: false,
    identification: 'Unique zombie_theater.pak PAK0 entry whose size equals the resident MapEnts.numEntityChars; parses as strict entity text beginning with worldspawn',
    stream: { file: 'zombie_theater.pak', route: '/api/slice/files/kino-pak', key: candidates[0].key, offset: candidates[0].offset, size: candidates[0].size, sha256: hash(entsBytes) },
    entityCount: entities.length, spawnSource: 'maps/_zombiemode.gsc coop_player_spawn_placement initial_spawn_points', spawns, gameplayReady: false };
  await writeFile(new URL('.runtime/database-subset-wasm/map-ents-probe.json', root), JSON.stringify(mapEnts, null, 2) + '\n');
  console.log(JSON.stringify({ mapEnts: mapEnts.status, entities: entities.length, spawns: spawns.length }));
} finally { db.dispose(); }
