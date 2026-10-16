import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccessRefresher } from '../web/access-refresh.mjs';
test('refresh renews server access, coalesces requests and never runs for guests', async () => {
  let current = null, resolve, count = 0; const applied = [];
  const refresh = createAccessRefresher({ account: () => current, apply: v => applied.push(v), fetchImpl: async (url, options) => {
    count++; assert.equal(url, '/api/access/status'); assert.equal(options.cache, 'no-store');
    return new Promise(r => { resolve = r; });
  } });
  await refresh(); assert.equal(count, 0);
  current = { verified: true, linkId: 'owner' };
  const a = refresh(), b = refresh(); assert.equal(a, b); assert.equal(count, 1);
  resolve({ ok: true, json: async () => ({ schema: 1, developerAccess: { enabled: true } }) });
  await a; assert.equal(applied.length, 1);
  const c = refresh(); current = { verified: true, linkId: 'another' };
  resolve({ ok: true, json: async () => ({ schema: 1, developerAccess: { enabled: true } }) });
  await c; assert.equal(applied.length, 1);
});
test('revocation is applied; network failures and bad payloads never fabricate grants', async () => {
  const applied = []; let response = { ok: true, json: async () => ({ schema: 1, access: { status: 'locked' } }) };
  const refresh = createAccessRefresher({ account: () => ({ verified: true, linkId: 'owner' }), apply: v => applied.push(v), fetchImpl: async () => response });
  await refresh(); assert.equal(applied[0].access.status, 'locked');
  response = { ok: false }; await refresh();
  response = { ok: true, json: async () => ({ schema: 2 }) }; await refresh();
  assert.equal(applied.length, 1);
});
