import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { request } from 'node:http';

test('local native Kino API serves verified inputs, exact PAK ranges and rejects arbitrary runtime/archive paths', async context => {
  let manifest;
  try { manifest = JSON.parse(await readFile(new URL('../build/native-database-status.json', import.meta.url), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return context.skip('Build the local native Kino database first.'); throw error; }
  const child = spawn(process.execPath, ['server.mjs', '--port', '0'], { cwd: new URL('../', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  context.after(() => child.kill());
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Local test server startup timed out.')), 10000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Local test server stopped: ${code}`)); });
    let output = '';
    child.stdout.on('data', bytes => {
      output += bytes.toString(); const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
  });
  const account = await fetch(origin + '/api/access/status');
  assert.equal(account.status, 200);
  const accountStatus = await account.json();
  assert.equal(accountStatus.accountVerified, false);
  assert.equal(accountStatus.automaticHostedAssets, false);
  // A loopback-bound local server reports the dev channel unlock; it is never
  // an entitlement and the /api/launch checks below must still deny with 403.
  assert.deepEqual(accountStatus.localDevelopment, { unlocked: true, scope: 'loopback-dev-channels', entitlement: false, accountId: '2iLL' });
  // fetch() replaces a custom Host header, so send raw requests for rebinding cases.
  const raw = headers => new Promise((resolve, reject) => {
    const target = new URL(origin + '/api/access/status');
    request({ host: target.hostname, port: target.port, path: target.pathname, headers }, response => {
      let body = ''; response.on('data', chunk => { body += chunk; }); response.on('end', () => resolve(JSON.parse(body)));
    }).on('error', reject).end();
  });
  assert.equal((await raw({ Host: 'evil.example' })).localDevelopment.unlocked, false);
  assert.equal((await raw({ Host: new URL(origin).host, Origin: 'http://evil.example' })).localDevelopment.unlocked, false);
  assert.equal((await raw({ Host: new URL(origin).host })).localDevelopment.unlocked, true);
  assert.equal((await fetch(origin + '/api/access/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountVerified: true }) })).status, 405);
  assert.equal((await (await fetch(origin + '/api/access/status')).json()).accountVerified, false);
  for (const mode of ['multiplayer', 'zombies', 'survival', 'coop']) {
    const result = await fetch(origin + '/api/launch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode, accountVerified: true, access: { status: 'verified' } }) });
    assert.equal(result.status, 403); assert.match((await result.json()).error, /entitlements/);
  }
  const art = await (await fetch(origin + '/api/channel-art')).json();
  assert.equal(art.gameplayReady, false);
  for (const id of art.available) {
    const image = await fetch(origin + '/api/channel-art/' + id);
    assert.equal(image.status, 200); assert.equal(image.headers.get('Content-Type'), 'image/png');
  }
  assert.equal((await fetch(origin + '/api/channel-art/not-a-file')).status, 404);
  assert.equal((await fetch(origin + '/api/channel-art/kino', { method: 'POST' })).status, 405);
  const response = await fetch(origin + '/api/native-kino');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), manifest);
  const present = async relative => {
    try { await readFile(new URL(relative, import.meta.url)); return true; }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  };
  const nativeReady = await present('../.runtime/host/SC7E52/DATA/sys/fst.bin')
    && await present('../.runtime/database-subset-wasm/database-subset.wasm')
    && await present('../.runtime/database-subset-wasm/database-subset.mjs');
  if (nativeReady) {
    for (const id of ['fst', 'module', 'wasm']) {
      const entry = manifest.executable[id], result = await fetch(origin + entry.route), bytes = new Uint8Array(await result.arrayBuffer());
      assert.equal(result.status, 200); assert.equal(bytes.length, entry.bytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
    }
    const stream = manifest.m1911.stream, end = stream.offset + stream.size - 1;
    const ranged = await fetch(origin + stream.route, { headers: { Range: `bytes=${stream.offset}-${end}` } });
    assert.equal(ranged.status, 206);
    assert.ok(ranged.headers.get('Content-Range').startsWith(`bytes ${stream.offset}-${end}/`));
    assert.equal(createHash('sha256').update(new Uint8Array(await ranged.arrayBuffer())).digest('hex'), stream.sha256);
  }
  for (const path of ['/.runtime/host/SC7E52/DATA/sys/main.dol', '/Call%20of%20Duty%20-%20Black%20Ops%20(USA)%20(Update).zip', '/web/%ZZ', '/tools/probe-native-zone.mjs']) assert.equal((await fetch(origin + path)).status, 403);
  assert.equal((await fetch(origin + '/api/slice/files/not-allowed')).status, 404);
  assert.equal((await fetch(origin + '/web/runtime/native-kino-worker.mjs')).status, 200);
});
