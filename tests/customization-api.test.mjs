import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

test('local customization API serves original armory assets and progression fails closed', async context => {
  let localCatalog;
  try { localCatalog = JSON.parse(await readFile(new URL('../.runtime/customization/catalog.json', import.meta.url), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return context.skip('Build the local customization bundle first.'); throw error; }
  const child = spawn(process.execPath, ['server.mjs', '--port', '0'], { cwd: new URL('../', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  context.after(() => child.kill());
  const origin = await new Promise((resolve, reject) => {
    let output = '', errors = '';
    const timer = setTimeout(() => reject(Error('Customization test server startup timed out.')), 10000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); reject(Error(`Customization test server stopped ${code}: ${errors.slice(-500)}`)); });
    child.stderr.on('data', bytes => { errors += bytes.toString(); });
    child.stdout.on('data', bytes => {
      output += bytes.toString();
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
  });

  const forged = new URLSearchParams({ account_id: 'forged-player', verified: 'true', matches: '99999', kills: '99999', bestZombieRound: '999', level: '999', xp: '999999', coinBalance: '999999' });
  const statusResponse = await fetch(`${origin}/api/progression/status?${forged}`);
  assert.equal(statusResponse.status, 200);
  const status = await statusResponse.json();
  assert.equal(status.previewUnlocked, true);
  assert.equal(status.verified, false);
  assert.equal(status.accountId, null);
  assert.equal(status.progress, null);
  assert.equal(status.coinBalance, null);
  assert.equal((await fetch(origin + '/api/progression/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ verified: true, account_id: 'forged-player', matches: 99999, coinBalance: 999999 }) })).status, 405);
  assert.deepEqual(await (await fetch(origin + '/api/progression/status')).json(), status);

  const catalogResponse = await fetch(origin + '/api/customization/catalog');
  assert.equal(catalogResponse.status, 200);
  const catalog = await catalogResponse.json();
  assert.deepEqual(catalog, localCatalog);
  assert.ok(catalog.weapons.length >= 41);
  assert.ok(catalog.weapons.every(weapon => weapon.bones > 0 && weapon.triangles > 0));
  assert.ok(catalog.weapons.filter(weapon=>weapon.animationReady===true&&weapon.motion).length>=41);

  const files = new Map();
  for (const weapon of catalog.weapons) {
    if (weapon.textureRoute) files.set(weapon.textureRoute, weapon.textureSha256);
    for (const atlas of weapon.textures ?? []) files.set(atlas.route, atlas.sha256);
    for (const binding of weapon.skinBindings ?? []) files.set(binding.maskRoute, binding.maskSha256);
  }
  assert.ok(files.size >= 57, 'Secondary atlases and paint masks must be represented.');
  for (const [route, sha256] of files) {
    const response = await fetch(origin + route), bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('Content-Type'), 'image/png', route);
    assert.deepEqual(bytes.subarray(0, 8), pngSignature, route);
    assert.equal(hash(bytes), sha256, route);
  }

  const sample = catalog.weapons.find(weapon => weapon.id === 'm1911_zm');
  for (const [route, sha256, type] of [[sample.route, sample.sha256, 'application/json'], [sample.motion.route, sample.motion.sha256, 'application/json'], [sample.motion.dataRoute, sample.motion.dataSha256, 'application/octet-stream']]) {
    const response = await fetch(origin + route), bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('Content-Type'), type, route);
    assert.equal(hash(bytes), sha256, route);
    if (type === 'application/json') assert.equal(JSON.parse(bytes).schema, 1);
    else assert.equal(bytes.length, sample.motion.bytes);
  }
  for (const route of ['/api/customization/files/unknown', '/api/customization/files/%2e%2e%2fmain.dol', '/api/customization/files/armory-mask-%2f..%2fcatalog']) assert.equal((await fetch(origin + route)).status, 404, route);
  for (const route of ['/api/customization/catalog', sample.route, sample.motion.route, sample.motion.dataRoute, files.keys().next().value]) assert.equal((await fetch(origin + route, { method: 'POST' })).status, 405, route);
});
