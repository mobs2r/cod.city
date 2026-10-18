import test from 'node:test';
import assert from 'node:assert/strict';
import { cosmeticId, cosmeticAccess, normalizeVerifiedProgress, DEFAULT_COSMETIC_UNLOCK_POLICY } from '../web/cosmetic-unlocks.mjs';
import { createCosmeticProgressionService, createOmertaCoinReader } from '../runtime/cosmetic-progression.mjs';

const account = { verified: true, account_id: 'player-1' };
const progress = { ...account, matches: 1, kills: 25, bestZombieRound: 10, level: 5 };
const jsonResponse = data => ({ ok: true, status: 200, redirected: false, json: async () => data });

test('merged cosmetic IDs do not contain source disc pools', () => {
  assert.equal(cosmeticId({ id: 'sc7e52-camo_gold_c', source: 'SC7E52', kind: 'camo' }), cosmeticId({ id: 'rjve52-camo_gold_c', source: 'RJVE52', kind: 'camo' }));
  assert.equal(cosmeticId({ name: 'cardicon_skull', kind: 'emblem', source: 'SC7E52' }), cosmeticId({ name: 'cardicon_skull', kind: 'emblem', source: 'SM8E52' }));
});

test('preview is open but release unlocks need trusted gameplay, not XP or coins', () => {
  assert.equal(cosmeticAccess({ id: 'unknown', kind: 'camo' }, { preview: true }).unlocked, true);
  assert.equal(cosmeticAccess('standard').unlocked, true);
  for (const kind of ['solid', 'calling-card', 'pattern', 'pack-a-punch', 'emblem']) {
    const item = { id: kind, unlockKind: kind };
    assert.equal(cosmeticAccess(item, { progress }).unlocked, true);
    assert.equal(cosmeticAccess(item, { progress: { ...progress, verified: false, xp: 999999, coins: 999999 } }).unlocked, false);
  }
  assert.match(DEFAULT_COSMETIC_UNLOCK_POLICY.label, /not retail/);
  assert.equal(cosmeticAccess({ id: 'woodland', kind: 'camo' }, { progress: { ...progress, kills: 24 } }).unlocked, false);
  assert.equal(normalizeVerifiedProgress({ ...progress, account_id: 'other' }, account.account_id), null);
  assert.equal(normalizeVerifiedProgress({ ...progress, matches: -1 }, account.account_id), null);
  assert.equal(normalizeVerifiedProgress({ ...progress, level: NaN }, account.account_id), null);
});

test('default service ignores all request-body ownership, progress and balance claims', async () => {
  const status = await createCosmeticProgressionService().status({ body: { ...progress, coinBalance: 100, account } });
  assert.equal(status.previewUnlocked, true);
  assert.equal(status.verified, false);
  assert.equal(status.progress, null);
  assert.equal(status.coinBalance, null);
});

test('trusted service rejects mismatched counters and preserves unknown balances as null', async () => {
  const service = createCosmeticProgressionService({ authenticateRequest: async () => account, readVerifiedProgress: async () => ({ ...progress, account_id: 'other' }) });
  const status = await service.status({});
  assert.equal(status.verified, true);
  assert.equal(status.progress, null);
  assert.equal(status.coinBalance, null);
  const ready = await createCosmeticProgressionService({ authenticateRequest: async () => account, readVerifiedProgress: async () => progress, readCoinBalance: async () => 0 }).status({});
  assert.deepEqual(ready.progress, progress);
  assert.equal(ready.coinBalance, 0);
  const offline = await createCosmeticProgressionService({ authenticateRequest: () => account, readVerifiedProgress: () => { throw Error('Offline'); }, readCoinBalance: () => { throw Error('Offline'); } }).status({});
  assert.equal(offline.progress, null);
  assert.equal(offline.coinBalance, null);
});

test('coin reader is verified-account only, uses server key, and never follows redirects', async () => {
  let calls = 0;
  const reader = createOmertaCoinReader({ apiKey: 'test-server-key', origin: 'https://illicit.up.railway.app', fetchImpl: async (url, options) => {
    calls++;
    assert.equal(url, 'https://illicit.up.railway.app/api/private/balance/player-1');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers['X-Api-Key'], 'test-server-key');
    return jsonResponse({ success: true, exists: true, account_id: 'player-1', balance: 12.5 });
  } });
  assert.equal(await reader({ ...account, verified: false }), null);
  assert.equal(calls, 0);
  assert.equal(await reader(account), 12.5);
  const badResponses = [
    jsonResponse({ success: true, exists: true, account_id: 'other', balance: 10 }),
    jsonResponse({ success: true, exists: true, account_id: 'player-1', balance: -1 }),
    jsonResponse({ success: true, exists: false, account_id: 'player-1', balance: 0 }),
    { ok: false, status: 302, redirected: false, json: async () => { throw Error('Must not read redirect'); } },
  ];
  for (const response of badResponses) assert.equal(await createOmertaCoinReader({ apiKey: 'test', fetchImpl: async () => response })(account), null);
  assert.equal(await createOmertaCoinReader()(account), null);
});

test('coin timeout returns null even if fetch adapter ignores abort', async () => {
  let signal;
  const reader = createOmertaCoinReader({ apiKey: 'test', timeoutMs: 10, fetchImpl: async (_, options) => { signal = options.signal; return new Promise(() => {}); } });
  assert.equal(await reader(account), null);
  assert.equal(signal.aborted, true);
});
