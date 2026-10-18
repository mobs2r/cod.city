import test from 'node:test';
import assert from 'node:assert/strict';
import { verifySteamOpenId } from '../runtime/admin/session.mjs';

const STEAM = '76561198000000000';
const RETURN = 'https://city.example/api/auth/steam/return';
const NOW = 1_700_000_000_000;
const NONCE_AT = '2023-11-14T22:13:20Z';

function params(extra = {}) {
  const values = {
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.op_endpoint': 'https://steamcommunity.com/openid/login',
    'openid.claimed_id': `https://steamcommunity.com/openid/id/${STEAM}`,
    'openid.identity': `https://steamcommunity.com/openid/id/${STEAM}`,
    'openid.return_to': RETURN,
    'openid.response_nonce': `${NONCE_AT}nonce-1`,
    'openid.assoc_handle': 'assoc',
    'openid.signed': 'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    'openid.sig': 'sig',
    ...extra,
  };
  return new URLSearchParams(values);
}

function fetchOk() {
  return async () => ({ ok: true, text: async () => 'is_valid:true\n' });
}

test('Steam OpenID requires the claimed id, endpoint, signed fields, return, and a fresh nonce', async () => {
  const cache = new Map();
  const ok = await verifySteamOpenId(params(), { fetchImpl: fetchOk(), returnTo: RETURN, nonceCache: cache, now: () => NOW });
  assert.equal(ok.steamId, STEAM);
  assert.equal(await verifySteamOpenId(params(), { fetchImpl: fetchOk(), returnTo: RETURN, nonceCache: cache, now: () => NOW }), null);
  assert.equal(await verifySteamOpenId(params({ 'openid.response_nonce': '2023-11-14T22:00:00Zold' }), { fetchImpl: fetchOk(), returnTo: RETURN, nonceCache: new Map(), now: () => NOW }), null);
  assert.equal(await verifySteamOpenId(params({ 'openid.claimed_id': 'https://steamcommunity.com/openid/id/123', 'openid.identity': 'https://steamcommunity.com/openid/id/123' }), { fetchImpl: fetchOk(), returnTo: RETURN, nonceCache: new Map(), now: () => NOW }), null);
  assert.equal(await verifySteamOpenId(params({ 'openid.op_endpoint': 'https://evil.example/login' }), { fetchImpl: fetchOk(), returnTo: RETURN, nonceCache: new Map(), now: () => NOW }), null);
  assert.equal(await verifySteamOpenId(params({ 'openid.signed': 'claimed_id,identity,return_to,response_nonce,assoc_handle' }), { fetchImpl: fetchOk(), returnTo: RETURN, nonceCache: new Map(), now: () => NOW }), null);
  assert.equal(await verifySteamOpenId(params({ 'openid.return_to': 'https://evil.example/api/auth/steam/return' }), { fetchImpl: fetchOk(), returnTo: RETURN, nonceCache: new Map(), now: () => NOW }), null);
  let called = false;
  assert.equal(await verifySteamOpenId(params({ 'openid.response_nonce': `${NONCE_AT}nonce-2` }), { fetchImpl: async () => { called = true; return { ok: true, text: async () => 'is_valid:false\n' }; }, returnTo: RETURN, nonceCache: new Map(), now: () => NOW }), null);
  assert.equal(called, true);
});
