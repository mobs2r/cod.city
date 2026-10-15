import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeXboxLicenses, applyXboxLicenses } from '../runtime/license-status.mjs';
import { createOmertaIntegration } from '../runtime/omerta-integration.mjs';
import { accessStatus } from '../runtime/access-status.mjs';
import { hasGameAccess, REQUIRED_TITLES } from '../web/access-policy.mjs';
const now = 1800000000000, linkId = '123e4567-e89b-42d3-a456-426614174000';
const account = { verified: true, linkId }, secret = 'this-is-a-private-integration-secret';
const valid = () => ({ schema: 1, configured: true, provider: 'xbox', status: 'checked', checkedAt: now, expiresAt: now + 120000,
  titles: Object.fromEntries(REQUIRED_TITLES.map(t => [t, { provider: 'xbox', status: 'verified', expiresAt: now + 120000 }])) });
const base = () => ({ ...accessStatus(), accountVerified: true, identity: { status: 'verified', sessionShared: true } });

test('exact authenticated per-title grants open the existing gate; identity alone and subscription badges do not', () => {
  assert.equal(hasGameAccess(applyXboxLicenses(base(), account, valid(), now), now), true);
  for (const value of [{ ultimate: true }, { schema: 1, provider: 'xbox', status: 'checked', configured: true },
    { ...valid(), expiresAt: now }, { ...valid(), checkedAt: now - 120001 }]) {
    assert.equal(hasGameAccess(applyXboxLicenses(base(), account, value, now), now), false);
  }
  const partial = valid(); delete partial.titles.cod3;
  assert.equal(hasGameAccess(applyXboxLicenses(base(), account, partial, now), now), false);
  assert.equal(hasGameAccess(applyXboxLicenses(accessStatus(), { verified: false }, valid(), now), now), false);
  const result = applyXboxLicenses(base(), account, valid(), now);
  assert.equal(result.assetDeliveryPermission, 'not-established'); assert.equal(result.automaticHostedAssets, false);
});

test('sanitizer preserves safe re-normalization, rejects stale claims, and strips credentials and unknown titles', () => {
  const raw = { ...valid(), token: 'private', accountId: 'hidden' }; raw.titles.halo = { status: 'verified' };
  const clean = normalizeXboxLicenses(raw, now);
  assert.deepEqual(normalizeXboxLicenses(clean, now), clean);
  assert.doesNotMatch(JSON.stringify(clean), /private|hidden|halo|token|accountId/);
  clean.titles.cod3.expiresAt = now + 999999;
  assert.notEqual(normalizeXboxLicenses(clean, now).titles.cod3.status, 'verified');
});

test('bridge requires a signed account and keeps entitlement requests and consent URLs on the trusted origin', async () => {
  const calls = [];
  const api = createOmertaIntegration({ origin: 'https://api.test', apiKey: secret, now: () => now,
    fetchImpl: async (url, options) => { calls.push({ url, options }); return { ok: true, status: 200, json: async () =>
      url.endsWith('/connect') ? { url: 'https://api.test/auth/codcity/xbox-licenses?ticket=' + 'a'.repeat(43) } : valid() }; } });
  await assert.rejects(api.licenses({ linkId }), { statusCode: 401 });
  assert.equal((await api.licenses(account)).status, 'checked');
  await api.licenses(account,{includeCatalog:true});
  assert.match(calls.at(-1).url,/\?catalog=1$/);
  assert.match((await api.connectXboxLicenses(account)).url, /^https:\/\/api.test\/auth\/codcity\/xbox-licenses/);
  assert.equal(calls[0].options.headers['X-CodCity-Key'], secret);
  for (const url of ['https://evil.test/auth/codcity/xbox-licenses?ticket=' + 'a'.repeat(43),
    'https://api.test/auth/codcity/xbox-licenses?ticket=' + 'a'.repeat(43) + '&returnTo=https://evil.test']) {
    const bad = createOmertaIntegration({ origin: 'https://api.test', apiKey: secret, fetchImpl: async () => ({ ok: true, json: async () => ({ url }) }) });
    await assert.rejects(bad.connectXboxLicenses(account), { statusCode: 502 });
  }
});

test('catalog carries every bounded SKU without treating unknown visibility or DLC as a base-game grant',()=>{
  const raw=valid();raw.titles.cod3={provider:'xbox',status:'unconfirmed',expiresAt:0};
  raw.catalog={generatedAt:new Date(now).toISOString(),markets:['US','CA'],complete:true,visibilityConfirmed:true,entries:[
    {productId:'9DLC00000000',name:'<b>DLC</b>',kind:'Durable',platforms:['XboxOne'],status:'verified',privateToken:'secret',skus:[
      {skuId:'0001',status:'verified',expiresAt:now+120000},{skuId:'0002',status:'unconfirmed',expiresAt:0}]},
    {productId:'bad',name:'invalid',kind:'Game',skus:[]} ]};
  const result=normalizeXboxLicenses(raw,now);
  assert.equal(result.titles.cod3.status,'unconfirmed');assert.equal(result.catalog.entries.length,1);
  assert.equal(result.catalog.entries[0].skus.length,2);assert.equal(result.catalog.visibilityConfirmed,false);
  assert.equal(result.catalog.complete,false);assert.doesNotMatch(JSON.stringify(result),/secret|privateToken|<b>/);
  assert.equal(hasGameAccess(applyXboxLicenses(base(),account,raw,now),now),false);
  assert.equal(applyXboxLicenses(base(),account,raw,now).licenses.xbox.catalog,undefined);
  assert.deepEqual(normalizeXboxLicenses(result,now),result);
});
