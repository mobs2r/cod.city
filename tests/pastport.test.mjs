import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { jcsCanonicalize } from '../runtime/providers/jcs.mjs';
import { createLicenseProviders } from '../runtime/providers/index.mjs';
import { createPastPortProvider, ed25519VerifyStrict, pastPortBaseUrl, pastPortRequestSha256, pastPortSubject, verifyLicenseResponse, parsePastPortVerifyKeys } from '../runtime/providers/pastport.mjs';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const jwk = publicKey.export({ format: 'jwk' });
const NOT_AFTER = '2027-01-01T00:00:00.000Z';
const VERIFY_KEYS = JSON.stringify({ 'past-1': { key: jwk.x, not_after: NOT_AFTER } });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const NOW = Date.parse('2026-10-18T12:00:00.000Z');
const CLIENT = '11111111-1111-4111-8111-111111111111';
const ILLICIT = '22222222-2222-4222-8222-222222222222';
const TITLE_IDS = ['RCDE52', 'RJAE52', 'RVYE52', 'SC7E52', 'SM8E52'];
const DOMAIN = Buffer.from('pastport/license-response/v1\0', 'utf8');

function titles(licensed, expiresAt, { drop } = {}) {
  return Object.fromEntries(TITLE_IDS.filter(id => id !== drop).map(id => [id, {
    licensed, revision: 3, expires_at: licensed ? expiresAt : null, license_ref: `ref-${id}`,
  }]));
}

function payload({ nonce, path, issuedAt = new Date(NOW).toISOString(), illicitId = ILLICIT, rows, reqSha256 }) {
  return {
    kid: 'past-1', client_id: CLIENT, subject: null, illicit_id: illicitId,
    titles: rows, issued_at: issuedAt, nonce,
    req_sha256: reqSha256 || pastPortRequestSha256({ method: 'GET', path, body: '' }),
  };
}

function signatureFor(body) {
  return sign(null, Buffer.concat([DOMAIN, jcsCanonicalize(body)]), privateKey).toString('base64url');
}

function envelope(body, { signature = signatureFor(body), kid = body.kid } = {}) {
  return { payload: body, sig: signature, kid };
}

function responseFor(body, { status = 200 } = {}) {
  const raw = JSON.stringify(envelope(body));
  return { status, ok: status === 200, redirected: false, headers: { get: () => '' }, text: async () => raw };
}

function provider(fetchImpl, now = () => NOW, random) {
  return createPastPortProvider({
    enabled: true, baseUrl: 'https://pastport.example', keyId: 'cod-1', privateKey: pem,
    verifyKeys: VERIFY_KEYS, fetchImpl, now, random, log: { error() {}, warn() {} },
  });
}

function pathFor() {
  return `/v1/licenses?illicit_id=${encodeURIComponent(ILLICIT)}`;
}

test('JCS sorts keys and a good PastPort signature grants the five titles', async () => {
  assert.equal(jcsCanonicalize({ b: 1, a: { d: true, c: null } }).toString('utf8'), '{"a":{"c":null,"d":true},"b":1}');
  assert.deepEqual(pastPortSubject({ steamId: '76561198000000000', discs: [{ fingerprint: 'abc' }] }), null);
  const nonces = [];
  const fetchImpl = async (url, options) => {
    const nonce = options.headers['X-PastPort-Nonce'];
    nonces.push(nonce);
    assert.equal(Buffer.from(nonce, 'base64url').length, 16);
    assert.equal(options.method, 'GET');
    assert.equal(String(url), `https://pastport.example${pathFor()}`);
    const body = payload({ nonce, path: pathFor(), rows: titles(true, new Date(NOW + 600_000).toISOString()) });
    return responseFor(body);
  };
  const result = await provider(fetchImpl).verify({ illicitId: ILLICIT, discs: ['ignore-me'] });
  assert.equal(result.licensed, true);
  assert.equal(result.titles.length, 5);
  assert.equal(nonces.length, 1);
});

test('bad signature, unknown kid, expired not_after, nonce, req_sha256, and stale issued_at are unavailable', async () => {
  const keys = parsePastPortVerifyKeys(VERIFY_KEYS);
  const path = pathFor();
  const nonce = 'a'.repeat(22);
  const good = payload({ nonce, path, rows: titles(true, new Date(NOW + 600_000).toISOString()) });
  const base = { keys, nonce, query: { illicitId: ILLICIT }, now: NOW, reqSha256: good.req_sha256, seen: new Set() };
  const badSig = Buffer.from(signatureFor(good), 'base64url');
  badSig[63] ^= 0x01;
  const cases = [
    ['bad signature', { ...envelope(good), sig: badSig.toString('base64url') }, 'signature'],
    ['unknown kid', { ...envelope(good), kid: 'other', payload: { ...good, kid: 'other' } }, 'unknown-kid'],
    ['expired not_after', envelope(good), 'not-after'],
    ['nonce mismatch', envelope({ ...good, nonce: 'b'.repeat(22) }), 'nonce'],
    ['req_sha256 mismatch', envelope({ ...good, req_sha256: 'ab'.repeat(32) }), 'req_sha256'],
    ['stale issued_at', envelope({ ...good, issued_at: new Date(NOW - 120_000).toISOString() }), 'issued_at'],
  ];
  for (const [name, data, reason] of cases) {
    const now = name === 'expired not_after' ? Date.parse(NOT_AFTER) : NOW;
    const checked = verifyLicenseResponse({ ...base, data, now, seen: new Set() });
    assert.equal(checked.ok, false, name);
    assert.equal(checked.reason, reason, name);
  }
  const scalar = Buffer.from(signatureFor(good), 'base64url');
  const lifted = Buffer.from(scalar);
  let carry = 0;
  const order = Buffer.from('edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010', 'hex');
  for (let index = 0; index < 32; index += 1) {
    const sum = lifted[32 + index] + order[index] + carry;
    lifted[32 + index] = sum & 0xff;
    carry = sum >> 8;
  }
  const pinned = keys.get('past-1');
  assert.equal(ed25519VerifyStrict(pinned.key, Buffer.concat([DOMAIN, jcsCanonicalize(good)]), lifted, pinned.raw), false);
});

test('a replayed nonce is rejected and a missing title is not licensed', async () => {
  const path = pathFor();
  const fixed = Buffer.alloc(16, 7);
  let mode = 'bad';
  const fetchImpl = async (_url, options) => {
    const nonce = options.headers['X-PastPort-Nonce'];
    const body = payload({ nonce, path, rows: titles(true, new Date(NOW + 600_000).toISOString()) });
    if (mode === 'bad') {
      const broken = Buffer.from(signatureFor(body), 'base64url');
      broken[0] ^= 0xff;
      return { status: 200, ok: true, redirected: false, text: async () => JSON.stringify({ payload: body, sig: broken.toString('base64url'), kid: 'past-1' }) };
    }
    return responseFor(body);
  };
  const disc = provider(fetchImpl, () => NOW, () => fixed);
  const first = await disc.verify({ illicitId: ILLICIT });
  assert.equal(first.status, 'unavailable');
  mode = 'good';
  const replay = await disc.verify({ illicitId: ILLICIT });
  assert.equal(replay.status, 'unavailable');
  assert.equal(replay.reason, 'replay');
  assert.equal(replay.licensed, false);

  const nonce = 'c'.repeat(22);
  const rows = titles(true, new Date(NOW + 600_000).toISOString(), { drop: 'SM8E52' });
  const body = payload({ nonce, path, rows });
  const checked = verifyLicenseResponse({
    data: envelope(body), keys: parsePastPortVerifyKeys(VERIFY_KEYS), nonce,
    query: { illicitId: ILLICIT }, now: NOW, reqSha256: body.req_sha256,
  });
  assert.equal(checked.ok, true);
  const fetchImplMissing = async (_url, options) => responseFor(payload({
    nonce: options.headers['X-PastPort-Nonce'], path, rows,
  }));
  const missing = await provider(fetchImplMissing).verify({ illicitId: ILLICIT });
  assert.equal(missing.licensed, false);
  assert.equal(missing.status, 'not-licensed');
  assert.equal(missing.titles.some(title => title.id === 'mw3'), false);
});

test('an unsigned 503 holds the cache through the grace window and fails closed after it', async () => {
  let mode = 'ok';
  let clock = NOW;
  const expiresAt = new Date(NOW + 120_000).toISOString();
  const fetchImpl = async (_url, options) => {
    if (mode === 'down') return { status: 503, ok: false, redirected: false, headers: { get: () => '' }, text: async () => '{"error":"service_unavailable"}' };
    return responseFor(payload({
      nonce: options.headers['X-PastPort-Nonce'], path: pathFor(), rows: titles(true, expiresAt),
    }));
  };
  const disc = provider(fetchImpl, () => clock);
  assert.equal((await disc.verify({ illicitId: ILLICIT })).licensed, true);
  mode = 'down';
  clock = NOW + 90_000;
  const held = await disc.verify({ illicitId: ILLICIT });
  assert.equal(held.licensed, true);
  assert.equal(held.cached, true);
  clock = NOW + 120_000 + 10 * 60_000 + 1000;
  const dropped = await disc.verify({ illicitId: ILLICIT });
  assert.equal(dropped.licensed, false);
  assert.equal(dropped.status, 'unavailable');
  assert.notEqual(dropped.cached, true);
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
  assert.equal(createHash('sha256').update(`GET\n/v1/licenses\n`).digest('hex'), pastPortRequestSha256({ path: '/v1/licenses' }));
});
