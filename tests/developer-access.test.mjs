import test from 'node:test';
import assert from 'node:assert/strict';
import { accessStatus } from '../runtime/access-status.mjs';
import { applyDeveloperAccess, normalizeDeveloperAccess } from '../runtime/developer-access.mjs';
import { hasDeveloperAccess, hasGameAccess } from '../web/access-policy.mjs';
import { createOmertaIntegration } from '../runtime/omerta-integration.mjs';
import { normalizeCustomization, mergeLockerCustomization } from '../web/customization.mjs';
import { spectrumHue, CAPE_COLORS } from '../web/loadout-cape.mjs';
const now = 1000000, grant = { schema: 1, enabled: true, scope: 'codcity-developer', allItems: true, expiresAt: now + 60000 };
const account = { verified: true, linkId: '123e4567-e89b-42d3-a456-426614174000', name: 'mobs2r' };
const base = () => ({ ...accessStatus(), accountVerified: true, identity: { sessionShared: true } });
test('server developer access opens all game modes without forging provider licenses', () => {
  const status = applyDeveloperAccess(base(), account, grant, now);
  assert.equal(hasDeveloperAccess(status, now), true); assert.equal(hasGameAccess(status, now), true);
  assert.equal(status.access.status, 'developer'); assert.deepEqual(status.access.titles, {});
  assert.equal(status.providers.xbox.configured, false); assert.equal(status.automaticHostedAssets, false);
  assert.equal(hasGameAccess(status, grant.expiresAt), false);
});
test('unverified, malformed, stale and wrong-scope claims fail closed', () => {
  for (const bad of [null, { ...grant, schema: 2 }, { ...grant, expiresAt: now }, { ...grant, expiresAt: now + 120001 }, { ...grant, enabled: 'true' }, { ...grant, scope: 'admin' }]) {
    assert.equal(normalizeDeveloperAccess(bad, now).enabled, false);
    assert.equal(hasGameAccess(applyDeveloperAccess(base(), account, bad, now), now), false);
  }
  assert.equal(hasGameAccess(applyDeveloperAccess(base(), { name: 'mobs2r' }, grant, now), now), false);
  assert.equal(hasGameAccess(applyDeveloperAccess(accessStatus(), account, grant, now), now), false);
});
test('integration checks active linked account through server-only key, not display name', async () => {
  let calls = 0;
  const api = createOmertaIntegration({ origin: 'https://api.test', apiKey: 'test-only-developer-access-key', now: () => now,
    fetchImpl: async (url, options) => { calls++; assert.equal(url, `https://api.test/api/integrations/codcity/developer/${account.linkId}`);
      assert.equal(options.headers['X-CodCity-Key'], 'test-only-developer-access-key'); return { ok: true, json: async () => grant }; } });
  assert.equal((await api.developerAccess({ name: 'mobs2r' })).enabled, false); assert.equal(calls, 0);
  assert.equal((await api.developerAccess(account)).enabled, true); assert.equal(calls, 1);
});
test('rainbow cape survives customization sync and shifts smoothly without flashing', () => {
  assert.equal(CAPE_COLORS['developer-spectrum'], '#ffffff');
  assert.equal(mergeLockerCustomization({}, { cape: { style: 'developer-spectrum', emblem: true } }).cape.style, 'developer-spectrum');
  assert.equal(normalizeCustomization().cape.style, 'none');
  assert.notEqual(spectrumHue(.5, 0), spectrumHue(.5, 4));
  assert.equal(spectrumHue(.5, 0), spectrumHue(.5, 18));
});
