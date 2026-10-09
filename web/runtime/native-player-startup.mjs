// Startup ABI only: these are translated retail functions, not movement,
// weapon or animation replacements. This module cannot spawn a playable player.
export const NATIVE_PLAYER_STARTUP = Object.freeze({
  registerGameplayDvars: 0x8080faec,
  stopspeedPointer: 0x80e112e0,
  serverMovementConstructor: 0x8094e210,
  serverMovementVtable: 0x80d74740,
  worldTraceCallback: 0x80815340,
  initializeMovementTree: 0x8080ee88,
  serverAnimationAllocator: 0x8096d734,
  movementTreePointer: 0x80e10000 - 3812,
  allocateServerState: 0x80970780,
  serverState: 0x80e9b868,
  allocateScriptVariables: 0x80b62fc8,
  initializeScriptVm: 0x80b6bf58,
  scriptVariableTable: 0x81010000 - 32200,
  scriptPublicTable: 0x81010000 - 32192,
  serverVmState: 0x81010000 + 11704,
  registerPlatformAllocators: 0x80a328e4,
  initializeScriptWorkspace: 0x80add534,
  platformAllocatorTable: 0x81090000 + 15752,
  renderWorkState: 0x81090000 + 17576,
});

export function createNativePlayerStartup(database) {
  const { memory, call } = database;
  const view = (address, bytes) => {
    const b = memory.view(address, bytes);
    return new DataView(b.buffer, b.byteOffset, bytes);
  };
  const word = address => view(address, 4).getUint32(0);
  const text = address => {
    const bytes = memory.view(address, 64), end = bytes.indexOf(0);
    if (end < 0) throw new Error('Unterminated native player startup name.');
    return new TextDecoder().decode(bytes.subarray(0, end));
  };
  let failed = false;
  let serverState;
  let scriptVm;
  let workspace;
  const run = action => {
    if (failed) throw new Error('Dispose the database after interrupted player startup.');
    failed = true;
    const result = action();
    failed = false;
    return Object.freeze({ ...result, gameplayReady: false, retailSpawnInitialized: false });
  };
  return {
    initializeScriptWorkspace() {
      if (failed) throw new Error('Dispose the database after interrupted player startup.');
      if (workspace) return workspace;
      return run(() => {
        // Use the original platform callback registration, then the original
        // boot-time work-memory setup. Its native requested size is 26*65536
        // +5242, rounded to 128 bytes by the retail driver. No larger guessed
        // capacity, JS allocator, graphics emulation or error bypass is added.
        call(NATIVE_PLAYER_STARTUP.registerPlatformAllocators);
        if (word(NATIVE_PLAYER_STARTUP.platformAllocatorTable + 20) !== 0x80a3282c) throw new Error('Original platform allocator callback registration failed.');
        call(NATIVE_PLAYER_STARTUP.initializeScriptWorkspace);
        const state = NATIVE_PLAYER_STARTUP.renderWorkState;
        const address = word(state + 60), bytes = word(state + 72);
        if (address < 0x90000000 || address % 32 || bytes !== 1709184 || address + bytes > 0x93000000 || word(state + 64) !== address || word(state + 68) !== address) throw new Error('Original script workspace allocation is invalid.');
        memory.view(address, bytes);
        workspace = Object.freeze({ originalEntries: Object.freeze([NATIVE_PLAYER_STARTUP.registerPlatformAllocators, NATIVE_PLAYER_STARTUP.initializeScriptWorkspace]), allocator: 0x80a3282c, address, bytes, gameplayReady: false, retailSpawnInitialized: false });
        return workspace;
      });
    },
    initializeServerScriptVm() {
      if (failed) throw new Error('Dispose the database after interrupted player startup.');
      if (scriptVm) return scriptVm;
      return run(() => {
        const table = word(NATIVE_PLAYER_STARTUP.scriptVariableTable);
        if (table < 0x90000000 || table % 32 || table + 8 > 0x93000000) throw new Error('Original script constructor must allocate its instance table first.');
        if (word(table)) throw new Error('Native server script variables already exist; refusing to reset live VM state.');
        // Exact server-instance calls in Com_Init at 80A288F0..80A288FC. The
        // constructors allocate only pointer tables, NOT the variable pool or
        // running VM. Both functions below execute original allocation/init.
        call(NATIVE_PLAYER_STARTUP.allocateScriptVariables, [0]);
        const variables = word(table), bytes = 44230 * 16;
        if (variables < 0x90000000 || variables % 128 || variables + bytes > 0x93000000) throw new Error('Original server script-variable allocation is invalid.');
        memory.view(variables, bytes);
        call(NATIVE_PLAYER_STARTUP.initializeScriptVm, [0]);
        const vm = NATIVE_PLAYER_STARTUP.serverVmState, publicState = word(NATIVE_PLAYER_STARTUP.scriptPublicTable);
        if (publicState < 0x90000000 || publicState + 176 > 0x93000000 || word(vm + 4) !== vm + 17176 || word(vm + 16) !== vm + 800 || word(vm + 12) !== vm + 32 || memory.view(publicState + 52, 1)[0] !== 1) throw new Error('Original server script VM did not initialize its stack/public state.');
        const rootObject = word(publicState + 48);
        if (!rootObject || rootObject >= 9315) throw new Error('Original server script VM did not allocate its root object.');
        scriptVm = Object.freeze({ originalEntries: Object.freeze([NATIVE_PLAYER_STARTUP.allocateScriptVariables, NATIVE_PLAYER_STARTUP.initializeScriptVm]), instance: 0, variables, variableBytes: bytes, publicState, vm, rootObject, animationScriptsLoaded: false, gameplayReady: false, retailSpawnInitialized: false });
        return scriptVm;
      });
    },
    allocateServerState() {
      if (failed) throw new Error('Dispose the database after interrupted player startup.');
      if (serverState) return serverState;
      return run(() => {
        // G's original allocation entry reserves its own bgs, animScriptData,
        // entities and four constructed client objects. Never substitute a
        // host-created animation context or write these native globals by hand.
        const base = NATIVE_PLAYER_STARTUP.serverState;
        if (word(base) || word(base + 8) || word(base + 20460)) throw new Error(`Native server state already exists; refusing to overwrite it (bgs 0x${word(base).toString(16)}, scripts 0x${word(base + 8).toString(16)}, entities 0x${word(base + 20460).toString(16)}).`);
        call(NATIVE_PLAYER_STARTUP.allocateServerState);
        const allocations = [[0, 24624], [8, 148224], [20460, 761600], [20468, 152064]].map(([offset, bytes]) => {
          const address = word(base + offset);
          if (address < 0x90000000 || address % 32 || address + bytes > 0x93000000 || word(base + offset + 4) !== address) throw new Error('Original server allocation did not produce valid paired hunk pointers.');
          memory.view(address, bytes);
          return Object.freeze({ address, bytes });
        });
        for (let i = 0; i < allocations.length; i++) for (let j = i + 1; j < allocations.length; j++) {
          const a = allocations[i], b = allocations[j];
          if (a.address < b.address + b.bytes && b.address < a.address + a.bytes) throw new Error('Original server allocations overlap.');
        }
        serverState = Object.freeze({ originalEntry: NATIVE_PLAYER_STARTUP.allocateServerState, allocations: Object.freeze(allocations), gameplayReady: false, retailSpawnInitialized: false });
        return serverState;
      });
    },
    registerGameplayDvars() {
      return run(() => {
        // Prerequisite: the caller initialized the original dvar pool. This
        // function registers its own retail names, flags, ranges and defaults.
        call(NATIVE_PLAYER_STARTUP.registerGameplayDvars);
        const dvar = word(NATIVE_PLAYER_STARTUP.stopspeedPointer);
        if (!dvar || text(word(dvar)) !== 'stopspeed') throw new Error('Original BG registration did not produce stopspeed.');
        const value = view(dvar + 24, 4).getFloat32(0);
        if (!Number.isFinite(value) || value < 0) throw new Error('Invalid native stopspeed value.');
        return { originalEntry: NATIVE_PLAYER_STARTUP.registerGameplayDvars, stopspeed: value };
      });
    },
    constructServerMovement(address) {
      // Host-owned development storage only; never clear a live native object,
      // a loaded zone, or the player state. Original code owns all fields here.
      if (!Number.isInteger(address) || address % 16 || address < 0x93f04000 || address + 2224 > 0x93f10000) throw new Error('Native movement object requires aligned reserved player scratch RAM.');
      return run(() => {
        memory.clear(address, 2224);
        call(NATIVE_PLAYER_STARTUP.serverMovementConstructor, [address]);
        const vtable = word(address + 496);
        if (vtable !== NATIVE_PLAYER_STARTUP.serverMovementVtable) throw new Error('Original PM constructor did not bind its retail world-trace object.');
        const callback = word(vtable + 28);
        if (callback !== NATIVE_PLAYER_STARTUP.worldTraceCallback) throw new Error('Original PM constructor did not bind its retail world-trace object.');
        return { originalEntry: NATIVE_PLAYER_STARTUP.serverMovementConstructor, address, vtable, traceCallback: callback };
      });
    },
    initializeMovementAnimations() {
      return run(() => {
        // Actual server call/allocator at 8096E3DC..8096E3E4. The native loader
        // creates the eleven-entry movement tree; no synthetic tree is supplied.
        call(NATIVE_PLAYER_STARTUP.initializeMovementTree, [NATIVE_PLAYER_STARTUP.serverAnimationAllocator]);
        const tree = word(NATIVE_PLAYER_STARTUP.movementTreePointer);
        if (!tree || word(tree + 4) !== 11) throw new Error('Original BG movement tree was not initialized.');
        return { originalEntry: NATIVE_PLAYER_STARTUP.initializeMovementTree, allocator: NATIVE_PLAYER_STARTUP.serverAnimationAllocator, tree, animations: 11 };
      });
    },
  };
}
