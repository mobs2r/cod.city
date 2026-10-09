import { WiiAddressSpace, loadDolImage, loadRelImage } from './wii-memory.mjs';

export const NATIVE_DATABASE = Object.freeze({ weaponVariant: 0x808d14f4, weaponDef: 0x808d0748, readInput: 0x808c516c, loadStream: 0x808ddbf8, align: 0x808ddae0, push: 0x808dda1c, pop: 0x808dda90, alias: 0x808ddd30, initializePools: 0x808da004, allocatePools: 0x808dd71c, initializeArena: 0x80a9aeac, initializeMutexes: 0x80a9e864 });
const CURSOR = 0x80e60000 - 21168, BLOCK_TABLE_GLOBAL = 0x80e60000 + 11648;
const VARIANT_GLOBAL = 0x80e40000 - 24248 + 1636;
const TABLE = 0x93700000, LIST = TABLE + 0x1000, STRINGS = TABLE + 0x2000;
const INPUT = 0x93000000, FIRST_BLOCK = 0x91000000, BLOCK_BYTES = 0x400000;

// Native asset-loading component, NOT a game loop. Whole zones register through
// original loaders in original order. The isolated weapon probe below does not
// register or resolve earlier assets. Neither path alone constitutes gameplay.
export function createNativeDatabase(runtime, dol, rel, { onDispatch, zoneLifecycle = false, zoneArenaSplit = 0x90800000 } = {}) {
  if (!Number.isInteger(zoneArenaSplit) || zoneArenaSplit % 0x100000 || zoneArenaSplit < 0x90600000 || zoneArenaSplit > 0x91000000 || !zoneLifecycle && zoneArenaSplit !== 0x90800000) throw new Error('Invalid native zone arena split.');
  if (typeof runtime._codtendo_db_set_input !== 'function' || typeof runtime._codtendo_get_gpr !== 'function') throw new Error('Rebuild the native database subset.');
  if (!runtime._codtendo_init()) throw new Error('Wii database RAM allocation failed.');
  const memory = new WiiAddressSpace({ memory: { get buffer() { return runtime.HEAPU8.buffer; } }, mem1Bytes: runtime._codtendo_mem1_size(), mem2Bytes: runtime._codtendo_mem2_size(), mem1Offset: runtime._codtendo_mem1_pointer(), mem2Offset: runtime._codtendo_mem2_pointer() });
  loadDolImage(memory, dol); loadRelImage(memory, rel, 0x80800000);
  const view = (address, bytes) => { const b = memory.view(address, bytes); return new DataView(b.buffer, b.byteOffset, bytes); };
  const set = (a, n) => view(a, 4).setUint32(0, n >>> 0);
  const get = a => view(a, 4).getUint32(0);
  const string = address => {
    if (!address) return null;
    const bytes = memory.view(address, 1024), end = bytes.indexOf(0);
    if (end < 0) throw new Error('Unterminated native asset name.');
    return new TextDecoder().decode(bytes.subarray(0, end));
  };
  let disposed = false, poolsInitialized = false, stringsInitialized = false, filesInitialized = false, nextZoneBlock = FIRST_BLOCK, nextModelStream = 0x93860000, zoneFailed = false, fileTableInstalled = false;
  function call(address, registers = [], stack = 0x817ff000, dispatchLimit = 2097152) {
    if (disposed) throw new Error('Native database was disposed.');
    if (!Number.isSafeInteger(dispatchLimit) || dispatchLimit < 1 || dispatchLimit > 33554432) throw new Error('Invalid native dispatch limit.');
    runtime._codtendo_set_gpr(1, stack);
    registers.forEach((n, i) => runtime._codtendo_set_gpr(i + 3, n));
    runtime._codtendo_set_lr(0); runtime._codtendo_set_pc(address);
    let steps = 0;
    while (runtime._codtendo_get_pc() && steps++ < dispatchLimit) {
      const pc = runtime._codtendo_get_pc() >>> 0;
      if (runtime._codtendo_step() !== 1) throw new Error(`Native database stopped at 0x${(runtime._codtendo_get_pc() >>> 0).toString(16)} after ${runtime._codtendo_db_get_cursor()} input bytes (input error ${runtime._codtendo_db_get_error()}).`);
      onDispatch?.({ pc, memory, runtime });
    }
    if (runtime._codtendo_get_pc() || runtime._codtendo_get_exception() || (runtime._codtendo_get_gpr(1) >>> 0) !== stack) throw new Error(`Native database did not return cleanly after ${steps} dispatches (stack 0x${(runtime._codtendo_get_gpr(1) >>> 0).toString(16)}).`);
    return runtime._codtendo_get_gpr(3) >>> 0;
  }
  function reset(input, stringCount) {
    if (disposed) throw new Error('Native database was disposed.');
    if (zoneLifecycle) throw new Error('Asset-body scratch loading overlaps the native zone-lifecycle arena.');
    if (!(input instanceof Uint8Array) || !input.length || input.length > 0x700000 || !Number.isInteger(stringCount) || stringCount < 1 || stringCount > 65536) throw new Error('Invalid native DB stream or script-string count.');
    memory.clear(FIRST_BLOCK, BLOCK_BYTES * 8); memory.clear(TABLE, 0x42000);
    memory.copy(INPUT, input);
    memory.clear(CURSOR, 44);
    set(CURSOR, FIRST_BLOCK); set(BLOCK_TABLE_GLOBAL, TABLE);
    set(0x80e60000 + 12168, 0);
    for (let i = 0; i < 8; i++) {
      set(TABLE + i * 8, FIRST_BLOCK + i * BLOCK_BYTES);
      set(CURSOR + 8 + i * 4, FIRST_BLOCK + i * BLOCK_BYTES);
    }
    set(CURSOR + 40, 0);
    // Zone IDs only: these are deliberately NOT claimed to be registered VM
    // IDs. Native DB remapping runs, but global string interning is still absent.
    set(0x80e40000 - 22280, LIST); set(LIST + 4, STRINGS);
    for (let i = 0; i < stringCount; i++) set(STRINGS + i * 4, i);
    if (!runtime._codtendo_db_set_input(INPUT, input.length)) throw new Error('Native DB input span was rejected.');
  }
  return {
    memory, call, reset,
    installFileTable(fst) {
      if (disposed) throw new Error('Native database was disposed.');
      if (!(fst instanceof Uint8Array) || fst.length < 12 || fst.length > 65536 || fst[0] !== 1) throw new Error('Invalid retail Wii file table.');
      const header = new DataView(fst.buffer, fst.byteOffset, fst.length), entries = header.getUint32(8);
      if (!entries || entries * 12 > fst.length) throw new Error('Truncated retail Wii file table.');
      const names = entries * 12;
      for (let i = 0; i < entries; i++) {
        const word = header.getUint32(i * 12), type = word >>> 24, offset = names + (word & 0xffffff);
        if (type > 1 || offset >= fst.length || fst.indexOf(0, offset) < 0 || type === 1 && (header.getUint32(i * 12 + 8) <= i || header.getUint32(i * 12 + 8) > entries)) throw new Error('Invalid retail Wii file-table entry.');
      }
      const address = TABLE + 0x50000;
      memory.copy(address, fst); set(0x80000038, address);
      // Exact original OS startup setting at 0x800AA0B8, then retail DVD path
      // table initialization. No synthetic filenames or placeholder files.
      set(0x80244680 - 31336, 1);
      call(0x800c9090);
      if (!runtime._codtendo_dvd_mount(address, fst.length)) throw new Error('Host DVD metadata mount was rejected.');
      fileTableInstalled = true;
    },
    initializePools() {
      if (poolsInitialized) return;
      // Single-worker browser platform ABI: separate arenas, the
      // original running OS thread, and a native hunk marker. No replacement asset allocator
      // or free-list logic: the retail functions below do all of that work.
      const arenaState = 0x80f30000 + 15608, name = TABLE + 0x48000;
      memory.copy(name, new TextEncoder().encode('browser-native-db\0'));
      // Lifecycle mode reserves 90000000..93000000 for original allocators.
      // It cannot coexist with the body-loader's 91000000 scratch blocks.
      // The FST/diagnostic buffers at 93700000 must remain outside the arena.
      // The component worker keeps its established 8/40 MiB split. The isolated
      // server probe can repartition it for VM/compile state. Both reserve
      // the SAME 48 MiB; original hunk allocation and capacity checks remain.
      const firstBytes = zoneLifecycle ? zoneArenaSplit - 0x90000000 : 0x800000;
      const secondBytes = zoneLifecycle ? 0x93000000 - zoneArenaSplit : 0x800000;
      memory.clear(0x90000000, firstBytes + secondBytes);
      call(0x800aa890);
      call(0x800b4750); // original cache-barrier syscall vector installation
      call(0x800b47c0, [0]); // original default thread-switch callback
      // OSInitThread clears from its original linked stack bottom to r1. Give
      // it the matching original stack top, not the diagnostic call stack.
      call(0x800b4830, [], 0x8024e530);
      // This isolated browser worker owns the FPU eagerly; unlike a complete
      // Wii OS boot it has no second runnable thread to swap FPU state with.
      // Keep the native current-context ownership consistent and use the
      // original MSR accessors rather than swallowing FP exceptions.
      set(0x800000d8, get(0x800000e4));
      call(0x800a92d0, [call(0x800a92c0) | 0x2000]);
      call(NATIVE_DATABASE.initializeMutexes);
      call(NATIVE_DATABASE.initializeArena, [arenaState + 8, name, 0x90000000, firstBytes]);
      call(NATIVE_DATABASE.initializeArena, [arenaState + 560, name, 0x90000000 + firstBytes, secondBytes]);
      memory.copy(arenaState, Uint8Array.of(1));
      call(0x80a9b03c, [name, 1, 12]);
      call(NATIVE_DATABASE.allocatePools);
      call(NATIVE_DATABASE.initializePools);
      // The isolated host worker executes the database-thread entry, not a
      // main-thread request that waits for a nonexistent background loader.
      // Map its native OS identity to role 4, then run original TLS allocation
      // and thread-entry setup. No ready/completion events are fabricated.
      call(0x80a9e5b8);
      set(0x80f00000 - 20940 + 16, get(0x800000e4));
      call(0x80a318a0, [4]);
      // Exact event initialization performed by Sys_SpawnDatabaseThread at
      // 0x80A31CB0..0x80A31D18, before it creates the worker. These are startup
      // counts, not a bypass of a pending asset load or a completion signal.
      for (const [offset, manual, signaled, label] of [[6004, 0, 0, 392], [6032, 1, 1, 412], [6060, 1, 1, 440], [6088, 1, 1, 464]]) {
        const event = 0x80f00000 - 21080 + offset;
        set(event + 24, 0x80d90000 + 19568 + label);
        call(0x80a3150c, [manual, signaled, event]);
      }
      poolsInitialized = true;
    },
    initializeStrings() {
      if (stringsInitialized) return;
      this.initializePools();
      call(0x80b5af48); call(0x80b5d134); call(0x80b627b0);
      call(0x80b61398, [0]);
      stringsInitialized = true;
    },
    initializeFiles() {
      if (filesInitialized) return;
      if (!fileTableInstalled) throw new Error('Install the original Wii file table first.');
      this.initializeStrings();
      call(0x80ce249c); // original single-thread file-service defaults
      const bytes = call(0x80ce0c20, [0]); // original layout / required heap size
      // 93860000 begins persistent model streams: reserve the FULL native FS
      // heap (253694 bytes here), not the earlier overlapping 128 KiB gap.
      if (!bytes || bytes > 0x50000) throw new Error(`Native file-service heap size is invalid: ${bytes}.`);
      memory.clear(0x93810000, bytes);
      call(0x80ce23ac, [0x93810000]); // original handle pools, mutex and device state
      filesInitialized = true;
      return bytes;
    },
    loadZone(zone) {
      if (disposed) throw new Error('Native database was disposed.');
      if (zoneLifecycle) throw new Error('Use the original outer zone loader in lifecycle mode.');
      if (zoneFailed) throw new Error('Dispose the native database after an interrupted zone load.');
      if (!fileTableInstalled) throw new Error('Install the original Wii file table before loading a native zone.');
      if (!(zone instanceof Uint8Array) || zone.length < 56 || zone.length > 32 * 1024 * 1024) throw new Error('Invalid native zone.');
      const header = new DataView(zone.buffer, zone.byteOffset, zone.length);
      const sizes = Array.from({ length: 8 }, (_, i) => header.getUint32(8 + i * 4));
      let next = nextZoneBlock;
      const blocks = sizes.map(size => { const base = next; next += Math.ceil((size + 128) / 128) * 128; return { base, size }; });
      if (next > TABLE) throw new Error('Zone blocks exceed the reserved native heap.');
      this.initializeFiles();
      memory.clear(nextZoneBlock, next - nextZoneBlock); memory.clear(TABLE, 0x42000);
      blocks.forEach(({ base, size }, i) => { set(TABLE + i * 8, base); set(TABLE + i * 8 + 4, size); });
      call(0x808dd968, [TABLE]);
      // The envelope has already been decompressed by the file service. Retail
      // code reads the 16-byte asset list, interns strings, allocates its asset
      // directory, and then loads every asset in its original order.
      const hostPointer = runtime._codtendo_db_allocate_input(zone.length - 40);
      if (!hostPointer) throw new Error('Native zone input allocation failed.');
      runtime.HEAPU8.set(zone.subarray(40), hostPointer);
      zoneFailed = true;
      // Full SP level zones (26-31 MB) need the allowed maximum dispatch budget.
      const ZONE_DISPATCHES = 33554432;
      call(0x808c5244, [], 0x817ff000, ZONE_DISPATCHES);
      call(NATIVE_DATABASE.push, [4]);
      const list = get(0x80e40000 - 22280);
      const assets = call(0x808d5360, [], 0x817ff000, ZONE_DISPATCHES);
      set(list + 12, assets); set(0x80e40000 - 22284, assets);
      call(0x808c52a0, [get(list + 8)], 0x817ff000, ZONE_DISPATCHES);
      call(NATIVE_DATABASE.pop); call(0x808ddca0);
      if (runtime._codtendo_db_get_cursor() !== zone.length - 40) throw new Error(`Native zone load ended early: ${runtime._codtendo_db_get_cursor()} of ${zone.length - 40} bytes consumed.`);
      nextZoneBlock = next; zoneFailed = false;
      return { assetListAddress: list, assetDirectoryAddress: assets, assets: get(list + 8), strings: get(list), blocks, ...this.inputStats(), registered: true, gameplayReady: false };
    },
    loadOriginalZone(name, compressed, flags = 2) {
      if (disposed) throw new Error('Native database was disposed.');
      if (!zoneLifecycle) throw new Error('Original zone loading requires a dedicated lifecycle arena.');
      if (zoneFailed) throw new Error('Dispose the database after an interrupted original zone load.');
      if (typeof name !== 'string' || !/^[a-z0-9_]{1,63}$/.test(name) || flags !== 2) throw new Error('Unsupported native zone request.');
      this.initializeFiles();
      this.mountLocalFile(`/${name}.ff`, compressed);
      const scratch = TABLE + 0x48000, before = runtime._codtendo_dvd_get_reads();
      memory.copy(scratch, new TextEncoder().encode(name + '\0'));
      zoneFailed = true;
      const result = call(0x808dc700, [scratch, flags], 0x817ff000, 33554432);
      const base = 0x80e5aa48, zone = get(base - 1716), record = base - 6400 + zone * 72;
      if (result !== 1 || zone < 1 || zone > 32 || string(record) !== name || memory.view(record + 68, 1)[0] !== 1 || runtime._codtendo_dvd_get_error()) throw new Error('Original zone loader did not complete its lifecycle.');
      const list = get(0x80e40000 - 22280), fileState = 0x80e40000 - 24760;
      const loaded = { name, flags, zone, assets: get(list + 8), assetListAddress: list, assetDirectoryAddress: get(list + 12),
        compressedBytes: get(fileState + 48), decompressedBytes: get(fileState + 60), dvdReads: runtime._codtendo_dvd_get_reads() - before,
        originalEntry: '0x808DC700', originalDecompression: true, registered: true, gameplayReady: false };
      zoneFailed = false;
      return loaded;
    },
    loadWeaponVariant(input, stringCount) {
      reset(input, stringCount); set(VARIANT_GLOBAL, FIRST_BLOCK);
      call(NATIVE_DATABASE.weaponVariant, [1]);
      return { address: FIRST_BLOCK, weaponDefAddress: get(FIRST_BLOCK + 8), bytesConsumed: runtime._codtendo_db_get_cursor(), fileReads: runtime._codtendo_db_get_reads(), blockCursors: Array.from({ length: 8 }, (_, i) => i === get(CURSOR + 40) ? get(CURSOR) : get(CURSOR + 8 + i * 4)), registered: false, aliasesResolved: false, gameplayReady: false };
    },
    findAsset(type, name) {
      if (!Number.isInteger(type) || type < 0 || type >= 43 || typeof name !== 'string' || !name.length || name.includes('\0')) throw new Error('Invalid native asset lookup.');
      const bytes = new TextEncoder().encode(name + '\0');
      if (bytes.length > 1024) throw new Error('Native asset name is too long.');
      const address = TABLE + 0x47000;
      memory.copy(address, bytes);
      const entry = call(0x808da6fc, [type, address]);
      // Non-creating original lookup: no default-asset substitution.
      return entry ? { entry, address: get(entry + 4), type: get(entry), nativeFlags: [...memory.view(entry + 8, 2)] } : null;
    },
    mountLocalFile(name, bytes) {
      if (disposed) throw new Error('Native database was disposed.');
      if (!fileTableInstalled || typeof runtime._codtendo_dvd_allocate_file !== 'function') throw new Error('Native local DVD byte service is unavailable.');
      if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 32 * 1024 * 1024 || typeof name !== 'string' || !/^\/[a-z0-9_.]+$/.test(name)) throw new Error('Invalid locally extracted DVD file.');
      const text = new TextEncoder().encode(name + '\0'), scratch = TABLE + 0x48000;
      if (text.length > 1024) throw new Error('Local DVD filename is too long.');
      memory.copy(scratch, text);
      const entry = call(0x800c90c0, [scratch]);
      if (entry === 0xffffffff) throw new Error('Local DVD file is absent from the original FST.');
      const pointer = runtime._codtendo_dvd_allocate_file(entry, bytes.length);
      if (!pointer) throw new Error('Local DVD file disagrees with original FST length or file-service limits.');
      runtime.HEAPU8.set(bytes, pointer);
      return { name, entry, bytes: bytes.length, hostFileBoundaryOnly: true, gameplayReady: false };
    },
    resolvePackedFile(name) {
      if (typeof name !== 'string' || !name.length || name.includes('\0')) throw new Error('Invalid native packed-file name.');
      const bytes = new TextEncoder().encode(name + '\0'), scratch = TABLE + 0x46000;
      if (bytes.length > 1024) throw new Error('Native packed-file name is too long.');
      memory.clear(scratch, 32); memory.copy(scratch + 32, bytes);
      const key = call(0x808ddb58, [scratch + 32]);
      if (!call(0x808d6e58, [scratch + 32, scratch, scratch + 8, scratch + 16])) return null;
      const handle = get(scratch), offset = get(scratch + 8) * 4294967296 + get(scratch + 12);
      return { name, key, file: string(handle), offset, size: get(scratch + 16), nativeHandle: handle };
    },
    zoneAssets(zone, type) {
      if (!zone?.registered || !Number.isInteger(zone.assets) || zone.assets < 0 || zone.assets > 100000 || !Number.isInteger(type) || type < 0 || type >= 43) throw new Error('Invalid registered zone asset directory.');
      const records = view(zone.assetDirectoryAddress, zone.assets * 8), assets = [];
      for (let i = 0; i < zone.assets; i++) {
        if (records.getUint32(i * 8) !== type) continue;
        const descriptor = zone.assetDirectoryAddress + i * 8, address = records.getUint32(i * 8 + 4);
        const name = string(call(0x808c4c44, [descriptor]));
        assets.push({ index: i, type, address, name });
      }
      return assets;
    },
    describeWeapon(name) {
      const asset = this.findAsset(24, name);
      if (!asset) return null;
      const variant = asset.address, definition = get(variant + 8);
      if (string(get(variant)) !== name || !definition) throw new Error('Native weapon registration disagrees with its name or definition.');
      const describeModel = address => address ? { address, name: string(get(address)), bones: memory.view(address + 4, 1)[0], roots: memory.view(address + 5, 1)[0], surfaces: memory.view(address + 6, 1)[0], streamBytes: get(address + 212), streamLocator: get(address + 224) } : null;
      const models = get(definition + 4), animations = get(variant + 16);
      return {
        ...asset, name, definition,
        viewmodels: models ? Array.from({ length: 16 }, (_, i) => describeModel(get(models + i * 4))) : [],
        hands: describeModel(get(definition + 8)),
        animations: animations ? Array.from({ length: 66 }, (_, slot) => {
          const address = get(animations + slot * 4), name = string(address);
          return { slot, name, asset: name?.length ? this.findAsset(4, name) : null };
        }) : [],
        // Descriptor links are real, but streamed geometry / .ahi data still
        // need the byte-accurate file adapter before native DObj evaluation.
        gameplayReady: false,
      };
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
      // Streams carry the LOD surfaces only (lodInfo at +40, 28 bytes each,
      // u16 numsurfs at +4); trailing non-LOD surfaces are never streamed.
      let surfaces = 0; for (let k = 0; k < 4; k++) surfaces += memory.view(modelAddress + 44 + k * 28, 2).reduce((a, b) => a * 256 + b, 0);
      if (!surfaces) surfaces = memory.view(modelAddress + 6, 1)[0];
      const root = Math.ceil((8 + count * 8) / 32) * 32;
      if (root + 4 + surfaces * 12 > payload.length || source.getUint32(root) !== surfaces) throw new Error('Native model stream surface count mismatch.');
      const address = nextModelStream, end = Math.ceil((address + payload.length) / 32) * 32;
      if (end > 0x93c00000) throw new Error('Native model stream heap is full.');
      const modelPointer = TABLE + 0x45000;
      memory.copy(address, payload); set(modelPointer, modelAddress);
      call(0x80c1dbb0, [0, address, modelPointer]);
      const records = get(modelAddress + 32);
      const pointers = Array.from({ length: surfaces }, (_, i) => ({ arrays: get(records + i * 84 + 60), display: get(records + i * 84 + 64) }));
      if (pointers.some(p => p.arrays < address || p.arrays >= end || p.display < address || p.display >= end)) throw new Error('Native model callback did not bind its stream pointers.');
      nextModelStream = end;
      return { modelName, address, bytes: payload.length, fixups: count, pointers, originalCallback: '0x80C1DBB0', rendered: false, gameplayReady: false };
    },
    inputStats() { return { consumed: runtime._codtendo_db_get_cursor(), reads: runtime._codtendo_db_get_reads(), error: runtime._codtendo_db_get_error() }; },
    dispose() { if (!disposed) runtime._codtendo_shutdown(); disposed = true; },
  };
}
