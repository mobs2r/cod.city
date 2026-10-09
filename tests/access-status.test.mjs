import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessStatus, createIllicitStatusLoader, ILLICIT_API_ORIGIN } from '../runtime/access-status.mjs';
import { trustedIllicitSignIn } from '../web/illicit-access.mjs';

test('cloud account status never fabricates legacy rights or provider verification', () => {
  const status = accessStatus();
  assert.equal(status.accountVerified, false); assert.equal(status.automaticHostedAssets, false);
  assert.equal(status.assetDeliveryPermission, 'not-established');
  assert.equal(status.providers.steam.configured, false); assert.equal(status.providers.xbox.configured, false);
  status.accountVerified = true;
  assert.equal(accessStatus().accountVerified, false, 'client mutations cannot establish server entitlement');
  assert.doesNotMatch(JSON.stringify(accessStatus()), /token|apiKey|secret|steamId|xuid|password/);
});

test('Illicit public configuration enables identity handoff only, sanitizes URLs and caches without credentials', async () => {
  let calls = 0, time = 0;
  const load = createIllicitStatusLoader({ now: () => time, fetchImpl: async (url, options) => {
    calls++; assert.equal(url, ILLICIT_API_ORIGIN + '/api/auth/config'); assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, undefined); assert.equal(options.headers.Authorization, undefined);
    return { ok: true, json: async () => ({ providers: { steam: { enabled: true, callbackUrl: 'https://evil.test/', secret: 'do-not-export' }, xbox: { enabled: false } } }) };
  } });
  const [a, b] = await Promise.all([load(), load()]); assert.equal(calls, 1);
  assert.equal(a.providers.steam.signInAvailable, true); assert.equal(a.providers.xbox.signInUrl, null);
  assert.equal(trustedIllicitSignIn(a, 'steam'), ILLICIT_API_ORIGIN + '/auth/steam');
  assert.equal(a.accountVerified, false); assert.equal(a.automaticHostedAssets, false); assert.equal(a.providers.steam.configured, false);
  assert.doesNotMatch(JSON.stringify(a), /evil|do-not-export|secret/);
  a.providers.steam.signInUrl = 'javascript:alert(1)'; assert.equal(trustedIllicitSignIn(a, 'steam'), null);
  assert.equal(trustedIllicitSignIn(b, 'unknown'), null); assert.equal((await load()).providers.steam.signInAvailable, true);
  time = 60001; await load(); assert.equal(calls, 2);
});

test('failed or malformed Illicit configuration never enables sign-in or content', async () => {
  for (const fetchImpl of [async () => { throw new Error('Offline'); }, async () => ({ ok: false }), async () => ({ ok: true, json: async () => ({}) })]) {
    const state = await createIllicitStatusLoader({ fetchImpl })();
    assert.equal(state.identity.status, 'unavailable'); assert.equal(trustedIllicitSignIn(state, 'steam'), null);
    assert.equal(state.accountVerified, false); assert.equal(state.automaticHostedAssets, false);
  }
});
