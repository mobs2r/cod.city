import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { jcsCanonicalize } from '../runtime/providers/jcs.mjs';
import { createLicenseProviders } from '../runtime/providers/index.mjs';
import { createPastPortProvider, pastPortBaseUrl, pastPortSubject } from '../runtime/providers/pastport.mjs';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const jwk = publicKey.export({ format: 'jwk' });
const VERIFY_KEYS = JSON.stringify({ keys: [{ kid: 'past-1', kty: 'OKP', crv: 'Ed25519', x: jwk.x }] });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const NOW = Date.parse('2026-10-18T12:00:00.000Z');
const CLIENT = '11111111-1111-4111-8111-111111111111';
const ILLICIT = '22222222-2222-4222-8222-222222222222';
const TITLE_IDS = ['RCDE52', 'RJAE52', 'RVYE52', 'SC7E52', 'SM8E52'];

function licenses(licensed, expiresAt) {
  return Object.fromEntries(TITLE_IDS.map(id => [id, { licensed, revision: 3, expires_at: licensed ? expiresAt : null }]));
}

function payload({ nonce, issuedAt = new Date(NOW).toISOString(), illicitId = ILLICIT, rows }) {
  return {
    kid: 'past-1', client_id: CLIENT, subject: null, illicit_id: illicitId,
    licenses: rows, issued_at: issuedAt, nonce,
  };
}

function signatureFor(body) {
  return sign(null, jcsCanonicalize(body), privateKey).toString('base64url');
}

function responseFor(body, { signature = signatureFor(body), kid = 'past-1', status = 200 } = {}) {
  const raw = JSON.stringify(body);
  return {
    status, ok: status === 200, redirected: false,
    headers: { get: name => ({ 'x-pastport-response-key-id': kid, 'x-pastport-response-signature': signature }[String(name).toLowerCase()] || '') },
    text: async () => raw,
  };
}

function provider(fetchImpl, now = () => NOW) {
  return createPastPortProvider({
    enabled: true, baseUrl: 'https://pastport.example', keyId: 'cod-1', privateKey: pem,
    verifyKeys: VERIFY_KEYS, fetchImpl, now, log: { error() {}, warn() {} },
  });
}

test('JCS sorts keys and a good PastPort signature grants the five titles', async () => {
  assert.equal(jcsCanonicalize({ b: 1, a: { d: true, c: null } }).toString('utf8'), '{"a":{"c":null,"d":true},"b":1}');
  assert.deepEqual(pastPortSubject({ steamId: '76561198000000000', discs: [{ fingerprint: 'abc' }] }), null);
  const nonces = [];
  const fetchImpl = async (url, options) => {
    const nonce = options.headers['X-PastPort-Nonce'];
    nonces.push(nonce);
    assert.equal(options.method, 'GET');
    assert.equal(String(url), `https://pastport.example/v1/licenses?illicit_id=${ILLICIT}`);
    const body = payload({ nonce, rows: licenses(true, new Date(NOW + 600_000).toISOString()) });
    return responseFor(body);
  };
  const result = await provider(fetchImpl).verify({ illicitId: ILLICIT, discs: ['ignore-me'] });
  assert.equal(result.licensed, true);
  assert.equal(result.titles.length, 5);
  assert.equal(nonces.length, 1);
  assert.ok(nonces[0]);
});

test('a bad signature, an unknown kid, a nonce mismatch, and a stale issued_at are unavailable', async () => {
  const cases = [
    { name: 'bad signature', mutate: body => responseFor(body, { signature: `${signatureFor(body)}x` }) },
    { name: 'unknown kid', mutate: body => responseFor(body, { kid: 'other' }) },
    { name: 'nonce mismatch', mutate: body => responseFor({ ...body, nonce: 'not-the-request' }) },
    { name: 'stale issued_at', mutate: body => responseFor({ ...body, issued_at: new Date(NOW - 120_000).toISOString() }) },
  ];
  for (const item of cases) {
    const fetchImpl = async (_url, options) => item.mutate(payload({
      nonce: options.headers['X-PastPort-Nonce'],
      rows: licenses(true, new Date(NOW + 600_000).toISOString()),
    }));
    const result = await provider(fetchImpl).verify({ illicitId: ILLICIT });
    assert.equal(result.licensed, false, item.name);
    assert.equal(result.status, 'unavailable', item.name);
  }
});

test('an unsigned 503 holds a still-valid cache and drops it at the cache expiry', async () => {
  let mode = 'ok';
  let clock = NOW;
  const fetchImpl = async (_url, options) => {
    if (mode === 'down') return { status: 503, ok: false, redirected: false, headers: { get: () => '' }, text: async () => '{"error":"service_unavailable"}' };
    return responseFor(payload({
      nonce: options.headers['X-PastPort-Nonce'],
      rows: licenses(true, new Date(NOW + 600_000).toISOString()),
    }));
  };
  const disc = provider(fetchImpl, () => clock);
  assert.equal((await disc.verify({ illicitId: ILLICIT })).licensed, true);
  mode = 'down';
  const held = await disc.verify({ illicitId: ILLICIT });
  assert.equal(held.licensed, true);
  assert.equal(held.cached, true);
  clock = NOW + 61_000;
  const dropped = await disc.verify({ illicitId: ILLICIT });
  assert.equal(dropped.licensed, false);
  assert.equal(dropped.status, 'unavailable');
});

test('an invalid or unset PastPort URL does not crash and stays not-licensed', async () => {
  const quiet = { error() {}, warn() {} };
  assert.equal(pastPortBaseUrl('http://pastport.example').ok, false);
  assert.equal(pastPortBaseUrl('https://user:pass@pastport.example').ok, false);
  assert.equal(pastPortBaseUrl('').ok, false);
  const http = createLicenseProviders({ CODCITY_PROVIDER_PASTPORT: '1', CODCITY_PASTPORT_URL: 'http://pastport.example', CODCITY_PASTPORT_KEY_ID: 'k', CODCITY_PASTPORT_KEY: pem, CODCITY_PASTPORT_VERIFY_KEYS: VERIFY_KEYS }, { log: quiet });
  assert.equal(http.pastport.enabled, false);
  assert.equal((await http.pastport.verify({ illicitId: ILLICIT })).status, 'not-licensed');
  const unset = createLicenseProviders({ CODCITY_PROVIDER_PASTPORT: '1' }, { log: quiet, fetchImpl: async () => { throw Error('called'); } });
  assert.equal((await unset.pastport.verify({ illicitId: ILLICIT })).status, 'not-licensed');
});
