import { sha256Hex } from './slice-loader.mjs';
import { createNativeDatabase } from './native-database.mjs';
import { createNativeCollision } from './native-collision.mjs';
import { createNativeWeapons } from './native-weapons.mjs';
import { readNativeWorld, readNativeWorldStreamDirectory, createNativeMaterialReader } from './native-world.mjs';
import { decodeHighmip } from './native-highmip.mjs';
import { readSoundBanks, decodeSoundEntry, decodeLoadedSound, SOUND_BANK_TYPE } from './native-sound-banks.mjs';
import { readNativeCharacterModel, flattenCharacterModel, readNativeModelBounds } from './native-xmodel.mjs';
import { readNativeMapEntsHeader, parseEntityString, originalZombiesSpawns, worldspawnSettings, readNativeStringTable } from './native-map-ents.mjs';

const ZONES = ['boot-zombie', 'common-zombie', 'kino-loose', 'common-level-temp-zombie', 'kino-temp', 'kino-zone'];
export function validateNativeKinoManifest(manifest) {
  if (manifest?.schemaVersion !== 1 || manifest.status !== 'native-kino-database-model-and-collision-verified' || manifest.gameplayReady !== false) throw new Error('Unverified native Kino manifest.');
  if (manifest.zones?.length !== ZONES.length || manifest.zones.some((z, i) => z.id !== ZONES[i])) throw new Error('Native Kino dependency order mismatch.');
  if (manifest.lifecycle?.status !== 'native-outer-zone-returned' || manifest.lifecycle.zones?.length !== ZONES.length || manifest.weaponRegistry?.status !== 'original-m1911-registered') throw new Error('Original Kino zone lifecycle has not been verified.');
  if (manifest.lifecycle.zones.some((z, i) => z.name + '.ff' !== manifest.zones[i].file || z.zone !== i + 1 || z.flags !== 2 || z.originalDecompression !== true || z.assets !== manifest.zones[i].assets || z.decompressedBytes !== manifest.zones[i].decompressedBytes || z.compressedBytes !== manifest.zones[i].zlibBytes)) throw new Error('Original Kino lifecycle descriptor mismatch.');
  if (manifest.nativeArmory?.length !== 77 || new Set(manifest.nativeArmory.map(w => w.name)).size !== 77 || new Set(manifest.nativeArmory.map(w => w.index)).size !== 77 || manifest.nativeArmory.some(w => typeof w.name !== 'string' || !/^[a-z0-9_]+$/.test(w.name) || !Number.isInteger(w.index) || w.index < 1 || w.index >= 128)) throw new Error('Original Kino weapon registry descriptor mismatch.');
  for (const entry of [...Object.values(manifest.executable ?? {}), ...manifest.zones]) {
    if (!/^\/api\/slice\/files\/[a-z0-9-]+$/.test(entry.route) || !/^[a-f0-9]{64}$/.test(entry.sha256) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1) throw new Error('Invalid native Kino source descriptor.');
  }
  for (const name of ['dol', 'rel', 'fst', 'module', 'wasm']) if (!manifest.executable?.[name]) throw new Error(`Missing native Kino ${name}.`);
  if (manifest.m1911?.name !== 'm1911_zm' || manifest.m1911.stream?.route !== '/api/slice/files/common-zombie-pak') throw new Error('Native M1911 source mismatch.');
  const stream = manifest.m1911.stream;
  if (!Number.isSafeInteger(stream.offset) || stream.offset < 0 || !Number.isSafeInteger(stream.size) || stream.size < 32 || !/^[a-f0-9]{64}$/.test(stream.sha256)) throw new Error('Invalid native M1911 stream descriptor.');
  if (manifest.world) {
    const w = manifest.world;
    if (w.schemaVersion !== 1 || w.status !== 'original-kino-world-geometry-and-image-bindings-verified' || w.name !== 'maps/zombie_theater.d3dbsp' || w.surfaceCount !== 6040 || w.geometryComplete !== true || w.shaderTranslationReady !== false || w.gameplayReady !== false || w.streams?.length !== 70) throw new Error('Invalid native Kino world descriptor.');
    const names = new Set();
    for (const s of w.streams) {
      if (!/^[a-z0-9_]+\.sgm$/.test(s.name) || names.has(s.name) || s.file !== 'zombie_theater.pak' || s.route !== '/api/slice/files/kino-pak' || !Number.isSafeInteger(s.offset) || s.offset < 0 || !Number.isSafeInteger(s.size) || s.size < 32 || s.size > 16 * 1024 * 1024 || !Number.isInteger(s.key) || s.key < 0 || s.key > 0xffffffff || !/^[a-f0-9]{64}$/.test(s.sha256)) throw new Error('Invalid native Kino world stream range.');
      names.add(s.name);
    }
  }
  if (manifest.mapEnts) {
    const e = manifest.mapEnts, s = e.stream;
    if (e.name !== 'maps/zombie_theater.d3dbsp' || e.assetType !== 16 || e.entityStringResident !== false || !Number.isSafeInteger(e.numEntityChars) || e.numEntityChars < 2 || e.numEntityChars > 4 * 1024 * 1024 || s?.file !== 'zombie_theater.pak' || s.route !== '/api/slice/files/kino-pak' || s.size !== e.numEntityChars || !Number.isSafeInteger(s.offset) || s.offset < 0 || !Number.isInteger(s.key) || !/^[a-f0-9]{64}$/.test(s.sha256)) throw new Error('Invalid native Kino map entity descriptor.');
  }
  if (manifest.props) {
    const p = manifest.props, names = new Set();
    if (p.status !== 'original-kino-props-verified' || p.gameplayReady !== false || !Array.isArray(p.models) || p.models.length < 1 || p.models.length > 256) throw new Error('Invalid native Kino prop descriptor.');
    for (const m of p.models) {
      const s = m.stream;
      if (typeof m.name !== 'string' || !/^[a-z0-9_]+$/.test(m.name) || names.has(m.name) || !Number.isInteger(m.triangles) || m.mins?.length !== 3 || m.maxs?.length !== 3) throw new Error('Invalid native Kino prop model.');
      if (s !== null && (!['/api/slice/files/kino-pak', '/api/slice/files/common-zombie-pak'].includes(s?.route) || !Number.isSafeInteger(s.offset) || s.offset < 0 || !Number.isSafeInteger(s.size) || s.size < 32 || s.size > 4 * 1024 * 1024 || !Number.isInteger(s.key) || !/^[a-f0-9]{64}$/.test(s.sha256))) throw new Error('Invalid native Kino prop stream range.');
      names.add(m.name);
    }
  }
  if (manifest.movement) {
    for (const name of ['module', 'wasm']) {
      const entry = manifest.movement[name];
      if (!/^\/api\/slice\/files\/movement-subset-(module|wasm)$/.test(entry?.route) || !/^[a-f0-9]{64}$/.test(entry.sha256) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1) throw new Error('Invalid native movement descriptor.');
    }
  }
  return manifest;
}

export async function verifiedNativeRange(entry, fetcher = fetch) {
  const end = entry.offset + entry.size - 1;
  const response = await fetcher(entry.route, { headers: { Range: `bytes=${entry.offset}-${end}` }, cache: 'no-store' });
  if (response.status !== 206 || !new RegExp(`^bytes ${entry.offset}-${end}/[0-9]+$`).test(response.headers.get('Content-Range') ?? '')) throw new Error('Original asset stream range was not honored.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== entry.size || await sha256Hex(bytes) !== entry.sha256) throw new Error('Original asset stream verification failed.');
  return bytes;
}

export async function verifiedNativeBytes(entry, fetcher = fetch) {
  const response = await fetcher(entry.route, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${entry.id} failed: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== entry.bytes || await sha256Hex(bytes) !== entry.sha256) throw new Error(`${entry.id} source verification failed.`);
  return bytes;
}

async function importVerifiedFactory(bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
  try { return (await import(url)).default; } finally { URL.revokeObjectURL(url); }
}

// This session stays alive: DB, CM and later gameplay share the SAME guest RAM.
// The worker transport never exposes arbitrary guest memory writes or PCs.
export async function loadNativeKinoSession(manifest, { fetcher = fetch, onProgress = () => {}, importFactory = importVerifiedFactory, retainExecutables = false } = {}) {
  validateNativeKinoManifest(manifest);
  onProgress({ stage: 'executables', gameplayReady: false });
  const entries = manifest.executable;
  const [dol, rel, fst, module, wasmBinary] = await Promise.all(['dol', 'rel', 'fst', 'module', 'wasm'].map(id => verifiedNativeBytes(entries[id], fetcher)));
  const factory = await importFactory(module);
  // The verified factory is imported from a blob URL; Emscripten must not
  // resolve a relative .wasm URL against that blob. The bytes are supplied.
  const runtime = await factory({ wasmBinary, locateFile: () => entries.wasm.route });
  let database;
  try {
    database = createNativeDatabase(runtime, dol, rel, { zoneLifecycle: true });
    database.installFileTable(fst);
    const loads = [], weaponNames = new Set();
    for (const source of manifest.zones) {
      onProgress({ stage: 'zone', id: source.id, completed: loads.length, total: manifest.zones.length, gameplayReady: false });
      const bytes = await verifiedNativeBytes(source, fetcher), loaded = database.loadOriginalZone(source.file.replace(/\.ff$/, ''), bytes);
      if (loaded.decompressedBytes !== source.decompressedBytes || loaded.compressedBytes !== source.zlibBytes || loaded.assets !== source.assets || loaded.dvdReads !== manifest.lifecycle.zones[loads.length].dvdReads || loaded.zone !== loads.length + 1 || !loaded.registered) throw new Error(`Original zone lifecycle differs from verification: ${source.id}.`);
      loads.push({ id: source.id, assets: loaded.assets, zone: loaded.zone, dvdReads: loaded.dvdReads, originalDecompression: true });
      for (const weapon of database.zoneAssets(loaded, 24)) if (weapon.name !== 'none') weaponNames.add(weapon.name);
    }
    const registry = createNativeWeapons(database); registry.initialize();
    const registeredWeapon = registry.register('m1911_zm');
    if (registeredWeapon.index !== manifest.weaponRegistry.index) throw new Error('Original weapon registry differs from verification.');
    const armory = [...weaponNames].map(name => registry.register(name)).map(({ name, index }) => ({ name, index }));
    if (JSON.stringify(armory) !== JSON.stringify(manifest.nativeArmory)) throw new Error('Original Kino armory differs from verification.');
    onProgress({ stage: 'm1911-stream', gameplayReady: false });
    const weapon = database.describeWeapon('m1911_zm'), model = weapon?.viewmodels[0];
    if (model?.name !== manifest.m1911.viewmodel || weapon.hands?.name !== manifest.m1911.hands || model.bones !== manifest.m1911.bones || weapon.hands.bones !== manifest.m1911.handsBones) throw new Error('Original M1911 asset links differ from verification.');
    const stream = database.resolvePackedFile(model.name + '.xgm'), expected = manifest.m1911.stream;
    for (const key of ['file', 'key', 'offset', 'size']) if (stream?.[key] !== expected[key]) throw new Error('Original PAK lookup differs from verification.');
    const payload = await verifiedNativeRange(expected, fetcher);
    const binding = database.bindModelStream(model.address, payload);
    onProgress({ stage: 'collision', gameplayReady: false });
    const collision = createNativeCollision(database), map = collision.loadMap();
    if (map.subModels !== manifest.collision.subModels) throw new Error('Original collision map differs from verification.');
    const floor = collision.trace({ start: [0, 0, 1000], end: [0, 0, -1000] });
    if (floor.fraction !== manifest.collision.cases['point-floor'].fraction || floor.contents !== 1 || floor.normal.join() !== '0,0,1') throw new Error('Original collision trace differs from verification.');
    let disposed = false;
    const report = { status: 'browser-native-kino-components-loaded', zones: loads, armory, m1911: { name: weapon.name, viewmodel: model.name, hands: weapon.hands.name, binding, registeredWeapon }, collision: map, floor, gameplayReady: false, gameFpsMeasured: false };
    onProgress({ stage: 'components-loaded-not-gameplay', gameplayReady: false });
    let worldPromise;
    async function loadWorld() {
      if (disposed) throw new Error('Native Kino session is disposed.');
      if (!manifest.world) throw new Error('Original world verification manifest is unavailable.');
      if (worldPromise) return worldPromise;
      worldPromise = (async () => {
        const asset = database.findAsset(17, manifest.world.name);
        if (!asset) throw new Error('Original Kino GfxWorld is absent.');
        const directory = readNativeWorldStreamDirectory(database.memory, asset.address), streams = manifest.world.streams, cells = [];
        if (directory.length !== streams.length) throw new Error('Original Kino stream directory changed.');
        for (const [index, source] of directory.entries()) {
          if (disposed) throw new Error('Native Kino session is disposed.');
          const expected = streams[index], actual = database.resolvePackedFile(source.name);
          if (source.name !== expected.name || source.bytes !== expected.size || !actual || ['file', 'key', 'offset', 'size'].some(k => actual[k] !== expected[k])) throw new Error('Original world PAK lookup differs from verification.');
          onProgress({ stage: 'world-stream', completed: index, total: streams.length, gameplayReady: false });
          cells.push({ name: source.name, payload: await verifiedNativeRange(expected, fetcher) });
        }
        if (disposed) throw new Error('Native Kino session is disposed.');
        const world = readNativeWorld(database.memory, asset.address, { streamCells: cells }), w = manifest.world;
        if (!world.complete || world.surfaces.length !== w.surfaceCount || world.materials.length !== w.materials || world.images.length !== w.images || world.surfaces.reduce((n, s) => n + s.triangleCount, 0) !== w.triangles) throw new Error('Original world geometry differs from verification.');
        // Verified high-resolution mips replace the resident low mips in place.
        const highmips = new Map((manifest.highmip?.images ?? []).map(e => [e.image, e]));
        let upgraded = 0;
        for (const image of world.images) {
          const entry = highmips.get(image.name); if (!entry) continue;
          if (disposed) throw new Error('Native Kino session is disposed.');
          onProgress({ stage: 'world-highmip', completed: upgraded, total: highmips.size, gameplayReady: false });
          const decoded = decodeHighmip(await verifiedNativeRange(entry, fetcher));
          if (decoded.width !== entry.width || decoded.height !== entry.height || decoded.format !== image.format) throw new Error('Original highmip differs from verification.');
          Object.assign(image, { width: decoded.width, height: decoded.height, rgba: decoded.rgba, highmip: true }); upgraded++;
        }
        world.highmips = upgraded;
        onProgress({ stage: 'world-geometry-loaded-not-gameplay', gameplayReady: false });
        return world;
      })();
      try { return await worldPromise; } catch (error) { worldPromise = null; throw error; }
    }
    let entitiesPromise;
    async function loadEntities() {
      if (disposed) throw new Error('Native Kino session is disposed.');
      if (!manifest.mapEnts) throw new Error('Original map entity verification manifest is unavailable.');
      if (entitiesPromise) return entitiesPromise;
      entitiesPromise = (async () => {
        const expected = manifest.mapEnts, asset = database.findAsset(16, expected.name);
        if (!asset) throw new Error('Original Kino MapEnts asset is absent.');
        const header = readNativeMapEntsHeader(database.memory, asset.address);
        if (header.name !== expected.name || header.entityStringAddress !== 0 || header.numEntityChars !== expected.numEntityChars) throw new Error('Original MapEnts header differs from verification.');
        onProgress({ stage: 'map-entities', gameplayReady: false });
        const text = new TextDecoder('latin1').decode(await verifiedNativeRange(expected.stream, fetcher));
        const entities = parseEntityString(text), spawns = originalZombiesSpawns(entities);
        return { name: header.name, entityCount: entities.length, entities, spawns, worldspawn: worldspawnSettings(entities), gameplayReady: false };
      })();
      try { return await entitiesPromise; } catch (error) { entitiesPromise = null; throw error; }
    }
    // Prop XModels: original .xgm bound once by the native callback, LOD0
    // decoded and checked against the verified triangle count and bounds.
    const propCache = new Map(), propMaterials = createNativeMaterialReader(database.memory, { tolerant: true });
    function loadProp(name) {
      if (disposed) return Promise.reject(new Error('Native Kino session is disposed.'));
      if (!propCache.has(name)) {
        const promise = (async () => {
          const expected = manifest.props?.models.find(m => m.name === name);
          if (!expected) throw new Error(`Prop ${name} is not in the verified manifest.`);
          const asset = database.findAsset(5, name);
          if (!asset) throw new Error(`Original prop ${name} is absent.`);
          const header = readNativeModelBounds(database.memory, asset.address);
          if ((header.streamBytes !== 0) !== !!expected.stream) throw new Error(`Original prop ${name} stream differs from verification.`);
          if (expected.stream) {
            const actual = database.resolvePackedFile(name + '.xgm');
            if (!actual || ['file', 'key', 'offset', 'size'].some(k => actual[k] !== expected.stream[k])) throw new Error('Original prop PAK lookup differs from verification.');
            const payload = await verifiedNativeRange(expected.stream, fetcher);
            if (disposed) throw new Error('Native Kino session is disposed.');
            database.bindModelStream(asset.address, payload);
          }
          const flat = flattenCharacterModel(readNativeCharacterModel(database.memory, asset.address, { material: a => propMaterials.material(a) }));
          if (flat.surfaces.reduce((n, s) => n + s.triangles, 0) !== expected.triangles) throw new Error(`Original prop ${name} geometry differs from verification.`);
          const images = new Map();
          for (const s of flat.surfaces) for (const t of s.material?.textures ?? []) if (t.imageId !== null) images.set(t.imageId, propMaterials.images.get(t.imageId));
          return { name, surfaces: flat.surfaces, images, mins: header.mins, maxs: header.maxs, gameplayReady: false };
        })();
        propCache.set(name, promise); promise.catch(() => propCache.delete(name));
      }
      return propCache.get(name);
    }
    // Character XModels (actors) resident in the loaded zones: raw native decode
    // (skinned surfaces keep their skin program trace for GPU skinning).
    const characterCache = new Map();
    function loadCharacter(name) {
      if (disposed) throw new Error('Native Kino session is disposed.');
      if (!characterCache.has(name)) {
        const asset = database.findAsset(5, name);
        if (!asset) throw new Error(`Original character ${name} is absent.`);
        if (readNativeModelBounds(database.memory, asset.address).streamBytes) throw new Error(`Original character ${name} is streamed; add it to the verified props.`);
        const model = readNativeCharacterModel(database.memory, asset.address, { material: a => propMaterials.material(a) });
        const images = new Map();
        for (const s of model.surfaces) for (const t of s.material?.textures ?? []) if (t.imageId !== null) images.set(t.imageId, propMaterials.images.get(t.imageId));
        characterCache.set(name, { name, model, flat: flattenCharacterModel(model), images, gameplayReady: false });
      }
      return characterCache.get(name);
    }
    // Original sounds (verified aliases only): every variant of an alias decoded
    // to PCM - streamed ones from their hash-locked PAK ranges, loaded ones
    // straight from the zone. Cached per alias.
    let banks = null; const soundCache = new Map();
    function loadSound(alias) {
      if (disposed) return Promise.reject(new Error('Native Kino session is disposed.'));
      const expected = manifest.sounds?.aliases?.[alias];
      if (!expected) return Promise.reject(new Error(`Sound ${alias} is not in the verified manifest.`));
      if (!soundCache.has(alias)) {
        const promise = (async () => {
          banks ??= readSoundBanks(database.memory, manifest.sounds.banks.map(name => ({ name, address: database.findAsset(SOUND_BANK_TYPE, name)?.address })).filter(b => b.address));
          const live = banks.get(alias)?.variants ?? [], out = [];
          for (const v of expected.variants) {
            if (v.type === 'streamed') { const d = decodeSoundEntry(await verifiedNativeRange(v, fetcher)); if (d.pcm.length !== v.samples) throw new Error('Original sound differs from verification.'); out.push(d); }
            else { const lv = live.find(x => x.type === 'loaded' && x.path === v.path); if (!lv) throw new Error('Original loaded sound is absent.'); const d = decodeLoadedSound(database.memory, lv); if (d.pcm.length !== v.samples) throw new Error('Original sound differs from verification.'); out.push(d); }
          }
          return out;
        })();
        soundCache.set(alias, promise); promise.catch(() => soundCache.delete(alias));
      }
      return soundCache.get(alias);
    }
    // Original 2D material (asset type 6, e.g. perk HUD shaders): its color map.
    function materialImage(name) {
      if (disposed) throw new Error('Native Kino session is disposed.');
      const asset = database.findAsset(6, name);
      if (!asset) throw new Error(`Original material ${name} is absent.`);
      const material = propMaterials.material(asset.address), link = material.textures.find(t => t.nameHash === 2695565377 && t.imageId !== null) ?? material.textures.find(t => t.imageId !== null);
      if (!link) throw new Error(`Original material ${name} has no decodable image.`);
      const image = propMaterials.images.get(link.imageId);
      return { name: material.name, width: image.width, height: image.height, rgba: image.rgba, gameplayReady: false };
    }
    function stringTable(name) {
      if (disposed) throw new Error('Native Kino session is disposed.');
      const asset = database.findAsset(38, name);
      if (!asset) throw new Error(`Original string table ${name} is absent.`);
      return readNativeStringTable(database.memory, asset.address);
    }
    return { report, loadWorld, loadEntities, loadProp, loadCharacter, materialImage, stringTable, loadSound, sounds: Object.keys(manifest.sounds?.aliases ?? {}), executables: retainExecutables ? { dol, rel } : null,
      trace(request) { if (disposed) throw new Error('Native Kino session is disposed.'); return collision.trace(request); },
      traceModel(request) { if (disposed) throw new Error('Native Kino session is disposed.'); return collision.traceModel(request); }, dispose() { if (!disposed) database.dispose(); disposed = true; } };
  } catch (error) { if (database) database.dispose(); else runtime._codtendo_shutdown(); throw error; }
}
