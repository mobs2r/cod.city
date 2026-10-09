import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { readNativeCharacterModel, flattenCharacterModel, readNativeModelBounds } from '../web/runtime/native-xmodel.mjs';

// Kino props from the resolved retail DB: streamed LOD surfaces bound by the
// original .xgm callback (Juggernog), multi-bone batch displays with PNMTXIDX
// (Quick Revive), zero-area source triangles in strips (box lid) and resident
// LOD0 (Pack-a-Punch). Decoded bounds must equal each model header.
test('Kino prop XModels decode to their original header bounds', async context => {
  const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
  let manifest, factory, dol, rel;
  try {
    manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
    factory = (await import('../.runtime/database-subset-wasm/database-subset.mjs')).default;
    dol = await readFile(new URL('sys/main.dol', host)); rel = await readFile(new URL('files/wii_t5zombie_revf_rel.rel', host));
  } catch (e) { if (['ENOENT', 'ERR_MODULE_NOT_FOUND'].includes(e.code)) return context.skip('Local retail inputs or native subsets are unavailable.'); throw e; }
  if (!manifest.props) return context.skip('Run node tools/verify-native-database.mjs to record props.');
  const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
  try {
    db.installFileTable(await readFile(new URL('sys/fst.bin', host)));
    for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
    const expected = new Map(manifest.props.models.map(m => [m.name, m]));
    for (const name of ['zombie_treasure_box', 'zombie_treasure_box_lid', 'zombie_vending_jugg', 'zombie_vending_revive', 'zombie_vending_packapunch', 'zombie_teddybear']) {
      const asset = db.findAsset(5, name), header = readNativeModelBounds(db.memory, asset.address), m = expected.get(name);
      if (m.stream) {
        const pak = await readFile(new URL('files/' + m.stream.file, host)), payload = pak.subarray(m.stream.offset, m.stream.offset + m.stream.size);
        assert.equal(createHash('sha256').update(payload).digest('hex'), m.stream.sha256);
        db.bindModelStream(asset.address, payload);
      }
      const flat = flattenCharacterModel(readNativeCharacterModel(db.memory, asset.address));
      assert.equal(flat.surfaces.reduce((n, s) => n + s.triangles, 0), m.triangles, name);
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const s of flat.surfaces) for (let i = 0; i < s.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], s.positions[i]); hi[i % 3] = Math.max(hi[i % 3], s.positions[i]); }
      [...lo, ...hi].forEach((v, i) => assert.ok(Math.abs(v - [...header.mins, ...header.maxs][i]) < .05, `${name} bounds`));
    }
  } finally { db.dispose(); }
});
