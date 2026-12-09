import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createHash } from 'node:crypto';

const expected = {
  kino: { mode: "zombies", map: "Kino der Toten", dispatches: 748, relocations: 115904, content: "kino-zone" },
  nuketown: { mode: "multiplayer", map: "Nuketown", dispatches: 748, relocations: 114516, content: "nuketown-zone" },
  underground: { mode: "survival", map: "Underground", dispatches: 672, relocations: 110384, content: "underground-survival" },
};

test("constructor provenance cannot mark a mode playable", async (context) => {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(new URL("../build/playable-slices.json", import.meta.url), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return context.skip("Local user-supplied runtime has not been built.");
    throw error;
  }

  assert.equal(manifest.status, "three-constructor-tests-not-gameplay");
  assert.equal(manifest.movementRequirements.diveToProne.required, true);
  assert.equal(manifest.movementRequirements.diveToProne.status, 'native-gameplay-path-unverified');
  // Survival stand-ins (verified multiplayer maps, loaded through /api/native-mp)
  // carry no constructor trace and never claim readiness.
  const standIns = manifest.slices.filter(s => s.standIn === true);
  for (const s of standIns) {
    assert.equal(s.mode, 'survival'); assert.equal(s.discId, 'SC7E52'); assert.equal(s.nativeManifest, '/api/native-mp'); assert.equal(s.standInFor, 'mp_underground');
    assert.ok(Object.values(s.readiness).every(v => v === false), `${s.id} claims nothing`);
  }
  // The Makin campaign preview (verified native-t4 level) carries no constructor trace either.
  const campaigns = manifest.slices.filter(s => s.mode === 'coop');
  for (const s of campaigns) {
    assert.equal(s.id, 'campaign-mak'); assert.equal(s.discId, 'RVYE52'); assert.equal(s.mapId, 'campaign'); assert.equal(s.nativeManifest, '/api/native-t4');
    assert.ok(Object.values(s.readiness).every(v => v === false), `${s.id} claims nothing`);
  }
  // The Asylum zombies preview (verified native-t4mp map) carries no constructor trace and claims nothing.
  for (const s of manifest.slices.filter(s => s.mode === 'zombies' && !s.trace)) {
    assert.equal(s.id, 'zombies-zm_asylum'); assert.equal(s.discId, 'RVYE52'); assert.equal(s.mapId, 'zm_asylum'); assert.equal(s.level, 'mp_asylum'); assert.equal(s.nativeManifest, '/api/native-t4mp');
    assert.ok(Object.values(s.readiness).every(v => v === false), `${s.id} claims nothing`);
  }
  // Extra multiplayer maps (verified through /api/native-mp, no constructor trace) claim nothing either.
  for (const s of manifest.slices.filter(s => s.mode === 'multiplayer' && !s.trace)) {
    assert.match(s.id, /^multiplayer-mp_[a-z]+$/); assert.equal(s.discId, 'SC7E52'); assert.equal(s.nativeManifest, '/api/native-mp');
    assert.ok(Object.values(s.readiness).every(v => v === false), s.id + ' claims nothing');
  }
  const traced = manifest.slices.filter(s => !s.standIn && s.trace);
  assert.deepEqual(traced.map(({ id }) => id), Object.keys(expected));

  for (const slice of traced) {
    const target = expected[slice.id];
    assert.equal(slice.mode, target.mode);
    assert.equal(slice.map, target.map);
    assert.equal(slice.trace.status, "entry-returned");
    assert.equal(slice.trace.exception, 0);
    assert.equal(slice.trace.dispatches, target.dispatches);
    assert.equal(slice.trace.relocationsApplied, target.relocations);
    assert.equal(slice.readiness.translatedConstructor, true);
    assert.equal(slice.readiness.gameplayReady, false);
    assert.equal(slice.readiness.retailDiveToProneVerified, false);
    assert.equal(slice.readiness.retailWorldRendered, false);
    assert.ok(slice.content[0].zlibBytes > 0);
    assert.ok(slice.content.some(({ id }) => id === target.content));
    if (slice.id === 'kino') for (const required of ['kino-temp', 'common-level-temp-zombie', 'highanim']) {
      assert.ok(slice.content.some(a => a.id === required && a.sha256.length === 64));
    }
    if (slice.id === 'kino' && slice.nativeComponents?.length) {
      const component = slice.nativeComponents.find(c => c.id === 'animation-binder');
      assert.equal(component.gameplayReady, false);
      assert.equal(component.entry, '0x80AB45E8');
      assert.equal(component.wasm.sha256.length, 64);
      let bytes = null;
      try { bytes = await readFile(new URL(`../${component.wasm.file}`, import.meta.url)); }
      catch (error) { if (error?.code !== "ENOENT") throw error; }
      if (bytes) {
        assert.equal(bytes.subarray(0, 4).toString('hex'), '0061736d');
        assert.equal(bytes.length, component.wasm.bytes);
        assert.equal(createHash('sha256').update(bytes).digest('hex'), component.wasm.sha256);
      }
      if (component.verification) {
        assert.equal(component.status, 'native-pose-and-single-model-hierarchy-verified');
        assert.equal(component.verification.clipsVerified, 698);
        assert.equal(component.verification.m1911ClipsVerified, 41);
        assert.equal(component.verification.model.bones, 10);
        assert.equal(component.verification.model.handsAttachmentReady, false);
        assert.equal(component.verification.gameFpsMeasured, false);
      }
      const database = slice.nativeComponents.find(c => c.id === 'native-database-collision');
      if (database) {
        assert.equal(database.gameplayReady, false); assert.equal(database.manifestRoute, '/api/native-kino');
        assert.equal(database.entry, '0x808C5244');
        if (database.verification) {
          assert.equal(database.verification.zones, 6); assert.equal(database.verification.registeredAssets, 10940);
          assert.equal(database.verification.collisionSubModels, 463);
          assert.equal(database.verification.nativeWeaponRegistryReady, true);
          assert.equal(database.verification.originalZoneLifecycle, true);
          assert.equal(database.verification.worldRendered, false);
          assert.equal(database.verification.gameFpsMeasured, false);
        }
      }
    }

    let wasm = null;
    try { wasm = await readFile(new URL(`../${slice.executable.wasm.file}`, import.meta.url)); }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
    if (wasm) {
      assert.equal(wasm.subarray(0, 4).toString("hex"), "0061736d");
      assert.equal(wasm.byteLength, slice.executable.wasm.bytes);
    }
  }
});
