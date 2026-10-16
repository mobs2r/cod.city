import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createBackpackPreview } from '../runtime/backpack-preview.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const playerRoute = '/api/customization/files/player-c_usa_cia_mp_body_standard', textureRoute = '/api/customization/files/player-atlas', camoRoute = '/api/customization/files/camo-gold';
function fixture({ corrupt = false, brokenMotion = false } = {}) {
  const image = Buffer.from('image'), model = Buffer.from('{}');
  const source = { schema: 1, players: [{ id: 'c_usa_cia_mp_body_standard', name: 'CIA', route: playerRoute, sha256: hash(model), textures: [{ route: textureRoute, sha256: hash(image) }] }], weapons: [], finishes: [{ id: 'camo_gold', available: true, route: camoRoute, sha256: hash(image) }], images: [{ id: 'gold', kind: 'camo', name: 'Gold', route: camoRoute, sha256: hash(image) }] };
  const catalog = Buffer.from(JSON.stringify(source)), entries = new Map();
  function add(route, path, body, type) { entries.set(path, body); return { route, path, bytes: body.length, type }; }
  const pack = { schema: 1, files: [add('/api/customization/catalog', 'data/' + 'a'.repeat(24) + '.json', catalog, 'application/json'), add(playerRoute, 'data/' + 'b'.repeat(24) + '.json', model, 'application/json'), add(textureRoute, 'data/' + 'c'.repeat(24) + '.png', image, 'image/png'), add(camoRoute, 'data/' + 'd'.repeat(24) + '.png', image, 'image/png'), add('/api/slice/files/common-mp-pak', 'data/' + 'e'.repeat(24) + '.bin', Buffer.from('private game pack'), 'application/octet-stream')] };
  if (brokenMotion) pack.files.push(add('/build/mp-player-motion.json', 'data/' + 'f'.repeat(24) + '.json', Buffer.from('{broken'), 'application/json'));
  let reads = 0;
  const service = createBackpackPreview({ gateway: { configured: true, release: 'test', url: path => 'https://fixture.b-cdn.net/' + path + '?token=server-secret' }, fetchImpl: async url => {
    reads++; const path = new URL(url).pathname.slice(1); return new Response(path === 'cod-city-pack.json' ? JSON.stringify(pack) : corrupt && path.endsWith('.png') ? 'wrong' : entries.get(path));
  } });
  return { service, reads: () => reads };
}
test('Bunny preview feed exports artwork and three-dimensional models, never full packs or credentials', async () => {
  const { service, reads } = fixture(), catalog = await service.catalog();
  assert.equal(catalog.players.length, 1); assert.equal(catalog.finishes.length, 1);
  assert.ok(!JSON.stringify(catalog).includes('server-secret')); assert.ok(!JSON.stringify(catalog).includes('common-mp-pak'));
  assert.equal((await service.file(textureRoute)).body.toString(), 'image'); const count = reads();
  await service.file(textureRoute); assert.equal(reads(), count);
  await assert.rejects(service.file('/api/slice/files/common-mp-pak'), /Unknown preview asset/);
  await assert.rejects(service.file('https://evil.example/private'), /Unknown preview asset/);
});
test('preview asset hashes fail closed', async () => { await assert.rejects(fixture({ corrupt: true }).service.file(textureRoute), /verification failed/); });
test('optional idle animation failures do not suppress models and camo artwork', async () => { assert.equal((await fixture({ brokenMotion: true }).service.catalog()).players.length, 1); });
test('3D loadout uses actual player meshes and preview routes without changing playable-pack access', async () => {
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(server, /status\.assetDeliveryPermission !== 'established'/);
  assert.match(server, /retailRoute\(requestUrl\.pathname\) && !retailAllowed/);
  const viewer = await readFile(new URL('../web/backpack-preview.mjs', import.meta.url), 'utf8');
  assert.match(viewer, /mountPlayerPreview\(/); assert.match(viewer, /api\/backpack-preview\/file/);
  assert.match(viewer, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(viewer, /localStorage|sessionStorage|BUNNY_TOKEN|postMessage/);
});
