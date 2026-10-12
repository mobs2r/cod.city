import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { createNativeCollision } from '../web/runtime/native-collision.mjs';
import { createNativeMovement } from '../web/runtime/native-movement.mjs';
import { readNativeMapEntsHeader, parseEntityString, originalZombiesSpawns, readNativeStringTable, zombieStartingPoints } from '../web/runtime/native-map-ents.mjs';
import { createKinoPmove, PMOVE_RETAIL } from '../web/game/kino-pmove.mjs';
import { createInventory, MASK_SHOT } from '../web/game/kino-weapon.mjs';
import { findWeaponFieldTable, weaponCombatStats } from '../web/runtime/native-weapon-fields.mjs';

// Original Wii code end to end: six zones, MapEnts spawn, zombiemode.csv,
// CM_BoxTrace, PM_Accelerate and PM_ClipVelocity under the Pmove port.
test('Kino Stage 1.1: original spawn, native movement/collision walk and M1911 hit traces', async context => {
  const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
  let manifest, factory, moveFactory, dol, rel;
  try {
    manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
    factory = (await import('../.runtime/database-subset-wasm/database-subset.mjs')).default;
    moveFactory = (await import('../.runtime/movement-subset-wasm/movement-subset.mjs')).default;
    dol = await readFile(new URL('sys/main.dol', host)); rel = await readFile(new URL('files/wii_t5zombie_revf_rel.rel', host));
  } catch (e) { if (['ENOENT', 'ERR_MODULE_NOT_FOUND'].includes(e.code)) return context.skip('Local retail inputs or native subsets are unavailable.'); throw e; }
  if (!manifest.mapEnts) return context.skip('Run node tools/verify-native-database.mjs to record MapEnts.');
  const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
  const nm = createNativeMovement(await moveFactory(), dol, rel);
  try {
    db.installFileTable(await readFile(new URL('sys/fst.bin', host)));
    for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
    const header = readNativeMapEntsHeader(db.memory, db.findAsset(16, manifest.mapEnts.name).address);
    assert.equal(header.entityStringAddress, 0); assert.equal(header.numEntityChars, manifest.mapEnts.numEntityChars);
    const pak = await readFile(new URL('files/zombie_theater.pak', host)), s = manifest.mapEnts.stream;
    const spawns = originalZombiesSpawns(parseEntityString(new TextDecoder('latin1').decode(pak.subarray(s.offset, s.offset + s.size))));
    assert.deepEqual(spawns[0].origin, [-101, -1256, 108]); assert.deepEqual(spawns[0].angles, [0, 61.4, 0]);
    assert.equal(zombieStartingPoints(readNativeStringTable(db.memory, db.findAsset(38, 'mp/zombiemode.csv').address), 1, 1), 500);
    const cm = createNativeCollision(db); cm.loadMap();
    // Original CM_TransformedBoxTrace on the closed theater door brush (*46).
    const door = cm.traceModel({ model: 46, start: [60, -260, 60], end: [60, -130, 60], mask: 1, origin: [60, -194, 44] });
    assert.ok(Math.abs(door.fraction - .50673) < 1e-4 && door.normal[1] === -1 && door.contents === 1, JSON.stringify(door));
    assert.equal(cm.traceModel({ model: 46, start: [300, -260, 60], end: [300, -130, 60], mask: 1, origin: [60, -194, 44] }).fraction, 1);
    const shut = cm.traceModel({ model: 46, start: [20, -260, 60], end: [20, -130, 60], mask: 1, origin: [60, -194, 44] });
    const open = cm.traceModel({ model: 46, start: [20, -260, 60], end: [20, -130, 60], mask: 1, origin: [60, -194, 44], angles: [0, 103, 0] });
    assert.ok(shut.fraction < 1 && open.fraction === 1, 'rotated to its script_angles the leaf leaves the doorway');
    assert.equal(cm.trace({ start: [60, -260, 60], end: [60, -130, 60] }).fraction, 1, 'the world itself leaves the doorway open');
    const pm = createKinoPmove({ trace: r => cm.trace(r), accelerate: a => nm.accelerate(a), clipVelocity: (v, n) => nm.clipVelocity(v, n), spawn: spawns[0], constants: PMOVE_RETAIL });
    assert.ok(Math.abs(pm.spawn.placedOrigin[2] - 80.125) < .01, `placed ${pm.spawn.placedOrigin}`);
    const yaw = spawns[0].angles[1] * Math.PI / 180, forward = [Math.cos(yaw), Math.sin(yaw), 0], right = [Math.sin(yaw), -Math.cos(yaw), 0];
    let state;
    for (let i = 0; i < 120; i++) state = pm.step({ moveX: 0, moveY: 1, yaw, pitch: 0, forward, right, stance: 'stand', sprint: false, jumpRequested: false }, 1 / 60);
    assert.equal(state.grounded, true);
    const moved = Math.hypot(state.position[0] - pm.spawn.placedOrigin[0], state.position[1] - pm.spawn.placedOrigin[1]);
    assert.ok(moved > 250 && moved < 400, `moved ${moved}`);
    // Original walls: walking into the lobby's north wall for 6 s cannot tunnel.
    for (let i = 0; i < 360; i++) state = pm.step({ moveX: 0, moveY: 1, yaw: Math.PI / 2, pitch: 0, forward: [0, 1, 0], right: [1, 0, 0], stance: 'stand', sprint: false }, 1 / 60);
    const probe = cm.trace({ start: state.position, end: state.position, mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 });
    assert.equal(probe.startSolid, false, 'player hull must never end inside original collision');
    const weapon = createInventory({ stats: { m1911_zm: { clipSize: 8, startRounds: 32, maxRounds: 80, damage: 20, fireTime: 96, reloadTime: 1630, raiseTime: 100, dropTime: 100, fireType: 1, shotCount: 1 } }, trace: r => cm.trace(r) });
    weapon.give('m1911_zm');
    for (let i = 0; i < 10; i++) weapon.step({ yaw, pitch: 0, pressed: {} }, 1 / 60, { ...state, eyeHeight: 60 });
    assert.equal(weapon.step({ yaw, pitch: 0, fire: true, pressed: { fire: true } }, 1 / 60, { ...state, eyeHeight: 60 }).fireAccepted, true);
    const [hit] = weapon.takeHits();
    assert.ok(hit && hit.distance > 0 && hit.distance < 8192, 'shot must hit original Kino collision');
    assert.equal(MASK_SHOT, 0x2802831);
    // Original WeaponFullDef field table: verified reference values.
    const table = findWeaponFieldTable(db.memory);
    const read = name => { const w = db.describeWeapon(name); return weaponCombatStats(db.memory, w.address, w.definition, table); };
    const m1911 = read('m1911_zm'), ray = read('ray_gun_zm'), ak = read('ak74u_zm');
    assert.deepEqual([m1911.clipSize, m1911.damage, m1911.fireTime, m1911.startRounds, m1911.maxRounds, m1911.fireType], [8, 20, 96, 32, 80, 1]);
    assert.deepEqual([ray.clipSize, ray.damage, ray.fireTime, ray.maxRounds], [20, 1000, 330, 160]);
    assert.deepEqual([ak.clipSize, ak.maxRounds, ak.fireTypeName], [20, 160, 'full-auto']);
  } finally { db.dispose(); nm.dispose(); }
});
