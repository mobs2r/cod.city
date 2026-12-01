import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateNativeKinoManifest, verifiedNativeBytes, verifiedNativeRange, loadNativeKinoSession } from '../web/runtime/native-kino-session.mjs';
import { findInlineWiiImages } from '../web/runtime/t5-assets.mjs';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { decodeGXTexture } from '../web/runtime/gx-texture.mjs';
import { inflateSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
async function fixture(context) {
  try { return JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') { context.skip('Build the local native Kino database first.'); return null; } throw error; }
}
test('native Kino loader rejects false gameplay claims, wrong order, arbitrary paths and malformed payload ranges', async context => {
  const manifest = await fixture(context); if (!manifest) return;
  assert.equal(validateNativeKinoManifest(manifest), manifest);
  for (const mutate of [m => m.gameplayReady = true, m => m.zones.reverse(), m => m.executable.dol.route = 'https://example.com/game.dol', m => m.m1911.stream.offset = -1, m => delete m.executable.fst, m => m.lifecycle.zones[0].zone = 0, m => m.lifecycle.zones[0].originalDecompression = false]) {
    const copy = structuredClone(manifest); mutate(copy);
    assert.throws(() => validateNativeKinoManifest(copy));
  }
  await assert.rejects(verifiedNativeBytes({ id: 'bad-source', route: '/api/slice/files/main-dol', bytes: 1, sha256: '0'.repeat(64) }, async () => new Response(Uint8Array.of(1))), /verification failed/);
  if (manifest.world) for (const mutate of [m => m.world.gameplayReady = true, m => m.world.streams[0].route = '/etc/passwd', m => m.world.streams[0].offset = -1, m => m.world.streams[1].name = m.world.streams[0].name, m => m.world.streams[0].size = 2 ** 40]) {
    const copy = structuredClone(manifest); mutate(copy); assert.throws(() => validateNativeKinoManifest(copy));
  }
  await assert.rejects(verifiedNativeRange({ route: '/api/slice/files/kino-pak', offset: 0, size: 32, sha256: '0'.repeat(64) }, async () => new Response(new Uint8Array(32))), /range was not honored/);
  await assert.rejects(verifiedNativeRange({ route: '/api/slice/files/kino-pak', offset: 0, size: 32, sha256: '0'.repeat(64) }, async () => new Response(new Uint8Array(32), { status: 206, headers: { 'Content-Range': 'bytes 0-31/32' } })), /verification failed/);
});
test('browser session adapter loads real six-zone DB, exact ranged M1911 stream and original Kino collision in one instance', async context => {
  const manifest = await fixture(context); if (!manifest) return;
  try { await readFile(new URL('.runtime/host/SC7E52/DATA/sys/main.dol', root)); }
  catch (error) { if (error.code === 'ENOENT') return context.skip('Local retail files are not in this checkout.'); throw error; }
  const paths = new Map([
    ['main-dol', 'sys/main.dol'], ['zombies-rel', 'files/wii_t5zombie_revf_rel.rel'], ['kino-fst', 'sys/fst.bin'],
    ...manifest.zones.map(z => [z.id, 'files/' + z.file]), ['common-zombie-pak', 'files/common_zombie.pak'], ['kino-pak', 'files/zombie_theater.pak'], ['highmip-pak', 'files/highmip.pak'],
  ]);
  const cache = new Map();
  const fetcher = async (route, options) => {
    const id = route.split('/').at(-1);
    const modules = { 'database-subset-module': 'database-subset.mjs', 'database-subset-wasm': 'database-subset.wasm' };
    assert.ok(paths.has(id) || modules[id], `Unexpected source request: ${id}`);
    const path = paths.has(id) ? '.runtime/host/SC7E52/DATA/' + paths.get(id) : '.runtime/database-subset-wasm/' + modules[id];
    if (!cache.has(path)) cache.set(path, await readFile(new URL(path, root)));
    const bytes = cache.get(path);
    if (options?.headers?.Range) {
      const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(options.headers.Range);
      return new Response(bytes.subarray(Number(start), Number(end) + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } });
    }
    return new Response(bytes);
  };
  const stages = [], importFactory = async () => (await import('../.runtime/database-subset-wasm/database-subset.mjs')).default;
  const session = await loadNativeKinoSession(manifest, { fetcher, importFactory, onProgress: p => stages.push(p.stage) });
  try {
    assert.equal(session.report.gameplayReady, false); assert.equal(session.report.gameFpsMeasured, false);
    assert.equal(session.report.zones.length, 6); assert.equal(session.report.m1911.binding.fixups, 70);
    assert.equal(session.report.m1911.registeredWeapon.index, 1);
    assert.equal(session.report.armory.length, 77);
    assert.ok(session.report.armory.some(w => w.name === 'ray_gun_zm'));
    assert.ok(session.report.armory.some(w => w.name === 'thundergun_zm'));
    assert.ok(session.report.zones.every(z => z.zone > 0 && z.originalDecompression));
    assert.equal(session.report.collision.subModels, 463);
    assert.equal(stages.at(-1), 'components-loaded-not-gameplay');
    const solid = session.trace({ start: [0, 0, 835], end: [0, 0, 835] });
    assert.equal(solid.allSolid, true); assert.equal(solid.fraction, 0);
    assert.equal(session.trace({ start: [0, 0, 2000], end: [100, 0, 2000] }).fraction, 1);
    if (manifest.world) {
      const world = await session.loadWorld();
      assert.equal(world.complete, true); assert.equal(world.surfaces.length, 6040); assert.equal(world.streamCells, 70);
      assert.equal(world.surfaces.reduce((n, s) => n + s.triangleCount, 0), 204060);
      assert.equal(world.materials.length, 474); assert.equal(world.images.length, 161); // 153 material images + 4 primary/4 secondary lightmaps
      assert.equal(world.lightmaps.length, 4); assert.ok(world.highmips > 100, 'resident low mips replaced by highmip.pak');
      assert.equal(world.shaderTranslationReady, false); assert.equal(world.gameplayReady, false);
      assert.equal(await session.loadWorld(), world, 'Repeated calls must reuse the verified snapshot.');
      assert.equal(new Set(world.surfaces.map(s => s.surfaceId)).size, 6040);
      const originals = new Map();
      for (const zone of manifest.zones) {
        const ff = cache.get('.runtime/host/SC7E52/DATA/files/' + zone.file);
        const bytes = inflateSync(ff.subarray(parseFastfileEnvelope(ff).zlibOffset));
        for (const image of findInlineWiiImages(bytes, { includeCubemaps: true, includeBuiltins: true })) if (!originals.has(image.name)) originals.set(image.name, { image, bytes });
      }
      for (const image of world.images) {
        if (/^\*lightmap\d+_(pri|sec)$/.test(image.name)) continue; // GfxWorld lightmaps (not inline material images)
        const original = originals.get(image.name); assert.ok(original, 'Missing original image ' + image.name + ' ' + image.width + 'x' + image.height + ' format ' + image.format);
        const i = original.image;
        // highmip.pak upgrades: a larger mip of the same format replaces the resident one.
        if (image.highmip) { assert.ok(image.width >= i.width && image.height >= i.height && image.format === i.format); continue; }
        assert.equal(image.width, i.width); assert.equal(image.height, i.height); assert.equal(image.format, i.format);
        assert.equal(image.faceCount, i.faceCount);
        assert.deepEqual(image.rgba, decodeGXTexture(original.bytes.subarray(i.dataOffset, i.dataOffset + i.dataBytes), i.width, i.height, i.format));
        for (let face = 0; face < (image.faces?.length ?? 0); face++) {
          const offset = i.dataOffset + face * i.dataBytes / i.faceCount;
          assert.deepEqual(image.faces[face], decodeGXTexture(original.bytes.subarray(offset, offset + i.dataBytes / i.faceCount), i.width, i.height, i.format));
        }
      }
    }
  } finally { session.dispose(); }
  assert.throws(() => session.trace({ start: [0, 0, 0], end: [0, 0, 0] }), /disposed/);
});
