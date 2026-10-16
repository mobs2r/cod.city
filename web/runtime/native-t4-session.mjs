// Browser session for a World at War Wii (RVYE52) campaign level loaded
// through WaW's own DB lifecycle (native-database-core.mjs + the generated
// T4 profile), its own CM_LoadMap / CM_BoxTrace (T4_COLLISION_ADDRESSES), the
// clip map's MapEnts (loose <level>/<level>.mapEnts) and the T4 model and
// material layouts. Every byte is checked against build/native-t4-status.json
// (/api/native-t4). The Kino and multiplayer sessions are separate.
import { verifiedNativeBytes } from './native-kino-session.mjs';
import { createNativeDatabaseCore } from './native-database-core.mjs';
import { createNativeCollisionCore, T4_COLLISION_ADDRESSES, T4MP_HUNK_RESERVE } from './native-collision-core.mjs';
import { createNativeMaterialReader, T4_MATERIAL_LAYOUT } from './native-world.mjs';
import { findT4MapEnts, parseEntityString, worldspawnSettings } from './native-map-ents.mjs';
import { readNativeCharacterModel, flattenCharacterModel, T4_XMODEL_LAYOUT } from './native-xmodel.mjs';
import { readT4ActorData } from './native-t4-actors.mjs';
import { readNativeWorldT4 } from './native-world-t4.mjs';

const ROUTE = /^\/api\/slice\/files\/[a-z0-9-]+$/, SHA = /^[a-f0-9]{64}$/;
const validDescriptor = e => ROUTE.test(e?.route) && SHA.test(e.sha256) && Number.isSafeInteger(e.bytes) && e.bytes > 0;
export const T4_LEVEL_CHAIN = level => ['code_post_gfx', 'common', 'common_level_temp', `${level}_temp`, level];
// WaW multiplayer maps (cod5mp REL, build/native-t4mp-status.json): the MP zone chain
// (tools/probe-t4mp-zones.mjs T4MP_ZONE_CHAIN) and maps/mp/ clip maps.
export const T4MP_LEVEL_CHAIN = map => ['code_post_gfx_mp', 'ui_mp', 'common_mp', 'common_level_temp_mp', map];
export const T4_SESSION_KINDS = Object.freeze({
  campaign: Object.freeze({ subset: 'database-t4', profile: 't4-campaign', records: 'levels', level: /^[a-z0-9]+$/, chain: T4_LEVEL_CHAIN, bsp: l => `maps/${l}.d3dbsp`, start: c => c.playerStart, multiplayer: false }),
  multiplayer: Object.freeze({ subset: 'database-t4mp', profile: 't4-multiplayer', records: 'maps', level: /^mp_[a-z0-9_]+$/, chain: T4MP_LEVEL_CHAIN, bsp: l => `maps/mp/${l}.d3dbsp`, start: c => c.spawn, multiplayer: true }),
});
// Collision entry points: the campaign's, or the MP REL's mapped ones (profile.collision).
export const t4CollisionAddresses = (manifest, kind = 'campaign') => kind === 'multiplayer' ? Object.freeze({ ...T4_COLLISION_ADDRESSES, ...manifest.profile.collision, hunkReserve:T4MP_HUNK_RESERVE }) : T4_COLLISION_ADDRESSES;

export function validateNativeT4Manifest(manifest, level, kindName = 'campaign') {
  const kind = T4_SESSION_KINDS[kindName]; if (!kind) throw new Error('Unknown World at War session kind.');
  if (manifest?.schemaVersion !== 1 || manifest.subset !== kind.subset || manifest.disc !== 'RVYE52' || manifest.gameplayReady !== false) throw new Error('Unverified native World at War manifest.');
  for (const name of ['dol', 'rel', 'fst', 'module', 'wasm']) if (!validDescriptor(manifest.executable?.[name])) throw new Error(`Invalid native World at War ${name}.`);
  if (manifest.profile?.id !== kind.profile || !manifest.profile.code || !manifest.profile.data) throw new Error('Invalid World at War DB profile.');
  if (!kind.level.test(level ?? '')) throw new Error('Invalid World at War level.');
  const record = manifest[kind.records]?.[level];
  if (!record) throw new Error(`${level} is not in the verified World at War manifest.`);
  if (record.status !== 'zones-loaded' || record.gameplayReady !== false) throw new Error(`${level} has not been verified (${record.status}).`);
  const chain = kind.chain(level);
  if (record.zones?.length !== chain.length || record.zones.some((z, i) => z.file !== `${chain[i]}.ff` || !validDescriptor(z) || z.zone !== i + 1 || !Number.isInteger(z.assets))) throw new Error(`${level} zone order or descriptors differ from verification.`);
  const c = record.collision;
  if (!c || c.name !== kind.bsp(level) || !Number.isInteger(c.subModels) || c.subModels < 1 || !Array.isArray(kind.start(c)) || !Number.isFinite(c.hull?.fraction)) throw new Error(`${level} collision descriptor is invalid.`);
  const e = record.mapEnts;
  if (!validDescriptor(e) || e.name !== c.name || !Number.isInteger(e.entities)) throw new Error(`${level} entity descriptor is invalid.`);
  const w = record.world;
  if (!w || w.name !== c.name || w.complete !== true || !Array.isArray(w.streams) || w.streams.length > 1024 || !w.streams.every(s => validDescriptor(s) && /^[a-z0-9_]+\.sgm$/i.test(s.name)) || new Set(w.streams.map(s => s.name)).size !== w.streams.length) throw new Error(`${level} world descriptor is invalid.`);
  const empty = w.emptySurfaceIds ?? [];
  if (!Array.isArray(empty) || empty.some(id => !Number.isInteger(id) || id < 0 || id >= w.surfaceCount) || new Set(empty).size !== empty.length) throw new Error(`${level} empty surface descriptor is invalid.`);
  return { manifest, record, chain, kind };
}

async function importVerifiedFactory(bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
  try { return (await import(url)).default; } finally { URL.revokeObjectURL(url); }
}

// kind: 'campaign' (default, /api/native-t4) or 'multiplayer' (WaW MP maps, /api/native-t4mp).
export async function loadNativeT4Session(manifest, level, { fetcher = fetch, onProgress = () => {}, importFactory = importVerifiedFactory, kind: kindName = 'campaign' } = {}) {
  const { record, chain, kind } = validateNativeT4Manifest(manifest, level, kindName), addresses = t4CollisionAddresses(manifest, kindName);
  onProgress({ stage: 'executables', gameplayReady: false });
  const x = manifest.executable;
  const [dol, rel, fst, module, wasmBinary] = await Promise.all(['dol', 'rel', 'fst', 'module', 'wasm'].map(id => verifiedNativeBytes(x[id], fetcher)));
  const factory = await importFactory(module), runtime = await factory({ wasmBinary, locateFile: () => x.wasm.route });
  let database;
  try {
    database = createNativeDatabaseCore(runtime, dol, rel, { profile: manifest.profile });
    database.installFileTable(fst); database.initializePools(); database.initializeStrings(); database.initializeFiles();
    const zones = [];
    for (const [i, source] of record.zones.entries()) {
      onProgress({ stage: 'zone', id: source.id, completed: i, total: record.zones.length, gameplayReady: false });
      const loaded = database.loadOriginalZone(chain[i], await verifiedNativeBytes(source, fetcher));
      if (loaded.zone !== source.zone || loaded.assets !== source.assets || loaded.dvdReads !== source.dvdReads) throw new Error(`Original WaW zone lifecycle differs from verification: ${source.id}.`);
      zones.push({ id: source.id, assets: loaded.assets, zone: loaded.zone, originalDecompression: true, loaded });
    }
    onProgress({ stage: 'collision', gameplayReady: false });
    const collision = createNativeCollisionCore(database, addresses), clip = collision.loadMap(record.collision.name), s = kind.start(record.collision);
    const hull = collision.trace({ start: [s[0], s[1], s[2] + 64], end: [s[0], s[1], s[2] - 512], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 });
    if (clip.subModels !== record.collision.subModels || hull.fraction !== record.collision.hull.fraction) throw new Error('Original WaW collision differs from verification.');
    let disposed = false, entitiesPromise, worldPromise;
    // GfxWorld: resident surfaces + the level's verified loose .sgm cells.
    async function loadWorld() {
      alive();
      return worldPromise ??= (async () => {
        const asset = database.findAsset(17, record.world.name);
        if (!asset) throw new Error('Original WaW GfxWorld is absent.');
        const cells = [];
        for (const [index, source] of record.world.streams.entries()) {
          alive(); onProgress({ stage: 'world-stream', completed: index, total: record.world.streams.length, gameplayReady: false });
          cells.push({ name: source.name, payload: await verifiedNativeBytes(source, fetcher) });
        }
        alive();
        const world = readNativeWorldT4(database.memory, asset.address, { streamCells: cells, tolerant: true });
        const empty = record.world.emptySurfaceIds ?? [];
        if (!world.complete || world.surfaces.length + world.emptySurfaceIds.length !== record.world.surfaceCount || JSON.stringify(world.emptySurfaceIds) !== JSON.stringify(empty) || world.materials.length !== record.world.materials || world.surfaces.reduce((n, s) => n + s.triangleCount, 0) !== record.world.triangles) throw new Error('Original WaW world geometry differs from verification.');
        return world;
      })().catch(error => { worldPromise = null; throw error; });
    }
    const alive = () => { if (disposed) throw new Error('Native World at War session is disposed.'); };
    async function loadEntities() {
      alive();
      return entitiesPromise ??= (async () => {
        const header = findT4MapEnts(database, level, { multiplayer: kind.multiplayer });
        if (header.numEntityChars !== record.mapEnts.bytes) throw new Error('Original WaW MapEnts header differs from verification.');
        onProgress({ stage: 'map-entities', gameplayReady: false });
        const entities = parseEntityString(new TextDecoder('latin1').decode(await verifiedNativeBytes(record.mapEnts, fetcher)).replace(/\0+$/, ''));
        if (entities.length !== record.mapEnts.entities) throw new Error('Original WaW entity count differs from verification.');
        return { name: header.name, entityCount: entities.length, entities, worldspawn: worldspawnSettings(entities), playerStart: s.slice(), gameplayReady: false };
      })().catch(error => { entitiesPromise = null; throw error; });
    }
    // Verified WaW bodies only (resident skinned/rigid geometry).
    const materials = createNativeMaterialReader(database.memory, { tolerant: true, layout: T4_MATERIAL_LAYOUT }), characters = new Map(), levelZone = zones.at(-1).loaded;
    function loadCharacter(name) {
      alive();
      if (!record.bodies?.[name]) throw new Error(`${name} is not a verified World at War body.`);
      if (!characters.has(name)) {
        const asset = database.zoneAssets(levelZone, 5).find(a => a.name === name);
        if (!asset) throw new Error(`Original WaW model ${name} is absent.`);
        const model = readNativeCharacterModel(database.memory, asset.address, { layout: T4_XMODEL_LAYOUT, material: a => materials.material(a) }), images = new Map();
        if (model.numBones !== record.bodies[name].numBones || model.surfaces.length !== record.bodies[name].surfaces.length) throw new Error(`${name} differs from verification.`);
        for (const surface of model.surfaces) for (const t of surface.material?.textures ?? []) if (t.imageId !== null) images.set(t.imageId, materials.images.get(t.imageId));
        const actor = readT4ActorData(database.memory, asset.address, model);
        if (actor.bones.filter(b => !b.startsWith('#')).length !== record.bodies[name].namedBones) throw new Error(`${name} bone names differ from verification.`);
        characters.set(name, { name, model, flat: flattenCharacterModel(model), images, actor, gameplayReady: false });
      }
      return characters.get(name);
    }
    const report = { status: 'browser-native-waw-components-loaded', level, zones: zones.map(({ loaded, ...z }) => z), collision: clip, hull, bodies: Object.keys(record.bodies ?? {}), gameplayReady: false };
    onProgress({ stage: 'components-loaded-not-gameplay', gameplayReady: false });
    // Clip-map brush models (clipMap_t +148 count, +152 cmodel_t[72]: mins +0,
    // maxs +12, entity-relative) for createMapTriggers on WaW maps.
    let cmodels = null;
    function clipModels() {
      alive();
      if (!cmodels) {
        const m = database.memory.view(addresses.map, 360), dv = new DataView(m.buffer, m.byteOffset, 360), count = dv.getUint32(addresses.mapLayout.subModels), base = dv.getUint32(addresses.mapLayout.subModels + 4);
        if (count !== record.collision.subModels) throw new Error('WaW clip-map brush models differ from verification.');
        const raw = database.memory.view(base, count * 72), cv = new DataView(raw.buffer, raw.byteOffset, count * 72);
        cmodels = Array.from({ length: count }, (_, i) => Object.freeze({ index: i, mins: [0, 4, 8].map(o => cv.getFloat32(i * 72 + o)), maxs: [12, 16, 20].map(o => cv.getFloat32(i * 72 + o)) }));
      }
      return cmodels;
    }
    // Actor data for createActorService({ session, actors }) (same shape as mp-actors.json).
    // Any resident XModel of the loaded zones (props: gates, shutters, planks) for drawing only:
    // geometry and materials straight from the verified zones; models streamed from loose
    // .xgm files have no resident surfaces and fail here.
    const props = new Map();
    function loadModel(name) {
      alive();
      if (!/^[a-z0-9_]{1,64}$/.test(name ?? '')) throw new Error('Invalid World at War model name.');
      if (!props.has(name)) {
        const asset = database.findAsset(5, name);
        if (!asset) throw new Error(`Original WaW model ${name} is absent.`);
        const model = readNativeCharacterModel(database.memory, asset.address, { layout: T4_XMODEL_LAYOUT, material: a => materials.material(a) }), images = new Map();
        for (const surface of model.surfaces) for (const t of surface.material?.textures ?? []) if (t.imageId !== null) images.set(t.imageId, materials.images.get(t.imageId));
        props.set(name, { name, model, flat: flattenCharacterModel(model), images, gameplayReady: false });
      }
      return props.get(name);
    }
    const actors = () => Object.fromEntries(Object.keys(record.bodies ?? {}).map(name => [name, loadCharacter(name).actor]));
    return { report, database, loadWorld, loadEntities, loadCharacter, loadModel, actors, clipModels, bodies: Object.keys(record.bodies ?? {}),
      trace(request) { alive(); return collision.trace(request); },
      traceModel(request) { alive(); return collision.traceModel(request); },
      dispose() { if (!disposed) database.dispose(); disposed = true; } };
  } catch (error) { if (database) database.dispose(); else runtime._codtendo_shutdown(); throw error; }
}
