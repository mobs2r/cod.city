import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { createNativePlayerStartup, NATIVE_PLAYER_STARTUP } from '../web/runtime/native-player-startup.mjs';

test('retail server PM constructor runs translated code without a fabricated vtable', async context => {
  let factory, dol, rel;
  try {
    factory = (await import('../.runtime/player-subset-wasm/player-subset.mjs')).default;
    const prefix = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
    [dol, rel] = await Promise.all([readFile(new URL('sys/main.dol', prefix)), readFile(new URL('files/wii_t5zombie_revf_rel.rel', prefix))]);
  } catch (error) {
    if (['ENOENT', 'ERR_MODULE_NOT_FOUND'].includes(error.code)) { context.skip('Local retail files/player WASM are unavailable.'); return; }
    throw error;
  }
  const runtime = await factory(), database = createNativeDatabase(runtime, dol, rel);
  const startup = createNativePlayerStartup(database);
  try {
    database.initializePools();
    const movement = startup.constructServerMovement(0x93f04000);
    assert.equal(movement.vtable, NATIVE_PLAYER_STARTUP.serverMovementVtable);
    assert.equal(movement.traceCallback, 0x80815340);
    assert.equal(movement.gameplayReady, false);
    // Provenance only: this native identifier does not mean diving runs yet.
    assert.equal(new TextDecoder().decode(database.memory.view(0x80d77208, 12)), 'divetoprone\0');
    assert.throws(() => startup.constructServerMovement(0x90000000), /reserved player scratch/);
    assert.throws(() => startup.constructServerMovement(0x93f04001), /aligned/);
    assert.equal(runtime._codtendo_get_mmio_reads(), 0);
    assert.equal(runtime._codtendo_get_mmio_writes(), 0);
    assert.equal(runtime._codtendo_get_exception(), 0);
    assert.ok(runtime._codtendo_get_dispatch_count() > 0);
    const state = startup.allocateServerState();
    assert.equal(state.originalEntry, NATIVE_PLAYER_STARTUP.allocateServerState);
    assert.deepEqual(state.allocations.map(a => a.bytes), [24624, 148224, 761600, 152064]);
    assert.ok(state.allocations.every(a => a.address >= 0x90000000 && a.address % 32 === 0));
    assert.equal(state.gameplayReady, false);
    const count = runtime._codtendo_get_dispatch_count();
    startup.allocateServerState();
    assert.equal(runtime._codtendo_get_dispatch_count(), count, 'do not allocate server memory twice');
    assert.equal(runtime._codtendo_get_mmio_reads(), 0);
    assert.equal(runtime._codtendo_get_mmio_writes(), 0);
  } finally { database.dispose(); }
  assert.throws(() => startup.constructServerMovement(0x93f04000), /disposed/);
});

test('full original zone/player probe verifies server memory, VM and animation bindings but stays non-playable', { timeout: 120000 }, async context => {
  try {
    await readFile(new URL('../.runtime/player-subset-wasm/player-subset.wasm', import.meta.url));
    await readFile(new URL('../.runtime/host/SC7E52/DATA/sys/main.dol', import.meta.url));
  } catch (error) {
    if (error.code === 'ENOENT') { context.skip('Local retail files/player WASM are unavailable.'); return; }
    throw error;
  }
  // Execute now; a saved report from a previous binary is not test evidence.
  await promisify(execFile)(process.execPath, ['tools/probe-native-player.mjs'], { timeout: 110000, windowsHide: true });
  const report = JSON.parse(await readFile(new URL('../.runtime/database-subset-wasm/player-probe.json', import.meta.url), 'utf8'));
  const globals = report.milestones.find(stage => stage.originalEntry === NATIVE_PLAYER_STARTUP.registerGameplayDvars);
  const movement = report.milestones.find(stage => stage.originalEntry === NATIVE_PLAYER_STARTUP.serverMovementConstructor);
  const animations = report.milestones.find(stage => stage.originalEntry === NATIVE_PLAYER_STARTUP.initializeMovementTree);
  const server = report.milestones.find(stage => stage.originalEntry === NATIVE_PLAYER_STARTUP.allocateServerState);
  assert.equal(globals?.stopspeed, 100);
  assert.equal(movement?.traceCallback, NATIVE_PLAYER_STARTUP.worldTraceCallback);
  assert.equal(animations?.animations, 11);
  assert.ok(animations?.tree >= 0x90000000 && animations.tree < 0x94000000);
  assert.equal(server?.constructorIndex, 39);
  assert.deepEqual(server?.allocations.map(a => a.bytes), [24624, 148224, 761600, 152064]);
  assert.ok(report.milestones.some(stage => stage.stage === 'original-server-dvar-registration'));
  const workspace = report.milestones.find(stage => stage.stage === 'original-server-script-workspace');
  assert.deepEqual(workspace?.originalEntries, [NATIVE_PLAYER_STARTUP.registerPlatformAllocators, NATIVE_PLAYER_STARTUP.initializeScriptWorkspace]);
  assert.equal(workspace?.bytes, 1709184);
  assert.equal(workspace?.allocator, 0x80a3282c);
  const vm = report.milestones.find(stage => stage.stage === 'original-server-script-vm-initialization');
  assert.deepEqual(vm?.originalEntries, [NATIVE_PLAYER_STARTUP.allocateScriptVariables, NATIVE_PLAYER_STARTUP.initializeScriptVm]);
  assert.equal(vm?.variableBytes, 707680);
  assert.equal(vm?.rootObject, 1);
  assert.equal(vm?.animationScriptsLoaded, false);
  const bindings = report.milestones.find(stage => stage.stage === 'original-server-animation-bindings');
  assert.equal(bindings?.originalCaller, 0x8096e108);
  assert.equal(bindings?.context, server.allocations[0].address);
  assert.equal(bindings?.scriptData, server.allocations[1].address);
  assert.equal(bindings?.callbacks.length, 10);
  assert.equal(bindings?.animationScriptsLoaded, false);
  assert.deepEqual(report.arenas.map(a => [a.base, a.bytes]), [[0x90000000, 0x600000], [0x90600000, 0x2a00000]]);
  assert.equal(report.arenas.reduce((sum, a) => sum + a.bytes, 0), 48 * 1024 * 1024);
  for (const stage of report.milestones) {
    assert.equal(stage.gameplayReady, false);
    assert.equal(stage.retailSpawnInitialized, false);
  }
  assert.equal(report.gameplayReady, false);
  assert.equal(report.retailSpawnInitialized, false);
  assert.equal(report.phase, 'original-server-game-startup');
  assert.equal(report.mmioReads, 0);
  assert.equal(report.mmioWrites, 0);
});

test('interrupted native startup is poisoned instead of accepting a NULL callback', () => {
  const memory = { clear() {}, view() { return new Uint8Array(4); } };
  let calls = 0;
  const startup = createNativePlayerStartup({ memory, call() { calls++; } });
  assert.throws(() => startup.constructServerMovement(0x93f04000), /retail world-trace/);
  assert.throws(() => startup.registerGameplayDvars(), /interrupted/);
  assert.equal(calls, 1);
});

test('script VM startup rejects absent constructor state before following NULL pointers', () => {
  const memory = { view() { return new Uint8Array(4); } };
  let calls = 0;
  const startup = createNativePlayerStartup({ memory, call() { calls++; } });
  assert.throws(() => startup.initializeServerScriptVm(), /script constructor/);
  assert.throws(() => startup.allocateServerState(), /interrupted/);
  assert.equal(calls, 0);
});

test('server-probe arena layouts must stay inside the reserved lifecycle span', () => {
  for (const options of [
    { zoneLifecycle: true, zoneArenaSplit: 0x90500000 },
    { zoneLifecycle: true, zoneArenaSplit: 0x91000001 },
    { zoneLifecycle: true, zoneArenaSplit: 0x93100000 },
    { zoneArenaSplit: 0x90600000 },
  ]) assert.throws(() => createNativeDatabase(null, null, null, options), /zone arena split/);
});
