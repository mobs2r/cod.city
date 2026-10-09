// Browser session for a multiplayer map loaded through the multiplayer REL's
// own DB lifecycle (native-database-core.mjs + the generated profile),
// collision (native-collision-core.mjs) and world reader (native-world-mp.mjs).
// Every byte is checked against build/native-mp-status.json (/api/native-mp).
// The Kino session (native-kino-session.mjs) is separate and unchanged.
import { verifiedNativeBytes, verifiedNativeRange } from './native-kino-session.mjs';
import { createNativeDatabaseCore } from './native-database-core.mjs';
import { createNativeCollisionCore, MP_COLLISION_ADDRESSES } from './native-collision-core.mjs';
import { readNativeWorldStreamDirectory, createNativeMaterialReader } from './native-world.mjs';
import { readNativeWorldMp } from './native-world-mp.mjs';
import { readNativeMapEntsHeader, parseEntityString, worldspawnSettings } from './native-map-ents.mjs';
import { originalMultiplayerSpawns } from './native-mp-ents.mjs';
import { readNativeCharacterModel, flattenCharacterModel, readNativeModelBounds } from './native-xmodel.mjs';
import { mpMap, mpZoneChain } from './native-mp-maps.mjs';

const ROUTE = /^\/api\/slice\/files\/[a-z0-9-]+$/, SHA = /^[a-f0-9]{64}$/;
const validDescriptor = e => ROUTE.test(e?.route) && SHA.test(e.sha256) && Number.isSafeInteger(e.bytes) && e.bytes > 0;
const validRange = s => ROUTE.test(s?.route) && SHA.test(s.sha256) && Number.isSafeInteger(s.offset) && s.offset >= 0 && Number.isSafeInteger(s.size) && s.size >= 2 && s.size <= 16 * 1024 * 1024;

export function validateNativeMpManifest(manifest, map) {
  if (manifest?.schemaVersion !== 1 || manifest.subset !== 'database-mp' || manifest.gameplayReady !== false) throw new Error('Unverified native multiplayer manifest.');
  for (const name of ['dol', 'rel', 'fst', 'module', 'wasm']) if (!validDescriptor(manifest.executable?.[name])) throw new Error(`Invalid native multiplayer ${name}.`);
  for (const name of ['rel', 'module', 'wasm']) if (!validDescriptor(manifest.movement?.[name])) throw new Error(`Invalid native movement ${name}.`);
  if (manifest.profile?.id !== 'multiplayer' || !manifest.profile.code || !manifest.profile.data) throw new Error('Invalid multiplayer DB profile.');
  const entry = mpMap(map), record = manifest.maps?.[map];
  if (!entry || !record) throw new Error(`${map} is not in the verified multiplayer manifest.`);
  if (record.status !== 'world-and-spawns-loaded' || record.gameplayReady !== false) throw new Error(`${map} has not been verified (${record.status}).`);
  const chain = mpZoneChain(entry);
  if (record.zones?.length !== chain.length || record.zones.some((z, i) => z.id !== chain[i].id || z.file !== chain[i].file || !validDescriptor(z) || z.zone !== i + 1 || z.flags !== 2)) throw new Error(`${map} zone order or descriptors differ from verification.`);
  const w = record.world;
  if (w?.name !== `maps/mp/${map}.d3dbsp` || w.complete !== true || !Array.isArray(w.streams) || !w.streams.length || w.streams.length > 512) throw new Error(`${map} world descriptor is invalid.`);
  const names = new Set();
  for (const s of w.streams) { if (!/^[a-z0-9_]+\.sgm$/.test(s.name) || names.has(s.name) || !validRange(s) || !Number.isInteger(s.key)) throw new Error(`${map} world stream range is invalid.`); names.add(s.name); }
  const e = record.mapEnts;
  if (e?.name !== w.name || (!e.resident && (!validRange(e.stream) || e.stream.size !== e.numEntityChars))) throw new Error(`${map} entity descriptor is invalid.`);
  if (!record.collision || !Number.isInteger(record.collision.subModels)) throw new Error(`${map} collision descriptor is invalid.`);
  if (record.propStreams && (!Array.isArray(record.propStreams) || record.propStreams.length > 2048 || record.propStreams.some(p => !/^[a-z0-9_]+$/i.test(p.name) || !validRange(p) || !Number.isInteger(p.key)))) throw new Error('Invalid multiplayer prop streams.');
  return { manifest, record, entry, chain };
}

async function importVerifiedFactory(bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
  try { return (await import(url)).default; } finally { URL.revokeObjectURL(url); }
}

// One session per match: DB, collision and models share the same guest RAM.
export async function loadNativeMpSession(manifest, map, { fetcher = fetch, onProgress = () => {}, importFactory = importVerifiedFactory } = {}) {
  const { record, chain } = validateNativeMpManifest(manifest, map);
  onProgress({ stage: 'executables', gameplayReady: false });
  const e = manifest.executable;
  const [dol, rel, fst, module, wasmBinary] = await Promise.all(['dol', 'rel', 'fst', 'module', 'wasm'].map(id => verifiedNativeBytes(e[id], fetcher)));
  const factory = await importFactory(module), runtime = await factory({ wasmBinary, locateFile: () => e.wasm.route });
  let database;
  try {
    database = createNativeDatabaseCore(runtime, dol, rel, { profile: manifest.profile });
    database.installFileTable(fst);
    const zones = [];
    for (const [i, source] of record.zones.entries()) {
      onProgress({ stage: 'zone', id: source.id, completed: i, total: record.zones.length, gameplayReady: false });
      const loaded = database.loadOriginalZone(chain[i].file.replace(/\.ff$/, ''), await verifiedNativeBytes(source, fetcher));
      if (loaded.zone !== source.zone || loaded.assets !== source.assets || loaded.decompressedBytes !== source.decompressedBytes || loaded.compressedBytes !== source.compressedBytes || loaded.dvdReads !== source.dvdReads) throw new Error(`Original zone lifecycle differs from verification: ${source.id}.`);
      zones.push({ id: source.id, assets: loaded.assets, zone: loaded.zone, originalDecompression: true });
    }
    onProgress({ stage: 'collision', gameplayReady: false });
    const collision = createNativeCollisionCore(database, MP_COLLISION_ADDRESSES), clip = collision.loadMap(record.collision.name);
    const floor = collision.trace({ start: [0, 0, 2000], end: [0, 0, -2000] });
    if (clip.subModels !== record.collision.subModels || floor.fraction !== record.collision.floor.fraction || floor.contents !== record.collision.floor.contents) throw new Error('Original multiplayer collision differs from verification.');
    let disposed = false;
    const alive = () => { if (disposed) throw new Error('Native multiplayer session is disposed.'); };
    let worldPromise, entitiesPromise;
    async function loadWorld() {
      alive();
      return worldPromise ??= (async () => {
        const asset = database.findAsset(17, record.world.name);
        if (!asset) throw new Error('Original GfxWorld is absent.');
        const directory = readNativeWorldStreamDirectory(database.memory, asset.address), streams = record.world.streams, cells = [];
        if (directory.length !== streams.length) throw new Error('Original stream directory changed.');
        for (const [index, source] of directory.entries()) {
          alive();
          const expected = streams[index], actual = database.resolvePackedFile(source.name);
          if (source.name !== expected.name || source.bytes !== expected.size || !actual || ['file', 'key', 'offset', 'size'].some(k => actual[k] !== expected[k])) throw new Error('Original world PAK lookup differs from verification.');
          onProgress({ stage: 'world-stream', completed: index, total: streams.length, gameplayReady: false });
          cells.push({ name: source.name, payload: await verifiedNativeRange(expected, fetcher) });
        }
        alive();
        const world = readNativeWorldMp(database.memory, asset.address, { streamCells: cells });
        if (!world.complete || world.surfaces.length !== record.world.surfaceCount || world.materials.length !== record.world.materials || world.surfaces.reduce((n, s) => n + s.triangleCount, 0) !== record.world.triangles) throw new Error('Original world geometry differs from verification.');
        return world;
      })().catch(error => { worldPromise = null; throw error; });
    }
    async function loadEntities() {
      alive();
      return entitiesPromise ??= (async () => {
        const asset = database.findAsset(16, record.mapEnts.name);
        if (!asset) throw new Error('Original MapEnts asset is absent.');
        const header = readNativeMapEntsHeader(database.memory, asset.address);
        if (header.numEntityChars !== record.mapEnts.numEntityChars) throw new Error('Original MapEnts header differs from verification.');
        onProgress({ stage: 'map-entities', gameplayReady: false });
        const text = header.entityStringAddress ? new TextDecoder('latin1').decode(database.memory.view(header.entityStringAddress, header.numEntityChars)).replace(/\0+$/, '') : new TextDecoder('latin1').decode(await verifiedNativeRange(record.mapEnts.stream, fetcher));
        const entities = parseEntityString(text);
        return { name: header.name, entityCount: entities.length, entities, worldspawn: worldspawnSettings(entities), spawns: { tdm: originalMultiplayerSpawns(entities, 'tdm'), ffa: originalMultiplayerSpawns(entities, 'ffa') }, gameplayReady: false };
      })().catch(error => { entitiesPromise = null; throw error; });
    }
    const materials = createNativeMaterialReader(database.memory, { tolerant: true }), characters = new Map();
    const boundModels = new Set(), propLoads = new Map();
    function loadProp(name) {
      alive();
      if (!propLoads.has(name)) propLoads.set(name, (async () => {
        const asset = database.findAsset(5, name);
        if (!asset) throw new Error(`Original prop ${name} is absent.`);
        const header = readNativeModelBounds(database.memory, asset.address);
        if (header.streamBytes && !boundModels.has(name)) {
          const expected = record.propStreams?.find(p => p.name === name), actual = database.resolvePackedFile(name + '.xgm');
          if (!expected || !actual || expected.size !== header.streamBytes || ['file', 'key', 'offset', 'size'].some(k => actual[k] !== expected[k])) throw new Error(`Unverified prop stream: ${name}`);
          const bytes = await verifiedNativeRange(expected, fetcher); alive();
          database.bindModelStream(asset.address, bytes); boundModels.add(name);
        }
        return loadCharacter(name);
      })().catch(error => { propLoads.delete(name); throw error; }));
      return propLoads.get(name);
    }
    function loadCharacter(name) {
      alive();
      if (!characters.has(name)) {
        const asset = database.findAsset(5, name);
        if (!asset) throw new Error(`Original model ${name} is absent.`);
        if (readNativeModelBounds(database.memory, asset.address).streamBytes && !boundModels.has(name)) throw new Error(`Original model ${name} is streamed; it needs a verified range.`);
        const model = readNativeCharacterModel(database.memory, asset.address, { material: a => materials.material(a) }), images = new Map();
        for (const s of model.surfaces) for (const t of s.material?.textures ?? []) if (t.imageId !== null) images.set(t.imageId, materials.images.get(t.imageId));
        characters.set(name, { name, model, flat: flattenCharacterModel(model), images, gameplayReady: false });
      }
      return characters.get(name);
    }
    function materialImage(name) {
      alive();
      const asset = database.findAsset(6, name); if (!asset) throw new Error(`Original material ${name} is absent.`);
      const material = materials.material(asset.address), link = material.textures.find(t => t.nameHash === 2695565377 && t.imageId !== null) ?? material.textures.find(t => t.imageId !== null);
      if (!link) throw new Error(`Original material ${name} has no decodable image.`);
      const image = materials.images.get(link.imageId);
      return { name: material.name, width: image.width, height: image.height, rgba: image.rgba, gameplayReady: false };
    }
    const report = { status: 'browser-native-multiplayer-components-loaded', map, zones, collision: clip, floor, gameplayReady: false };
    onProgress({ stage: 'components-loaded-not-gameplay', gameplayReady: false });
    return { report, database, loadWorld, loadEntities, loadCharacter, loadProp, materialImage, executables: { dol },
      trace(request) { alive(); return collision.trace(request); },
      traceModel(request) { alive(); return collision.traceModel(request); },
      dispose() { if (!disposed) database.dispose(); disposed = true; } };
  } catch (error) { if (database) database.dispose(); else runtime._codtendo_shutdown(); throw error; }
}
