import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { canonicalString } from '../runtime/providers/ed25519-request.mjs';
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
const WEBHOOK_SECRET = 'webhook-secret-at-least-24';
const WEBHOOK_PATH = '/api/pastport/webhook';

function ref(id) {
  return createHash('sha256').update(String(id)).digest('hex');
}

function titles(licensed, expiresAt, { drop, extra } = {}) {
  const ids = TITLE_IDS.filter(id => id !== drop);
  if (extra) ids.push(extra);
  return Object.fromEntries(ids.map(id => [id, {
    licensed,
    revision: licensed ? 3 : 0,
    expires_at: licensed ? expiresAt : null,
    license_ref: licensed ? ref(id) : null,
  }]));
}

function payload({ nonce, path = '/v1/licenses', query, timestamp = '1', keyId = 'cod-1', issuedAt = new Date(NOW).toISOString(), illicitId = ILLICIT, subject = null, rows, reqSha256, clientId = CLIENT }) {
  const search = query ?? (illicitId ? `illicit_id=${encodeURIComponent(illicitId)}` : `subject=${encodeURIComponent(subject)}`);
  return {
    kid: 'past-1', client_id: clientId, subject: illicitId ? null : subject, illicit_id: illicitId,
    licenses: rows, issued_at: issuedAt, nonce,
    req_sha256: reqSha256 || pastPortRequestSha256({ method: 'GET', path: String(path).split('?')[0], query: search, timestamp, nonce, body: '', keyId }),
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

function bodyFrom(options, path, rows, extra = {}) {
  const timestamp = options.headers['X-PastPort-Timestamp'];
  return payload({
    nonce: options.headers['X-PastPort-Nonce'],
    timestamp,
    keyId: options.headers['X-PastPort-Key-Id'],
    path,
    rows,
    issuedAt: new Date(Number(timestamp) * 1000).toISOString(),
    ...extra,
  });
}

function provider(fetchImpl, now = () => NOW, random, extra = {}) {
  return createPastPortProvider({
    enabled: true, baseUrl: 'https://pastport.example', keyId: 'cod-1', privateKey: pem,
    verifyKeys: VERIFY_KEYS, clientId: CLIENT, webhookSecrets: { 'cod-1': WEBHOOK_SECRET },
    fetchImpl, now, random, log: { error() {}, warn() {} }, ...extra,
  });
}

function pathFor() {
  return `/v1/licenses?illicit_id=${encodeURIComponent(ILLICIT)}`;
}

function check(data, extra = {}) {
  const nonce = data?.payload?.nonce || 'a'.repeat(22);
  return verifyLicenseResponse({
    data, keys: parsePastPortVerifyKeys(VERIFY_KEYS), nonce, query: { illicitId: ILLICIT },
    now: NOW, reqSha256: data?.payload?.req_sha256, https: true, clientId: CLIENT, ...extra,
  });
}

function webhookRequest({ type = 'license.revoked', eventId = 'evt-1', nonce = 'n'.repeat(22), timestamp = Math.floor(NOW / 1000), keyId = 'cod-1', secret = WEBHOOK_SECRET, illicitId = ILLICIT, path = WEBHOOK_PATH } = {}) {
  const body = { event_id: eventId, type, game_id: 'SC7E52', illicit_id: illicitId, license_ref: ref('SC7E52'), revision: 8, occurred_at: new Date(NOW).toISOString() };
  const raw = JSON.stringify(body);
  const hash = createHash('sha256').update(raw).digest('hex');
  const line = ['pastport-webhook-v1', 'POST', path, String(timestamp), nonce, eventId, keyId, hash].join('\n');
  const signature = createHmac('sha256', secret).update(line).digest('hex');
  return {
    raw,
    headers: {
      'x-pastport-key-id': keyId,
      'x-pastport-timestamp': String(timestamp),
      'x-pastport-nonce': nonce,
      'x-pastport-event-id': eventId,
      'x-pastport-signature': signature,
    },
  };
}

test('JCS sorts keys, leaves U+2028 raw, and rejects lone surrogates and unsafe numbers', () => {
  assert.equal(jcsCanonicalize({ b: 1, a: { d: true, c: null } }).toString('utf8'), '{"a":{"c":null,"d":true},"b":1}');
  assert.equal(jcsCanonicalize('\u2028\u2029').toString('utf8'), '"\u2028\u2029"');
  assert.equal(jcsCanonicalize(Number.MAX_SAFE_INTEGER).toString('utf8'), String(Number.MAX_SAFE_INTEGER));
  assert.throws(() => jcsCanonicalize('\ud800'), /lone surrogate/);
  assert.throws(() => jcsCanonicalize('\udc00'), /lone surrogate/);
  assert.throws(() => jcsCanonicalize(1.5), /safe integer/);
  assert.throws(() => jcsCanonicalize(Number.MAX_SAFE_INTEGER + 1), /safe integer/);
  assert.deepEqual(pastPortSubject({ steamId: '76561198000000000', discs: [{ fingerprint: 'abc' }] }), null);
});

test('a good PastPort signature grants the five titles', async () => {
  const nonces = [];
  const fetchImpl = async (url, options) => {
    const nonce = options.headers['X-PastPort-Nonce'];
    nonces.push(nonce);
    assert.equal(Buffer.from(nonce, 'base64url').length, 16);
    assert.equal(options.method, 'GET');
    assert.equal(String(url), `https://pastport.example${pathFor()}`);
    return responseFor(bodyFrom(options, pathFor(), titles(true, new Date(NOW + 600_000).toISOString())));
  };
  const result = await provider(fetchImpl).verify({ illicitId: ILLICIT, discs: ['ignore-me'] });
  assert.equal(result.licensed, true);
  assert.equal(result.titles.length, 5);
  assert.equal(nonces.length, 1);
});

test('bad signature, unknown kid, expired not_after, nonce, req_sha256, client, and stale issued_at are unavailable', () => {
  const path = pathFor();
  const nonce = 'a'.repeat(22);
  const good = payload({ nonce, path, rows: titles(true, new Date(NOW + 600_000).toISOString()) });
  const badSig = Buffer.from(signatureFor(good), 'base64url');
  badSig[63] ^= 0x01;
  const cases = [
    ['bad signature', { ...envelope(good), sig: badSig.toString('base64url') }, 'signature'],
    ['unknown kid', { ...envelope(good), kid: 'other', payload: { ...good, kid: 'other' } }, 'unknown-kid'],
    ['kid mismatch', { ...envelope(good), payload: { ...good, kid: 'other' } }, 'kid'],
    ['expired not_after', envelope(good), 'not-after'],
    ['nonce mismatch', envelope({ ...good, nonce: 'b'.repeat(22) }), 'nonce'],
    ['req_sha256 mismatch', envelope({ ...good, req_sha256: 'ab'.repeat(32) }), 'req_sha256'],
    ['stale issued_at', envelope({ ...good, issued_at: new Date(NOW - 120_000).toISOString() }), 'issued_at'],
    ['wrong client_id', envelope({ ...good, client_id: '00000000-0000-4000-8000-000000000000' }), 'client_id'],
  ];
  for (const [name, data, reason] of cases) {
    const now = name === 'expired not_after' ? Date.parse(NOT_AFTER) : NOW;
    const checked = verifyLicenseResponse({
      data, keys: parsePastPortVerifyKeys(VERIFY_KEYS), nonce, query: { illicitId: ILLICIT },
      now, reqSha256: good.req_sha256, https: true, clientId: CLIENT,
    });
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
  const pinned = parsePastPortVerifyKeys(VERIFY_KEYS).get('past-1');
  assert.equal(ed25519VerifyStrict(pinned.key, Buffer.concat([DOMAIN, jcsCanonicalize(good)]), lifted, pinned.raw), false);
});

test('req_sha256 is the hex sha256 of the 7-line canonical string', () => {
  const nonce = 'c'.repeat(22);
  const query = `illicit_id=${encodeURIComponent(ILLICIT)}`;
  const line = canonicalString({ method: 'GET', path: '/v1/licenses', query, timestamp: '1700000000', nonce, body: '', keyId: 'cod-1' });
  assert.equal(line.split('\n').length, 7);
  const digest = createHash('sha256').update(line).digest('hex');
  assert.equal(pastPortRequestSha256({ method: 'GET', path: '/v1/licenses', query, timestamp: '1700000000', nonce, body: '', keyId: 'cod-1' }), digest);
  assert.notEqual(digest, createHash('sha256').update('GET\n/v1/licenses\n').digest('hex'));
});

test('a missing title, an extra title, a raw claim id, and a null license on a grant are unavailable', async () => {
  const path = pathFor();
  const nonce = 'c'.repeat(22);
  const expiresAt = new Date(NOW + 600_000).toISOString();
  const missing = payload({ nonce, path, rows: titles(true, expiresAt, { drop: 'SM8E52' }) });
  const extra = payload({ nonce, path, rows: titles(true, expiresAt, { extra: 'ZZZZ01' }) });
  const rawClaim = payload({ nonce, path, rows: titles(true, expiresAt) });
  rawClaim.licenses.SM8E52 = { ...rawClaim.licenses.SM8E52, license_ref: '123e4567-e89b-42d3-a456-426614174000' };
  const nullRef = payload({ nonce, path, rows: titles(true, expiresAt) });
  nullRef.licenses.SM8E52 = { ...nullRef.licenses.SM8E52, license_ref: null };
  for (const body of [missing, extra, rawClaim, nullRef]) {
    const checked = check(envelope(body), { nonce });
    assert.equal(checked.ok, false);
    assert.equal(checked.reason, 'payload');
  }
  const falseRow = payload({ nonce, path, rows: titles(false, null) });
  assert.equal(check(envelope(falseRow), { nonce }).ok, true);
  let calls = 0;
  const fetchImpl = async (_url, options) => {
    calls += 1;
    return responseFor(bodyFrom(options, path, titles(true, expiresAt, { drop: 'SM8E52' })));
  };
  const result = await provider(fetchImpl).verify({ illicitId: ILLICIT });
  assert.equal(calls, 1);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.licensed, false);
});

test('a replayed nonce is rejected and a revoked row replaces a cached grant', async () => {
  const path = pathFor();
  const fixed = Buffer.alloc(16, 7);
  let mode = 'bad';
  const fetchImpl = async (_url, options) => {
    const rows = titles(mode !== 'revoked', new Date(NOW + 3_600_000).toISOString());
    const body = bodyFrom(options, path, rows);
    if (mode === 'bad') {
      const broken = Buffer.from(signatureFor(body), 'base64url');
      broken[0] ^= 0xff;
      return { status: 200, ok: true, redirected: false, text: async () => JSON.stringify({ payload: body, sig: broken.toString('base64url'), kid: 'past-1' }) };
    }
    return responseFor(body);
  };
  let clock = NOW;
  const disc = provider(fetchImpl, () => clock, () => fixed);
  const first = await disc.verify({ illicitId: ILLICIT });
  assert.equal(first.status, 'unavailable');
  mode = 'good';
  const replay = await disc.verify({ illicitId: ILLICIT });
  assert.equal(replay.status, 'unavailable');
  assert.equal(replay.reason, 'replay');
  assert.equal(replay.licensed, false);

  let calls = 0;
  const live = async (_url, options) => {
    calls += 1;
    const licensed = mode !== 'revoked';
    return responseFor(bodyFrom(options, path, titles(licensed, new Date(NOW + 3_600_000).toISOString())));
  };
  mode = 'good';
  clock = NOW;
  const grant = provider(live, () => clock);
  assert.equal((await grant.verify({ illicitId: ILLICIT })).licensed, true);
  assert.equal(calls, 1);
  clock = NOW + 61_000;
  mode = 'revoked';
  const revoked = await grant.verify({ illicitId: ILLICIT });
  assert.equal(calls, 2);
  assert.equal(revoked.licensed, false);
  assert.equal(revoked.status, 'not-licensed');
  const cached = await grant.verify({ illicitId: ILLICIT });
  assert.equal(calls, 2);
  assert.equal(cached.status, 'not-licensed');
  assert.equal(cached.cached, true);
});

test('the outage hold ends at 15 minutes or expires_at, whichever comes first', async () => {
  let mode = 'ok';
  let clock = NOW;
  const soon = new Date(NOW + 120_000).toISOString();
  const fetchImpl = async (_url, options) => {
    if (mode === 'down') return { status: 503, ok: false, redirected: false, headers: { get: () => '' }, text: async () => '{"error":"service_unavailable"}' };
    return responseFor(bodyFrom(options, pathFor(), titles(true, soon)));
  };
  const disc = provider(fetchImpl, () => clock);
  assert.equal((await disc.verify({ illicitId: ILLICIT })).licensed, true);
  mode = 'down';
  clock = NOW + 90_000;
  const held = await disc.verify({ illicitId: ILLICIT });
  assert.equal(held.licensed, true);
  assert.equal(held.cached, true);
  clock = NOW + 120_000;
  const expired = await disc.verify({ illicitId: ILLICIT });
  assert.equal(expired.status, 'unavailable');
  assert.equal(expired.licensed, false);
  assert.notEqual(expired.cached, true);

  mode = 'ok';
  clock = NOW;
  const later = new Date(NOW + 2 * 60 * 60_000).toISOString();
  const longFetch = async (_url, options) => {
    if (mode === 'down') return { status: 503, ok: false, redirected: false, text: async () => '' };
    return responseFor(bodyFrom(options, pathFor(), titles(true, later)));
  };
  const heldLong = provider(longFetch, () => clock);
  assert.equal((await heldLong.verify({ illicitId: ILLICIT })).licensed, true);
  mode = 'down';
  clock = NOW + 14 * 60_000;
  assert.equal((await heldLong.verify({ illicitId: ILLICIT })).licensed, true);
  clock = NOW + 15 * 60_000;
  const dropped = await heldLong.verify({ illicitId: ILLICIT });
  assert.equal(dropped.status, 'unavailable');
  assert.notEqual(dropped.cached, true);
});

test('a pass-6 webhook clears the cache and does not grant', async () => {
  let calls = 0;
  let mode = 'grant';
  let clock = NOW;
  const fetchImpl = async (_url, options) => {
    calls += 1;
    const issuedAt = mode === 'stale' ? new Date(NOW).toISOString() : new Date(clock).toISOString();
    return responseFor(bodyFrom(options, pathFor(), titles(true, new Date(NOW + 3_600_000).toISOString()), { issuedAt }));
  };
  const disc = provider(fetchImpl, () => clock);
  assert.equal((await disc.verify({ illicitId: ILLICIT })).licensed, true);
  const note = webhookRequest({ timestamp: Math.floor(clock / 1000) });
  const cleared = disc.webhook(note.headers, note.raw);
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.type, 'license.revoked');
  assert.equal(cleared.body.ok, true);
  const again = await disc.verify({ illicitId: ILLICIT });
  assert.equal(calls, 2);
  assert.equal(again.licensed, true);
  const duplicate = disc.webhook(note.headers, note.raw);
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.duplicate, true);

  clock = NOW + 30_000;
  const late = webhookRequest({ eventId: 'evt-2', nonce: 'm'.repeat(22), timestamp: Math.floor(clock / 1000) });
  assert.equal(disc.webhook(late.headers, late.raw).status, 200);
  mode = 'stale';
  const stale = await disc.verify({ illicitId: ILLICIT });
  assert.equal(stale.licensed, true);
  assert.notEqual(stale.cached, true);
  const refetched = await disc.verify({ illicitId: ILLICIT });
  assert.equal(calls, 4);
  assert.notEqual(refetched.cached, true);

  const old = webhookRequest({ eventId: 'evt-3', nonce: 'p'.repeat(22), timestamp: Math.floor(NOW / 1000) - 121 });
  assert.equal(disc.webhook(old.headers, old.raw).status, 401);
  const unknown = webhookRequest({ eventId: 'evt-4', nonce: 'q'.repeat(22), keyId: 'other', timestamp: Math.floor(clock / 1000) });
  assert.equal(disc.webhook(unknown.headers, unknown.raw).status, 401);
});

test('small-order and non-canonical verify keys are dropped at load', () => {
  const small = Buffer.from('0100000000000000000000000000000000000000000000000000000000000000', 'hex');
  const nonCanonical = Buffer.from(`ed${'ff'.repeat(30)}7f`, 'hex');
  const parsed = parsePastPortVerifyKeys(JSON.stringify({
    'past-1': { key: jwk.x, not_after: NOT_AFTER },
    small: { key: small.toString('base64url'), not_after: NOT_AFTER },
    high: { key: nonCanonical.toString('base64url'), not_after: NOT_AFTER },
  }));
  assert.equal(parsed.has('past-1'), true);
  assert.equal(parsed.has('small'), false);
  assert.equal(parsed.has('high'), false);
});

test('an invalid or unset PastPort URL does not crash and stays not-licensed', async () => {
  const quiet = { error() {}, warn() {} };
  assert.equal(pastPortBaseUrl('http://pastport.example').ok, false);
  assert.equal(pastPortBaseUrl('https://user:pass@pastport.example').ok, false);
  assert.equal(pastPortBaseUrl('').ok, false);
  const http = createLicenseProviders({
    CODCITY_PROVIDER_PASTPORT: '1', CODCITY_PASTPORT_URL: 'http://pastport.example', CODCITY_PASTPORT_KEY_ID: 'k',
    CODCITY_PASTPORT_KEY: pem, CODCITY_PASTPORT_VERIFY_KEYS: VERIFY_KEYS, CODCITY_PASTPORT_CLIENT_ID: CLIENT,
  }, { log: quiet });
  assert.equal(http.pastport.enabled, false);
  assert.equal((await http.pastport.verify({ illicitId: ILLICIT })).status, 'not-licensed');
  const unset = createLicenseProviders({ CODCITY_PROVIDER_PASTPORT: '1' }, { log: quiet, fetchImpl: async () => { throw Error('called'); } });
  assert.equal((await unset.pastport.verify({ illicitId: ILLICIT })).status, 'not-licensed');
  const noClient = createLicenseProviders({
    CODCITY_PROVIDER_PASTPORT: '1', CODCITY_PASTPORT_URL: 'https://pastport.example', CODCITY_PASTPORT_KEY_ID: 'cod-1',
    CODCITY_PASTPORT_KEY: pem, CODCITY_PASTPORT_VERIFY_KEYS: VERIFY_KEYS,
  }, { log: quiet, fetchImpl: async () => { throw Error('called'); } });
  assert.equal(noClient.pastport.enabled, false);
  assert.equal((await noClient.pastport.verify({ illicitId: ILLICIT })).status, 'not-licensed');
});
