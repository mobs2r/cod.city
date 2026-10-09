import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDiskSource, groupDiscFiles, identifyImage, modesFor, createDiscFetcher, MODE_REQUIREMENTS } from '../web/runtime/disk-source.mjs';
import { channelOpen, discOpensChannel, OFFLINE_CHANNELS } from '../web/access-policy.mjs';

// Picked files in the shape of <input webkitdirectory>: Blobs with a relative path.
const file = (path, bytes = new Uint8Array([1, 2, 3, 4])) => Object.assign(new Blob([bytes]), { webkitRelativePath: path, name: path.split('/').pop() });
const boot = id => new Uint8Array([...id].map(c => c.charCodeAt(0)).concat([0, 0]));
function memoryStorage() { const m = new Map(); return { kind: 'memory', m, async put(k, v) { m.set(k, v); }, async get(k) { return m.get(k) ?? null; } }; }
const zombieFolder = root => [file(`${root}/sys/boot.bin`, boot('SC7E52')), ...MODE_REQUIREMENTS.SC7E52.zombies.map(p => file(`${root}/${p}`)), file(`${root}/files/readme.txt`)];

test('extracted folders are grouped by sys/boot.bin and their modes follow the files present', async () => {
  const { discs, images } = await groupDiscFiles([...zombieFolder('Black Ops/DATA'), file('elsewhere/notes.txt')]);
  assert.equal(discs.length, 1); assert.equal(images.length, 0);
  assert.equal(discs[0].discId, 'SC7E52'); assert.ok(discs[0].files.has('files/zombie_theater.ff')); assert.ok(!discs[0].files.has('elsewhere/notes.txt'));
  assert.deepEqual(modesFor('SC7E52', [...discs[0].files.keys()]), ['zombies']);
  assert.deepEqual(modesFor('SC7E52', ['sys/main.dol']), []);
});

test('disc images are recognised; encrypted ISO/WBFS ask for an extracted folder', () => {
  const iso = new Uint8Array(0x300); iso.set(boot('RVYE52')); new DataView(iso.buffer).setUint32(0x18, 0x5d1c9ea3);
  assert.deepEqual([identifyImage(iso).format, identifyImage(iso).discId, identifyImage(iso).needsExtraction], ['iso', 'RVYE52', true]);
  const wbfs = new Uint8Array(0x300); wbfs.set([87, 66, 70, 83]); wbfs.set(boot('SC7E52'), 0x200);
  assert.equal(identifyImage(wbfs).format, 'wbfs');
  const rvz = new Uint8Array(0x300); rvz.set([82, 86, 90, 1]); rvz.set(boot('SM8E52'), 0x58);
  assert.deepEqual([identifyImage(rvz).format, identifyImage(rvz).discId, identifyImage(rvz).readable], ['rvz', 'SM8E52', false]);
  assert.equal(identifyImage(new Uint8Array(0x300)), null);
});

test('loadDiscFiles caches the needed files locally, reports status, and serves reads and ranges', async () => {
  const storage = memoryStorage(), src = createDiskSource({ storage });
  const [status] = await src.loadDiscFiles(zombieFolder('BO'));
  assert.deepEqual([status.discId, status.title, status.modes, status.cached, status.uploaded], ['SC7E52', 'Black Ops', ['zombies'], true, false]);
  assert.ok(storage.m.has('SC7E52/files/zombie_theater.ff')); assert.ok(!storage.m.has('SC7E52/files/readme.txt'), 'only files the loaders read');
  assert.deepEqual((await src.discStatus()).map(d => [d.discId, d.modes, d.source]), [['SC7E52', ['zombies'], 'picked']]);
  // A later visit (fresh source, same storage) still knows the cached disc.
  const later = createDiskSource({ storage });
  assert.deepEqual((await later.discStatus()).map(d => [d.discId, d.modes, d.source]), [['SC7E52', ['zombies'], 'cache']]);
  assert.deepEqual([...await later.read('SC7E52', 'files/zombie_theater.ff', { offset: 1, length: 2 })], [2, 3]);
  const fetcher = createDiscFetcher(later, { 'kino-zone': { discId: 'SC7E52', path: 'files/zombie_theater.ff' } });
  const whole = await fetcher('/api/slice/files/kino-zone'); assert.equal(whole.status, 200); assert.deepEqual([...new Uint8Array(await whole.arrayBuffer())], [1, 2, 3, 4]);
  const part = await fetcher('/api/slice/files/kino-zone', { headers: { Range: 'bytes=2-3' } }); assert.equal(part.status, 206); assert.equal(part.headers.get('Content-Range'), 'bytes 2-3/*');
  assert.equal((await fetcher('/api/slice/files/unknown')).status, 404);
  await assert.rejects(later.read('RVYE52', 'files/mak.ff'), /not loaded/);
});

test('access: a loaded disc opens its offline modes without sign-in; multiplayer still needs Illicit', () => {
  const signedOut = { schema: 1, accountVerified: false }, discs = [{ discId: 'SC7E52', modes: ['zombies', 'survival'] }];
  assert.deepEqual(OFFLINE_CHANNELS, ['zombies', 'survival', 'coop']);
  assert.equal(channelOpen('zombies', signedOut, 'cod.city'), false);
  assert.equal(channelOpen('zombies', signedOut, 'cod.city', Date.now(), { discs }), true);
  assert.equal(channelOpen('survival', signedOut, 'cod.city', Date.now(), { discs }), true);
  assert.equal(channelOpen('coop', signedOut, 'cod.city', Date.now(), { discs }), false, 'only the modes that disc provides');
  assert.equal(channelOpen('multiplayer', signedOut, 'cod.city', Date.now(), { discs: [{ discId: 'SC7E52', modes: ['multiplayer'] }] }), false, 'online needs sign-in');
  assert.equal(discOpensChannel('multiplayer', [{ modes: ['multiplayer'] }]), false);
  assert.equal(channelOpen('customize', signedOut, 'cod.city'), true);
});
