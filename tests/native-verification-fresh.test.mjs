import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

// Verification records must match what is on disk. A stale record means the
// browser rejects the native session ("source verification failed"), so the
// suite names the files that drifted and the command that fixes it.
const root = new URL('../', import.meta.url);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const ROUTE_FILES = {
  'database-subset-module': '.runtime/database-subset-wasm/database-subset.mjs', 'database-subset-wasm': '.runtime/database-subset-wasm/database-subset.wasm',
  'movement-subset-module': '.runtime/movement-subset-wasm/movement-subset.mjs', 'movement-subset-wasm': '.runtime/movement-subset-wasm/movement-subset.wasm',
  'database-mp-subset-module': '.runtime/database-mp-subset-wasm/database-mp-subset.mjs', 'database-mp-subset-wasm': '.runtime/database-mp-subset-wasm/database-mp-subset.wasm',
};
async function drift(entries) {
  const out = [];
  for (const [file, expected] of entries) { const bytes = await readFile(new URL(file, root)).catch(() => null); if (!bytes || sha(bytes) !== expected) out.push(file); }
  return out;
}
async function status(path, context) {
  try { return JSON.parse(await readFile(new URL(path, root), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') { context.skip(`${path} is not present in this checkout.`); return null; } throw e; }
}

test('the Kino native record matches its sources and served subsets', async context => {
  const s = await status('build/native-database-status.json', context); if (!s) return;
  const served = [s.executable?.module, s.executable?.wasm, s.movement?.module, s.movement?.wasm].filter(Boolean).map(e => [ROUTE_FILES[e.id], e.sha256]);
  try { await readFile(new URL(served[0][0], root)); } catch { return context.skip('Native subsets are not built in this checkout.'); }
  assert.deepEqual(await drift([...s.sources.map(e => [e.file, e.sha256]), ...served]), [], 'Stale: run node tools/verify-native-database.mjs');
});

test('the World at War (T4) native record matches its sources', async context => {
  const s = await status('build/native-t4-status.json', context); if (!s) return;
  assert.deepEqual(await drift(Object.entries(s.sources)), [], 'Stale: run node tools/verify-native-t4.mjs');
});

test('the multiplayer native record matches its sources and served subset', async context => {
  const s = await status('build/native-mp-status.json', context); if (!s) return;
  const served = [s.executable?.module, s.executable?.wasm].filter(Boolean).map(e => [ROUTE_FILES[e.id], e.sha256]);
  assert.deepEqual(await drift([...Object.entries(s.sources), ...served]), [], 'Stale: run node tools/verify-native-mp.mjs');
});
