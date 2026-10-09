// Profile-driven copy of the native asset DB lifecycle (native-database.mjs
// stays the verified Kino loader and is not changed). A profile names every
// retail REL address the loader uses; the shared main.dol addresses are the
// same for every Black Ops Wii mode. Profiles:
//   - zombie: the Kino addresses (identical to native-database.mjs)
//   - multiplayer: generated from build/mp-rel-address-map.json by matching
//     the multiplayer REL's code against the zombie REL (tools/match-rel-addresses.mjs)
import { WiiAddressSpace, loadDolImage, loadRelImage } from './wii-memory.mjs';

export const ZOMBIE_DB_PROFILE = Object.freeze({
  id: 'zombie',
  code: Object.freeze({ allocatePools: 0x808dd71c, initializePools: 0x808da004, initializeArena: 0x80a9aeac, initializeMutexes: 0x80a9e864, heapInit: 0x80a9b03c, dbThreadInit: 0x80a9e5b8, threadRole: 0x80a318a0, eventInit: 0x80a3150c,
    stringsInit: Object.freeze([0x80b5af48, 0x80b5d134, 0x80b627b0]), stringsFinish: 0x80b61398, fileDefaults: 0x80ce249c, fileLayout: 0x80ce0c20, fileInit: 0x80ce23ac,
    outerZone: 0x808dc700, findEntry: 0x808da6fc, packedKey: 0x808ddb58, packedLookup: 0x808d6e58, assetName: 0x808c4c44, modelStreamCallback: 0x80c1dbb0, comError: 0x80a26d30 }),
  data: Object.freeze({ arenaState: 0x80f30000 + 15608, threadData: 0x80f00000 - 20940, events: Object.freeze([0x80f00000 - 21080 + 6004, 0x80f00000 - 21080 + 6032, 0x80f00000 - 21080 + 6060, 0x80f00000 - 21080 + 6088]),
    eventLabels: Object.freeze([0x80d90000 + 19568 + 392, 0x80d90000 + 19568 + 412, 0x80d90000 + 19568 + 440, 0x80d90000 + 19568 + 464]),
    assetList: 0x80e40000 - 22280, fileState: 0x80e40000 - 24760, zoneCount: 0x80e5aa48 - 1716, zoneRecords: 0x80e5aa48 - 6400 }),
  // main.dol (shared by every Black Ops mode): OS / DVD startup the loader
  // replays, and __init_registers' default thread stack top (lis/ori r1).
  dol: Object.freeze({ osStartupSetting: 0x80244680 - 31336, dvdInit: 0x800c9090, osInit: 0x800aa890, cacheVectors: 0x800b4750, threadSwitchCallback: 0x800b47c0, osInitThread: 0x800b4830, osThreadStack: 0x8024e530,
    getMsr: 0x800a92c0, setMsr: 0x800a92d0, pathToEntry: 0x800c90c0 }),
});
// Profile entries a title may lack (null = step skipped): WaW has no separate
// critical-section table init or script-string hash finish, and the file
// state is only used for the diagnostic byte counts.
const OPTIONAL = new Set(['initializeMutexes', 'stringsFinish', 'modelStreamCallback', 'fileState']);
const TABLE = 0x93700000;

// Translate the zombie profile through a REL address map ({code, data} of
// "0xZOMBIE": "0xTARGET", tools/match-rel-addresses.mjs). Event labels are
// consecutive strings, so they move with the first label. Every address must
// be mapped; nothing falls back to a zombie address.
// overrides: { code: {key: address|[...]|null}, data: {...}, dol: {...} } for
// entries resolved by evidence outside the automatic map (recorded by the
// caller); null marks an OPTIONAL step the title does not have.
export function profileFromAddressMap(id, map, base = ZOMBIE_DB_PROFILE, overrides = {}) {
  const missing = [], hex = n => '0x' + (n >>> 0).toString(16).toUpperCase();
  const through = (table, n) => { if (n < 0x80004000 || (!map.sda && n < 0x80800000)) return n; const t = table[hex(n)]; if (!t) { missing.push(hex(n)); return 0; } return Number(t) >>> 0; };
  const group = (key, table, skip = []) => {
    const out = {};
    for (const [k, v] of Object.entries(base[key] ?? {})) {
      if (skip.includes(k)) continue;
      if (Object.hasOwn(overrides[key] ?? {}, k)) { const o = overrides[key][k]; if (o === null && !OPTIONAL.has(k)) throw new Error(`${key}.${k} is required.`); out[k] = Array.isArray(o) ? Object.freeze(o.slice()) : o; continue; }
      out[k] = Array.isArray(v) ? Object.freeze(v.map(n => through(table, n))) : through(table, v);
    }
    return out;
  };
  const code = group('code', map.code), data = group('data', map.data, ['eventLabels']);
  const dol = base.dol ? group('dol', { ...map.code, ...map.data }) : undefined;
  const first = Object.hasOwn(overrides.data ?? {}, 'eventLabels') ? null : through(map.data, base.data.eventLabels[0]);
  data.eventLabels = Object.freeze(first === null ? overrides.data.eventLabels : base.data.eventLabels.map(n => (first + n - base.data.eventLabels[0]) >>> 0));
  if (missing.length) throw new Error(`REL address map is missing ${missing.length} loader address(es): ${missing.join(', ')}.`);
  return Object.freeze({ id, code: Object.freeze(code), data: Object.freeze(data), ...(dol ? { dol: Object.freeze(dol) } : {}),
    ...Object.fromEntries(['zoneRecord', 'memory'].filter(k => overrides[k]).map(k => [k, Object.freeze({ ...overrides[k] })])) });
}
// MEM2 zone arenas: [0x90000000, split) and [split, zoneArenaEnd). Black Ops
// zones fit below 0x93000000; a profile may extend the second arena up to the
// loader tables at 0x93700000 (TABLE).
export const DEFAULT_ZONE_ARENA_END = 0x93000000;
// XZoneInfoInternal layout used to confirm a finished load: Black Ops sets a
// loaded byte at +68; a profile may instead confirm the requested flags.
export const DEFAULT_ZONE_RECORD = Object.freeze({ stride: 72, loadedByte: 68, flagsOffset: null });

export function createNativeDatabaseCore(runtime, dol, rel, { profile = ZOMBIE_DB_PROFILE, onDispatch, zoneArenaSplit = profile?.memory?.zoneArenaSplit ?? 0x90800000 } = {}) {
  const P = profile.code, D = profile.data, O = profile.dol ?? ZOMBIE_DB_PROFILE.dol;
  if (!Number.isInteger(zoneArenaSplit) || zoneArenaSplit % 0x100000 || zoneArenaSplit < 0x90600000 || zoneArenaSplit > 0x91000000) throw new Error('Invalid native zone arena split.');
  const zoneArenaEnd = profile.memory?.zoneArenaEnd ?? DEFAULT_ZONE_ARENA_END;
  if (!Number.isInteger(zoneArenaEnd) || zoneArenaEnd % 0x100000 || zoneArenaEnd < DEFAULT_ZONE_ARENA_END || zoneArenaEnd > TABLE) throw new Error('Invalid native zone arena end.');
  if (typeof runtime._codtendo_get_gpr !== 'function') throw new Error('Rebuild the native database subset.');
  if (!runtime._codtendo_init()) throw new Error('Wii database RAM allocation failed.');
  const memory = new WiiAddressSpace({ memory: { get buffer() { return runtime.HEAPU8.buffer; } }, mem1Bytes: runtime._codtendo_mem1_size(), mem2Bytes: runtime._codtendo_mem2_size(), mem1Offset: runtime._codtendo_mem1_pointer(), mem2Offset: runtime._codtendo_mem2_pointer() });
  loadDolImage(memory, dol); loadRelImage(memory, rel, 0x80800000);
  const view = (address, bytes) => { const b = memory.view(address, bytes); return new DataView(b.buffer, b.byteOffset, bytes); };
  const set = (a, n) => view(a, 4).setUint32(0, n >>> 0), get = a => view(a, 4).getUint32(0);
  const string = a => { if (!a) return null; const b = memory.view(a, 256), end = b.indexOf(0); return end < 0 ? null : new TextDecoder().decode(b.subarray(0, end)); };
  let disposed = false, fileTableInstalled = false, poolsInitialized = false, stringsInitialized = false, filesInitialized = false, zoneFailed = false, nextModelStream = 0x93860000;
  function call(address, registers = [], stack = 0x817ff000, dispatchLimit = 2097152) {
    if (disposed) throw new Error('Native database was disposed.');
    runtime._codtendo_set_gpr(1, stack);
    registers.forEach((n, i) => runtime._codtendo_set_gpr(i + 3, n));
    runtime._codtendo_set_lr(0); runtime._codtendo_set_pc(address);
    let steps = 0;
    while (runtime._codtendo_get_pc() && steps++ < dispatchLimit) {
      const pc = runtime._codtendo_get_pc() >>> 0;
      if (runtime._codtendo_step() !== 1) throw new Error(`Native database stopped at 0x${(runtime._codtendo_get_pc() >>> 0).toString(16)} (profile ${profile.id}).`);
      onDispatch?.({ pc, memory, runtime });
    }
    if (runtime._codtendo_get_pc() || runtime._codtendo_get_exception() || (runtime._codtendo_get_gpr(1) >>> 0) !== stack) throw new Error(`Native database did not return cleanly after ${steps} dispatches (stack 0x${(runtime._codtendo_get_gpr(1) >>> 0).toString(16)}, profile ${profile.id}).`);
    return runtime._codtendo_get_gpr(3) >>> 0;
  }
  const db = {
    memory, call, profile: profile.id,
    installFileTable(fst) {
      // Up to 256 KiB: WaW's FST is 167 KB (4590 entries); it sits at
      // 0x93750000, below the file-service heap at 0x93810000.
      if (!(fst instanceof Uint8Array) || fst.length < 12 || fst.length > 0x40000 || fst[0] !== 1) throw new Error('Invalid retail Wii file table.');
      const address = TABLE + 0x50000;
      memory.copy(address, fst); set(0x80000038, address);
      set(O.osStartupSetting, 1); // original OS startup setting (BO main.dol 0x800AA0B8)
      call(O.dvdInit);
      if (!runtime._codtendo_dvd_mount(address, fst.length)) throw new Error('Host DVD metadata mount was rejected.');
      fileTableInstalled = true;
    },
    initializePools() {
      if (poolsInitialized) return;
      const name = TABLE + 0x48000, firstBytes = zoneArenaSplit - 0x90000000, secondBytes = zoneArenaEnd - zoneArenaSplit;
      memory.copy(name, new TextEncoder().encode('browser-native-db\0'));
      memory.clear(0x90000000, firstBytes + secondBytes);
      call(O.osInit); call(O.cacheVectors); call(O.threadSwitchCallback, [0]); call(O.osInitThread, [], O.osThreadStack);
      set(0x800000d8, get(0x800000e4));
      call(O.setMsr, [call(O.getMsr) | 0x2000]);
      if (P.initializeMutexes) call(P.initializeMutexes);
      call(P.initializeArena, [D.arenaState + 8, name, 0x90000000, firstBytes]);
      call(P.initializeArena, [D.arenaState + 560, name, 0x90000000 + firstBytes, secondBytes]);
      memory.copy(D.arenaState, Uint8Array.of(1));
      call(P.heapInit, [name, 1, 12]);
      call(P.allocatePools); call(P.initializePools);
      call(P.dbThreadInit);
      // Sys_IsDatabaseThread's slot in the thread table: +16 (BO, WaW campaign); the WaW MP REL
      // reads +8 (0x80970E00, called by DB_FindXAssetHeader 0x808C9298), profile memory.dbThreadOffset.
      set(D.threadData + (profile.memory?.dbThreadOffset ?? 16), get(0x800000e4));
      call(P.threadRole, [profile.memory?.threadRole ?? 4]); // the loading thread's role (database thread)
      D.events.forEach((event, i) => { set(event + 24, D.eventLabels[i]); call(P.eventInit, [[0, 1, 1, 1][i], [0, 1, 1, 1][i], event]); });
      poolsInitialized = true;
    },
    initializeStrings() { if (stringsInitialized) return; this.initializePools(); P.stringsInit.forEach(a => call(a)); if (P.stringsFinish) call(P.stringsFinish, [0]); stringsInitialized = true; },
    initializeFiles() {
      if (filesInitialized) return;
      if (!fileTableInstalled) throw new Error('Install the original Wii file table first.');
      this.initializeStrings();
      call(P.fileDefaults);
      const bytes = call(P.fileLayout, [0]);
      if (!bytes || bytes > 0x50000) throw new Error(`Native file-service heap size is invalid: ${bytes}.`);
      memory.clear(0x93810000, bytes); call(P.fileInit, [0x93810000]);
      filesInitialized = true; return bytes;
    },
    mountLocalFile(name, bytes) {
      if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 32 * 1024 * 1024 || !/^\/[a-z0-9_.]+$/.test(name)) throw new Error('Invalid locally extracted DVD file.');
      const scratch = TABLE + 0x48000; memory.copy(scratch, new TextEncoder().encode(name + '\0'));
      const entry = call(O.pathToEntry, [scratch]);
      if (entry === 0xffffffff) throw new Error('Local DVD file is absent from the original FST.');
      const pointer = runtime._codtendo_dvd_allocate_file(entry, bytes.length);
      if (!pointer) throw new Error('Local DVD file disagrees with original FST length or file-service limits.');
      runtime.HEAPU8.set(bytes, pointer);
      return { name, entry, bytes: bytes.length };
    },
    loadOriginalZone(name, compressed, flags = 2) {
      if (zoneFailed) throw new Error('Dispose the database after an interrupted original zone load.');
      if (!/^[a-z0-9_]{1,63}$/.test(name) || flags !== 2) throw new Error('Unsupported native zone request.');
      this.initializeFiles(); this.mountLocalFile(`/${name}.ff`, compressed);
      const scratch = TABLE + 0x48000, before = runtime._codtendo_dvd_get_reads();
      memory.copy(scratch, new TextEncoder().encode(name + '\0'));
      if (!P.outerZone) throw new Error(`The ${profile.id} profile has no outer zone loader.`);
      zoneFailed = true;
      // Large zones (WaW common_mp: 13.4 MB compressed) may set a higher dispatch cap.
      const result = call(P.outerZone, [scratch, flags], 0x817ff000, profile.memory?.zoneDispatchLimit ?? 33554432);
      const ZR = profile.zoneRecord ?? DEFAULT_ZONE_RECORD, zone = get(D.zoneCount), record = D.zoneRecords + zone * ZR.stride;
      const finished = (ZR.loadedByte === null || memory.view(record + ZR.loadedByte, 1)[0] === 1) && (ZR.flagsOffset === null || get(record + ZR.flagsOffset) === flags);
      if (result !== 1 || zone < 1 || zone > 32 || string(record) !== name || !finished || runtime._codtendo_dvd_get_error()) throw new Error('Original zone loader did not complete its lifecycle.');
      const list = get(D.assetList);
      const loaded = { name, flags, zone, assets: get(list + 8), assetListAddress: list, assetDirectoryAddress: get(list + 12), compressedBytes: D.fileState ? get(D.fileState + 48) : null, decompressedBytes: D.fileState ? get(D.fileState + 60) : null, dvdReads: runtime._codtendo_dvd_get_reads() - before, originalEntry: '0x' + P.outerZone.toString(16).toUpperCase(), profile: profile.id, registered: true, gameplayReady: false };
      zoneFailed = false; return loaded;
    },
    findAsset(type, name) {
      if (!Number.isInteger(type) || type < 0 || type >= 43 || typeof name !== 'string' || !name.length) throw new Error('Invalid native asset lookup.');
      const address = TABLE + 0x47000; memory.copy(address, new TextEncoder().encode(name + '\0'));
      const entry = call(P.findEntry, [type, address]);
      return entry ? { entry, address: get(entry + 4), type: get(entry) } : null;
    },
    zoneAssets(zone, type) {
      const records = view(zone.assetDirectoryAddress, zone.assets * 8), assets = [];
      for (let i = 0; i < zone.assets; i++) { if (records.getUint32(i * 8) !== type) continue; assets.push({ index: i, type, address: records.getUint32(i * 8 + 4), name: string(call(P.assetName, [zone.assetDirectoryAddress + i * 8])) }); }
      return assets;
    },
    resolvePackedFile(name) {
      const scratch = TABLE + 0x46000; memory.clear(scratch, 32); memory.copy(scratch + 32, new TextEncoder().encode(name + '\0'));
      const key = call(P.packedKey, [scratch + 32]);
      if (!call(P.packedLookup, [scratch + 32, scratch, scratch + 8, scratch + 16])) return null;
      const handle = get(scratch);
      return { name, key, file: string(handle), offset: get(scratch + 8) * 4294967296 + get(scratch + 12), size: get(scratch + 16), nativeHandle: handle };
    },
    describeWeapon(name) {
      const asset = this.findAsset(24, name);
      if (!asset) return null;
      const variant = asset.address, definition = get(variant + 8);
      if (string(get(variant)) !== name || !definition) throw new Error('Native weapon registration disagrees with its name or definition.');
      const describeModel = address => address ? { address, name: string(get(address)), bones: memory.view(address + 4, 1)[0], roots: memory.view(address + 5, 1)[0], surfaces: memory.view(address + 6, 1)[0], streamBytes: get(address + 212), streamLocator: get(address + 224) } : null;
      const models = get(definition + 4), animations = get(variant + 16);
      return { ...asset, name, definition,
        viewmodels: models ? Array.from({ length: 16 }, (_, i) => describeModel(get(models + i * 4))) : [],
        hands: describeModel(get(definition + 8)),
        animations: animations ? Array.from({ length: 66 }, (_, slot) => { const address = get(animations + slot * 4), name = string(address); return { slot, name, asset: name?.length ? this.findAsset(4, name) : null }; }) : [],
        gameplayReady: false };
    },
    bindModelStream(modelAddress, payload) {
      const modelName = string(get(modelAddress));
      if (this.findAsset(5, modelName)?.address !== modelAddress) throw new Error('Model is not registered in the native database.');
      if (!(payload instanceof Uint8Array) || payload.length < 32 || payload.length !== get(modelAddress + 212)) throw new Error('Native model stream size mismatch.');
      const source = new DataView(payload.buffer, payload.byteOffset, payload.length), count = source.getUint32(4);
      if (source.getUint32(0) !== 0x43210002 || count > (payload.length - 8) / 8) throw new Error('Invalid native model stream.');
      const fields = new Set();
      for (let i = 0; i < count; i++) {
        const field = source.getUint32(8 + i * 8), target = source.getUint32(12 + i * 8);
        if (field + 4 > payload.length || target >= payload.length || fields.has(field) || source.getUint32(field) !== 0xffbaabff) throw new Error('Invalid native model stream fixup.');
        fields.add(field);
      }
      let surfaces = 0; for (let k = 0; k < 4; k++) surfaces += memory.view(modelAddress + 44 + k * 28, 2).reduce((a, b) => a * 256 + b, 0);
      if (!surfaces) surfaces = memory.view(modelAddress + 6, 1)[0];
      const root = Math.ceil((8 + count * 8) / 32) * 32;
      if (root + 4 + surfaces * 12 > payload.length || source.getUint32(root) !== surfaces) throw new Error('Native model stream surface count mismatch.');
      const address = nextModelStream, end = Math.ceil((address + payload.length) / 32) * 32;
      if (end > 0x93c00000) throw new Error('Native model stream heap is full.');
      const modelPointer = TABLE + 0x45000;
      memory.copy(address, payload); set(modelPointer, modelAddress);
      call(P.modelStreamCallback, [0, address, modelPointer]);
      const records = get(modelAddress + 32);
      const pointers = Array.from({ length: surfaces }, (_, i) => ({ arrays: get(records + i * 84 + 60), display: get(records + i * 84 + 64) }));
      if (pointers.some(p => p.arrays < address || p.arrays >= end || p.display < address || p.display >= end)) throw new Error('Native model callback did not bind its stream pointers.');
      nextModelStream = end;
      return { modelName, address, bytes: payload.length, fixups: count, pointers, originalCallback: '0x' + P.modelStreamCallback.toString(16).toUpperCase(), rendered: false, gameplayReady: false };
    },
    dispose() { if (!disposed) runtime._codtendo_shutdown(); disposed = true; },
  };
  return db;
}
