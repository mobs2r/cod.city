import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { MP_SPEC } from '../tools/build-mp-database.mjs';

// The multiplayer session fetches every executable, zone and stream by the
// route recorded in build/native-mp-status.json. A real server must serve each
// one to the loopback developer with the exact verified bytes (so a rebuild,
// rename or missing route fails here, not as a 404 in the browser), and refuse
// every one to a non-loopback host.
const root = new URL('../', import.meta.url);
const sha = b => createHash('sha256').update(b).digest('hex');

test('every multiplayer manifest route is served with its verified bytes, loopback only', async context => {
  let status; try { status = JSON.parse(await readFile(new URL('build/native-mp-status.json', root), 'utf8')); } catch { return context.skip('build/native-mp-status.json is not present.'); }
  // The build writes <id>-subset.mjs/.wasm into MP_SPEC.output; the manifest routes must name those files.
  assert.equal(MP_SPEC.output, 'database-mp-subset-wasm');
  for (const [kind, file] of [['module', 'database-mp-subset.mjs'], ['wasm', 'database-mp-subset.wasm']]) {
    assert.equal(status.executable[kind].route, `/api/slice/files/database-mp-subset-${kind}`);
    const bytes = await readFile(new URL(`.runtime/${MP_SPEC.output}/${file}`, root)).catch(() => null);
    if (!bytes) return context.skip('The multiplayer subset is not built in this checkout.');
    assert.equal(sha(bytes), status.executable[kind].sha256, `${file} differs from the verified manifest; run node tools/verify-native-mp.mjs`);
  }
  const child = spawn(process.execPath, ['server.mjs', '--port', '0'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PORT: '' } });
  context.after(() => child.kill());
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out.')), 10000);
    let out = ''; child.stdout.on('data', b => { out += b; const m = out.match(/http:\/\/127\.0\.0\.1:\d+/); if (m) { clearTimeout(timer); resolve(m[0]); } });
    child.on('exit', code => { clearTimeout(timer); reject(new Error('Server stopped ' + code)); });
  });
  const target = new URL(origin);
  const get = (path, headers = {}) => new Promise((resolve, reject) => request({ host: target.hostname, port: target.port, path, headers: { Host: target.host, ...headers } }, r => { const chunks = []; r.on('data', c => chunks.push(c)); r.on('end', () => resolve({ status: r.statusCode, body: Buffer.concat(chunks) })); }).on('error', reject).end());
  const whole = [...Object.values(status.executable), ...Object.values(status.movement)];
  for (const record of Object.values(status.maps)) if (record.zones) whole.push(...record.zones);
  const seen = new Set();
  for (const e of whole) {
    if (seen.has(e.route)) continue; seen.add(e.route);
    const r = await get(e.route);
    assert.equal(r.status, 200, e.route); assert.equal(r.body.length, e.bytes, e.route); assert.equal(sha(r.body), e.sha256, e.route);
    assert.equal((await get(e.route, { Host: 'cod.example' })).status, 403, `${e.route} must be refused to non-loopback hosts`);
  }
  // One verified stream range per map (.pak routes honour Range).
  for (const record of Object.values(status.maps)) {
    const s = record.world?.streams?.[0]; if (!s) continue;
    const r = await get(s.route, { Range: `bytes=${s.offset}-${s.offset + s.size - 1}` });
    assert.equal(r.status, 206, s.route); assert.equal(sha(r.body), s.sha256, s.route);
  }
  assert.equal((await get('/api/native-mp')).status, 200); assert.equal((await get('/api/native-mp', { Host: 'cod.example' })).status, 403);
});
