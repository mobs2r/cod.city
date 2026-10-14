import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packRoute, validatePack, packResponse, localPackMode } from '../web/runtime/local-pack.mjs';

const entry = (route, i = 0) => ({ route, path: `data/${i}.json`, bytes: 3, type: 'application/json' });
const valid = () => ({ schema: 1, product: 'cod.city', files: ['/api/native-kino', '/api/native-mp', '/api/playable-slices', '/api/customization/catalog'].map(entry) });

test('local packs cannot supply identity, economy or matchmaking responses', () => {
  assert.equal(packRoute('/api/native-t4mp'), true);
  assert.equal(packRoute('/api/native-t4mp/admin'), false);
  for (const path of ['/api/access/status', '/api/auth/login', '/api/private/balance/2iLL', '/api/progression', '/api/matchmaking', '/web/app.mjs', '/build/../server.mjs', '/api/slice/files/a/../b']) assert.equal(packRoute(path), false, path);
  for (const path of ['/api/slice/files/kino-pak', '/api/customization/files/weapon_1', '/build/mp-viewmodel-motion.bin', '/api/channel-art/kino', '/build/kino-prop-bundles/index.json', '/build/kino-prop-bundles/chest-0.png']) assert.equal(packRoute(path), true, path);
  assert.equal(packRoute('/build/kino-prop-bundles/../access.json'), false);
  assert.equal(localPackMode('multiplayer'), false);
  assert.equal(localPackMode('zombies'), false);
});
test('pack metadata requires complete, unique, bounded assets', () => {
  assert.equal(validatePack(valid()).files.length, 4);
  for (const alter of [p => p.files.pop(), p => p.files.push(p.files[0]), p => p.files[0].path = '../secret', p => p.files[0].bytes = -1, p => p.files[0].type = 'text/html', p => p.files[0].route = '/api/access/status']) {
    const pack = valid(); alter(pack); assert.throws(() => validatePack(pack));
  }
});
test('pack streaming returns exact original byte ranges', async () => {
  const file = new Blob(['abcdef']), metadata = entry('/api/slice/files/kino-pak');
  const whole = packResponse(file, metadata);
  assert.equal(whole.status, 200); assert.equal(await whole.text(), 'abcdef');
  const range = packResponse(file, metadata, 'bytes=2-4');
  assert.equal(range.status, 206); assert.equal(range.headers.get('Content-Range'), 'bytes 2-4/6');
  assert.equal(await range.text(), 'cde');
  assert.equal(await packResponse(file, metadata, 'bytes=4-').text(), 'ef');
  for (const value of ['bytes=-2', 'bytes=6-7', 'bytes=2-99', 'bytes=4-2', 'bytes=0-1,3-4', 'garbage']) assert.equal(packResponse(file, metadata, value).status, 416);
});
