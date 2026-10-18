import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonicalQuery, canonicalString, parseOperatorPrivateKey, signOperatorRequest } from '../runtime/providers/ed25519-request.mjs';
import { jcsCanonicalize } from '../runtime/providers/jcs.mjs';
import { createLicenseProviders } from '../runtime/providers/index.mjs';
import { createPastPortProvider, ed25519VerifyStrict, pastPortBaseUrl, pastPortCanonical, pastPortRequestSha256, pastPortSubject, parsePastPortVerifyKeys, parsePastPortWebhookSecrets, verifyLicenseResponse, verifyPastPortWebhook } from '../runtime/providers/pastport.mjs';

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
const WEBHOOK_KEY = 'cod-hook';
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
    type: 'pastport.license.v1',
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
    verifyKeys: VERIFY_KEYS, clientId: CLIENT, webhookSecrets: { [WEBHOOK_KEY]: WEBHOOK_SECRET },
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

function webhookRequest({ type = 'license.revoked', eventId = 'evt-1', nonce = 'n'.repeat(22), timestamp = Math.floor(NOW / 1000), keyId = WEBHOOK_KEY, secret = WEBHOOK_SECRET, illicitId = ILLICIT, path = WEBHOOK_PATH } = {}) {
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
    const response = responseFor(bodyFrom(options, pathFor(), titles(true, new Date(NOW + 600_000).toISOString())));
    response.headers = {
      get(name) {
        const key = String(name || '').toLowerCase();
        if (key === 'x-pastport-response-signature') return 'not-the-body-signature';
        if (key === 'x-pastport-response-key-id') return 'wrong-kid';
        return '';
      },
    };
    return response;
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
    ['kid mismatch', { payload: { ...good, kid: 'other' }, sig: signatureFor({ ...good, kid: 'other' }), kid: good.kid }, 'kid'],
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
  const not200 = verifyLicenseResponse({
    data: envelope(good), keys: parsePastPortVerifyKeys(VERIFY_KEYS), nonce, query: { illicitId: ILLICIT },
    now: NOW, reqSha256: good.req_sha256, https: true, clientId: CLIENT, status: 201,
  });
  assert.equal(not200.ok, false);
  assert.equal(not200.reason, 'status');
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
  const revised = titles(false, null);
  revised.RCDE52 = { ...revised.RCDE52, revision: 4 };
  assert.equal(check(envelope(payload({ nonce, path, rows: revised })), { nonce }).reason, 'payload');
  const extraFalse = titles(false, null);
  extraFalse.RCDE52 = { ...extraFalse.RCDE52, status: 'banned', tier: 'gold', cache_seconds: 60 };
  assert.equal(check(envelope(payload({ nonce, path, rows: extraFalse })), { nonce }).ok, true);
  const offsetExpiry = titles(true, expiresAt);
  offsetExpiry.SM8E52 = { ...offsetExpiry.SM8E52, expires_at: '2026-10-18T12:10:00+00:00' };
  assert.equal(check(envelope(payload({ nonce, path, rows: offsetExpiry })), { nonce }).reason, 'payload');
  const offsetIssued = payload({ nonce, path, rows: titles(true, expiresAt), issuedAt: '2026-10-18T12:00:00+00:00' });
  assert.equal(check(envelope(offsetIssued), { nonce }).reason, 'issued_at');
  const looseNotAfter = parsePastPortVerifyKeys(JSON.stringify({
    'past-1': { key: jwk.x, not_after: '2027-01-01T00:00:00+00:00' },
  }));
  assert.equal(looseNotAfter.has('past-1'), false);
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
    const issuedAt = mode === 'old' ? new Date(NOW).toISOString() : undefined;
    return responseFor(bodyFrom(options, path, titles(licensed, new Date(NOW + 3_600_000).toISOString()), issuedAt ? { issuedAt } : {}));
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
  clock = NOW + 61_000 + 61_000;
  mode = 'old';
  const older = await grant.verify({ illicitId: ILLICIT });
  assert.equal(calls, 3);
  assert.equal(older.licensed, false);
  assert.equal(older.status, 'not-licensed');
  assert.equal(older.cached, true);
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
  clock = NOW + 30_000 + 180_000;
  const reused = webhookRequest({ eventId: 'evt-9', nonce: 'm'.repeat(22), timestamp: Math.floor(clock / 1000) });
  assert.equal(disc.webhook(reused.headers, reused.raw).status, 401);
});

test('a console ban revoke only clears the cache and an unban lookup can license again', async () => {
  let mode = 'grant';
  let calls = 0;
  let clock = NOW;
  const fetchImpl = async (_url, options) => {
    calls += 1;
    const rows = mode === 'denied' ? titles(false) : titles(true, new Date(NOW + 3_600_000).toISOString());
    return responseFor(bodyFrom(options, pathFor(), rows, { issuedAt: new Date(clock).toISOString() }));
  };
  const disc = provider(fetchImpl, () => clock);
  assert.equal((await disc.verify({ illicitId: ILLICIT })).licensed, true);
  const revokedNote = webhookRequest({ type: 'license.revoked', timestamp: Math.floor(clock / 1000) });
  const revoked = disc.webhook(revokedNote.headers, revokedNote.raw);
  assert.equal(revoked.status, 200);
  assert.equal(revoked.body.type, 'license.revoked');
  mode = 'denied';
  clock = NOW + 1_000;
  const banned = await disc.verify({ illicitId: ILLICIT });
  assert.equal(banned.licensed, false);
  assert.equal(banned.status, 'not-licensed');
  assert.notEqual(banned.cached, true);
  clock = NOW + 2_000;
  const note = webhookRequest({ type: 'license.verified', eventId: 'evt-unban', nonce: 'u'.repeat(22), timestamp: Math.floor(clock / 1000) });
  const verified = disc.webhook(note.headers, note.raw);
  assert.equal(verified.status, 200);
  assert.equal(verified.body.type, 'license.verified');
  assert.equal(verified.body.licensed, undefined);
  mode = 'grant';
  clock = NOW + 3_000;
  const back = await disc.verify({ illicitId: ILLICIT });
  assert.equal(back.licensed, true);
  assert.notEqual(back.cached, true);
  const held = await disc.verify({ illicitId: ILLICIT });
  assert.equal(held.licensed, true);
  assert.equal(held.cached, true);
  assert.equal(calls, 3);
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
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const quiet = { error() {}, warn() {} };
  try {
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
    const webhookBase = {
      CODCITY_PROVIDER_PASTPORT: '1', CODCITY_PASTPORT_URL: 'https://pastport.example', CODCITY_PASTPORT_KEY_ID: 'cod-1',
      CODCITY_PASTPORT_KEY: pem, CODCITY_PASTPORT_VERIFY_KEYS: VERIFY_KEYS, CODCITY_PASTPORT_CLIENT_ID: CLIENT,
    };
    const clocked = { log: quiet, now: () => NOW, fetchImpl: async () => { throw Error('no'); } };
    const absent = createLicenseProviders({ ...webhookBase, CODCITY_PASTPORT_WEBHOOK_SECRET: WEBHOOK_SECRET }, clocked);
    const asRequest = webhookRequest({ keyId: 'cod-1' });
    assert.equal(absent.pastport.webhook(asRequest.headers, asRequest.raw).status, 503);
    const shared = createLicenseProviders({ ...webhookBase, CODCITY_PASTPORT_WEBHOOK_KEY_ID: 'cod-1', CODCITY_PASTPORT_WEBHOOK_SECRET: WEBHOOK_SECRET }, clocked);
    assert.equal(shared.pastport.webhook(asRequest.headers, asRequest.raw).status, 503);
    const separate = createLicenseProviders({ ...webhookBase, CODCITY_PASTPORT_WEBHOOK_KEY_ID: WEBHOOK_KEY, CODCITY_PASTPORT_WEBHOOK_SECRET: WEBHOOK_SECRET }, clocked);
    const hooked = webhookRequest({ keyId: WEBHOOK_KEY });
    assert.equal(separate.pastport.webhook(hooked.headers, hooked.raw).status, 200);
    const mapped = createLicenseProviders({
      ...webhookBase,
      CODCITY_PASTPORT_WEBHOOK_SECRET: JSON.stringify({ 'cod-1': WEBHOOK_SECRET, [WEBHOOK_KEY]: WEBHOOK_SECRET }),
    }, clocked);
    assert.equal(mapped.pastport.webhook(asRequest.headers, asRequest.raw).status, 401);
    assert.equal(mapped.pastport.webhook(hooked.headers, hooked.raw).status, 200);
    assert.equal(parsePastPortWebhookSecrets('TEST-ONLY-pastport-kref-do-not-use-in-prod', WEBHOOK_KEY).size, 0);
    const noClient = createLicenseProviders({
      CODCITY_PROVIDER_PASTPORT: '1', CODCITY_PASTPORT_URL: 'https://pastport.example', CODCITY_PASTPORT_KEY_ID: 'cod-1',
      CODCITY_PASTPORT_KEY: pem, CODCITY_PASTPORT_VERIFY_KEYS: VERIFY_KEYS,
    }, { log: quiet, fetchImpl: async () => { throw Error('called'); } });
    assert.equal(noClient.pastport.enabled, false);
    assert.equal((await noClient.pastport.verify({ illicitId: ILLICIT })).status, 'not-licensed');
  } finally {
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  }
});

test('unknown top-level and row keys are ignored when the signature covers them', () => {
  const path = pathFor();
  const nonce = 'u'.repeat(22);
  const expiresAt = new Date(NOW + 600_000).toISOString();
  const rows = titles(true, expiresAt);
  rows.SC7E52 = { ...rows.SC7E52, channel: 'wii' };
  const body = { ...payload({ nonce, path, rows }), note: 'ignored' };
  const checked = check(envelope(body), { nonce });
  assert.equal(checked.ok, true);
  assert.equal(checked.payload.note, 'ignored');
  assert.equal(checked.payload.licenses.SC7E52.channel, 'wii');
});

test('the published test kid and public key are refused outside tests', () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const testKid = 'pastport-test-ed25519-2026';
    const testKey = 'PM0kHP_Js2GARLl9A22GFFk9iwF8NA8d7odzOFUXZUs';
    const map = JSON.stringify({
      [testKid]: { key: testKey, not_after: NOT_AFTER },
      alias: { key: testKey, not_after: NOT_AFTER },
      'past-1': { key: jwk.x, not_after: NOT_AFTER },
    });
    const blocked = parsePastPortVerifyKeys(map);
    assert.equal(blocked.has(testKid), false);
    assert.equal(blocked.has('alias'), false);
    assert.equal(blocked.has('past-1'), true);
    assert.equal(parsePastPortVerifyKeys(map, { allowTestKeys: true }).has(testKid), false);
    const operatorRaw = Buffer.from('2e4e83fdb2d88f88c5f03e663c39ea3f9c7536312b62a2b09a95712dccf11a40', 'hex').toString('base64url');
    const operatorMap = JSON.stringify({ 'codcity-test-ed25519-2026': { key: operatorRaw, not_after: NOT_AFTER } });
    assert.equal(parsePastPortVerifyKeys(operatorMap).size, 0);
    assert.equal(parsePastPortVerifyKeys(operatorMap, { allowTestKeys: true }).size, 0);
    const webhookMap = JSON.stringify({ 'codcity-webhook-test-2026': 'TEST-ONLY-pastport-webhook-secret-do-not-use-in-prod', 'cod-1': WEBHOOK_SECRET });
    assert.equal(parsePastPortWebhookSecrets(webhookMap).has('codcity-webhook-test-2026'), false);
    assert.equal(parsePastPortWebhookSecrets(webhookMap).has('cod-1'), true);
    assert.equal(parsePastPortWebhookSecrets(webhookMap, '', { allowTestKeys: true }).has('codcity-webhook-test-2026'), false);
    const quiet = { error() {}, warn() {} };
    const blockedProvider = createPastPortProvider({
      enabled: true, baseUrl: 'https://pastport.example', keyId: 'codcity-test-ed25519-2026',
      privateKey: 'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100',
      verifyKeys: VERIFY_KEYS, clientId: CLIENT, log: quiet,
    });
    assert.equal(blockedProvider.enabled, false);
    process.env.NODE_ENV = 'test';
    assert.equal(parsePastPortVerifyKeys(map).has(testKid), true);
    assert.equal(parsePastPortVerifyKeys(operatorMap).has('codcity-test-ed25519-2026'), true);
    assert.equal(parsePastPortWebhookSecrets(webhookMap).has('codcity-webhook-test-2026'), true);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('published PastPort vectors verify under the test-only key', () => {
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
  publishedVectors();
  } finally {
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  }
});

function publishedVectors() {
  const expectedSha = {
    v1_get_illicit_mixed: 'a6233e66472b1582a3e390a9771aad5b22db3e2cc4c5db2fab0e8b0c42736c45',
    v2_get_subject_all_false: '2a9f175bd44bae332e46217dff57953edc3dbef4703456fb3179d4c83c7c32b2',
    v3_post_check_single: '1cc6bb6916f907b566729cfdcd2d1d1168809d80b42a9579a4336516e6654fa7',
    v4_get_illicit_stale_all_false: 'bba956c78485746031b6dc369a0b3eee48dccb134028af5ee24b6bbf00e06427',
  };
  const file = JSON.parse(readFileSync(new URL('./fixtures/pastport-test-vectors.json', import.meta.url), 'utf8'));
  const keys = parsePastPortVerifyKeys(JSON.stringify({
    [file.test_key.kid]: { key: file.test_key.public_key_base64url, not_after: '2028-01-01T00:00:00Z' },
  }));
  assert.equal(keys.has(file.test_key.kid), true);
  assert.deepEqual(file.vectors.map(vector => vector.label), Object.keys(expectedSha));
  for (const vector of file.vectors) {
    const params = Object.fromEntries(vector.request.query_params);
    const query = canonicalQuery(params);
    const line = canonicalString({
      method: vector.request.method,
      path: vector.request.path,
      query,
      timestamp: String(vector.request.timestamp),
      nonce: vector.request.nonce,
      body: vector.request.body,
      keyId: vector.request.key_id,
    });
    assert.equal(line, vector.request.canonical_request_string, vector.label);
    assert.equal(line.endsWith('\n'), false, vector.label);
    assert.equal(line.split('\n').at(-1), file.test_operator_key.key_id, vector.label);
    assert.equal(Date.parse(vector.payload.issued_at), vector.request.timestamp * 1000, vector.label);
    assert.equal(vector.request.req_sha256, expectedSha[vector.label], vector.label);
    assert.equal(pastPortRequestSha256({
      method: vector.request.method, path: vector.request.path, query, timestamp: String(vector.request.timestamp),
      nonce: vector.request.nonce, body: vector.request.body, keyId: vector.request.key_id,
    }), expectedSha[vector.label], vector.label);
    assert.equal(jcsCanonicalize(vector.payload).toString('hex'), vector.jcs_payload_utf8_hex, vector.label);
    assert.equal(Buffer.concat([DOMAIN, jcsCanonicalize(vector.payload)]).toString('hex'), vector.signed_message_hex, vector.label);
    const illicit = vector.payload.illicit_id;
    const checked = verifyLicenseResponse({
      data: vector.envelope,
      keys,
      nonce: vector.request.nonce,
      query: illicit ? { illicitId: illicit } : { subject: vector.payload.subject },
      now: Date.parse(vector.payload.issued_at),
      reqSha256: vector.request.req_sha256,
      https: true,
      clientId: vector.payload.client_id,
      status: 200,
      kind: vector.payload.type === 'pastport.license_check.v1' ? 'check' : 'licenses',
      titleIds: Object.keys(vector.payload.licenses),
    });
    assert.equal(checked.ok, true, vector.label);
    assert.equal(checked.reason, undefined, vector.label);
  }
  const webhook = file.webhook_vectors[0];
  assert.equal(webhook.label, 'w1_webhook_license_released');
  const hmac = pastPortCanonical({
    method: webhook.method,
    path: webhook.path,
    timestamp: webhook.headers['X-PastPort-Timestamp'],
    nonce: webhook.headers['X-PastPort-Nonce'],
    eventId: webhook.headers['X-PastPort-Event-Id'],
    keyId: webhook.headers['X-PastPort-Key-Id'],
    raw: webhook.body,
  });
  assert.equal(hmac, webhook.hmac_input_string);
  assert.equal(createHmac('sha256', webhook.secret_utf8_TEST_ONLY).update(hmac).digest('hex'), webhook.signature_hex);
  const accepted = verifyPastPortWebhook({
    secrets: new Map([[webhook.headers['X-PastPort-Key-Id'], webhook.secret_utf8_TEST_ONLY]]),
    headers: webhook.headers,
    raw: webhook.body,
    path: webhook.path,
    now: () => Number(webhook.headers['X-PastPort-Timestamp']) * 1000,
  });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.body.type, 'license.released');
  const request = file.request_signature_vectors[0];
  assert.equal(request.label, 'r1_operator_request_signature');
  const requestLine = canonicalString({
    method: request.method,
    path: request.path,
    query: request.url_query,
    timestamp: request.headers['X-PastPort-Timestamp'],
    nonce: request.headers['X-PastPort-Nonce'],
    body: '',
    keyId: request.headers['X-PastPort-Key-Id'],
  });
  assert.equal(requestLine, request.canonical_request_string);
  assert.equal(requestLine.split('\n').at(-1), 'codcity-test-ed25519-2026');
  assert.notEqual(requestLine.split('\n').at(-1), file.test_key.kid);
  assert.equal(request.headers['X-PastPort-Key-Id'], requestLine.split('\n').at(-1));
  const signedBytes = Buffer.from(requestLine);
  assert.equal(createHash('sha256').update(signedBytes).digest('hex'), 'a6233e66472b1582a3e390a9771aad5b22db3e2cc4c5db2fab0e8b0c42736c45');
  const refs = file.license_ref_vectors;
  assert.deepEqual(refs.map(row => row.label), ['l1_license_ref_RJAE52', 'l2_license_ref_SC7E52']);
  const v1 = file.vectors.find(vector => vector.label === 'v1_get_illicit_mixed');
  const v3 = file.vectors.find(vector => vector.label === 'v3_post_check_single');
  assert.equal(v1.payload.licenses.RJAE52.license_ref, refs[0].license_ref);
  assert.equal(v1.payload.licenses.SC7E52.license_ref, refs[1].license_ref);
  assert.equal(v3.payload.licenses.SC7E52.license_ref, refs[1].license_ref);
  assert.equal(JSON.parse(webhook.body).license_ref, refs[1].license_ref);
  assert.equal(webhook.signature_hex.startsWith('b9d020e7'), true);
  for (const row of refs) {
    const input = Buffer.from(row.hmac_input_utf8_hex, 'hex');
    assert.equal(input.length, 73, row.label);
    assert.equal(input[36], 0, row.label);
    assert.equal(input.subarray(0, 36).toString('ascii'), row.client_id, row.label);
    assert.equal(input.subarray(37).toString('ascii'), row.claim_ref_internal_never_on_wire, row.label);
    assert.equal(createHmac('sha256', file.test_k_ref.k_ref_utf8_TEST_ONLY).update(input).digest('hex'), row.license_ref, row.label);
  }
  const signed = signOperatorRequest({
    secret: 'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100',
    method: request.method,
    path: request.path,
    query: request.url_query,
    timestamp: request.headers['X-PastPort-Timestamp'],
    nonce: request.headers['X-PastPort-Nonce'],
    body: '',
    keyId: request.headers['X-PastPort-Key-Id'],
  });
  assert.equal(signed, 'aoN4w2ekGRnn2i7CZiB_Xt5azhhM-kEPMcfEZ8tSQu-VIc3VRX_IT3vB59adBNN6F6A6grcHzOP5-gMAKycIDg');
  assert.equal(signed, request.signature_base64url);
  const operatorRaw = Buffer.from(file.test_operator_key.public_key_raw_hex, 'hex');
  const operatorKey = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), operatorRaw]), format: 'der', type: 'spki' });
  assert.equal(ed25519VerifyStrict(operatorKey, signedBytes, Buffer.from(signed, 'base64url'), operatorRaw), true);
}

async function withTestEnv(run) {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try { return await run(); }
  finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
}

test('a verified v4 stale deny replaces a cached grant with no outage hold', async () => {
  await withTestEnv(async () => {
    const file = JSON.parse(readFileSync(new URL('./fixtures/pastport-test-vectors.json', import.meta.url), 'utf8'));
    const v4 = file.vectors.find(vector => vector.label === 'v4_get_illicit_stale_all_false');
    const illicit = v4.payload.illicit_id;
    const responseKey = parseOperatorPrivateKey(file.test_key.private_key_seed_hex_TEST_ONLY);
    const vectorNonce = Buffer.from(v4.request.nonce, 'base64url');
    let mode = 'grant';
    let clock = v4.request.timestamp * 1000 - 90_000;
    const fetchImpl = async (url, options) => {
      const keyId = options.headers['X-PastPort-Key-Id'];
      assert.equal(keyId, 'codcity-test-ed25519-2026');
      const line = canonicalString({
        method: 'GET',
        path: new URL(url).pathname,
        query: new URL(url).search.slice(1),
        timestamp: options.headers['X-PastPort-Timestamp'],
        nonce: options.headers['X-PastPort-Nonce'],
        body: '',
        keyId,
      });
      assert.equal(line.split('\n').at(-1), keyId);
      assert.notEqual(keyId, file.test_key.kid);
      if (mode === 'down') return { status: 503, ok: false, redirected: false, headers: { get: () => '' }, text: async () => '' };
      if (mode === 'v4') {
        assert.equal(createHash('sha256').update(line).digest('hex'), 'bba956c78485746031b6dc369a0b3eee48dccb134028af5ee24b6bbf00e06427');
        return {
          status: 200, ok: true, redirected: false,
          headers: { get: () => 'not-read' },
          text: async () => JSON.stringify(v4.envelope),
        };
      }
      const rows = titles(true, '2027-06-01T00:00:00Z');
      const body = payload({
        nonce: options.headers['X-PastPort-Nonce'],
        timestamp: options.headers['X-PastPort-Timestamp'],
        keyId,
        path: new URL(url).pathname + new URL(url).search,
        rows,
        issuedAt: new Date(Number(options.headers['X-PastPort-Timestamp']) * 1000).toISOString(),
        illicitId: illicit,
        clientId: v4.payload.client_id,
      });
      body.kid = file.test_key.kid;
      const sig = sign(null, Buffer.concat([DOMAIN, jcsCanonicalize(body)]), responseKey).toString('base64url');
      return { status: 200, ok: true, redirected: false, headers: { get: () => '' }, text: async () => JSON.stringify({ payload: body, sig, kid: body.kid }) };
    };
    const disc = createPastPortProvider({
      enabled: true, baseUrl: 'https://pastport.example', keyId: 'codcity-test-ed25519-2026',
      privateKey: file.test_operator_key.private_key_seed_hex_TEST_ONLY,
      verifyKeys: JSON.stringify({ [file.test_key.kid]: { key: file.test_key.public_key_base64url, not_after: '2028-01-01T00:00:00Z' } }),
      clientId: v4.payload.client_id,
      fetchImpl, now: () => clock, random: () => (mode === 'v4' ? vectorNonce : randomBytes(16)),
      log: { error() {}, warn() {} },
    });
    assert.equal((await disc.verify({ illicitId: illicit })).licensed, true);
    mode = 'v4';
    clock = v4.request.timestamp * 1000;
    const stale = await disc.verify({ illicitId: illicit });
    assert.equal(stale.licensed, false);
    assert.equal(stale.status, 'not-licensed');
    mode = 'down';
    clock += 61_000;
    const held = await disc.verify({ illicitId: illicit });
    assert.equal(held.licensed, false);
    assert.equal(held.cached, true);
    assert.equal(held.titles.some(title => title.status === 'verified'), false);
  });
});

test('w1 clears the cached grant and a one-byte change is rejected', async () => {
  await withTestEnv(async () => {
    const file = JSON.parse(readFileSync(new URL('./fixtures/pastport-test-vectors.json', import.meta.url), 'utf8'));
    const w1 = file.webhook_vectors[0];
    const illicit = JSON.parse(w1.body).illicit_id;
    const ts = Number(w1.headers['X-PastPort-Timestamp']);
    assert.equal(ts, 1792281660);
    const secrets = new Map([[w1.headers['X-PastPort-Key-Id'], w1.secret_utf8_TEST_ONLY]]);
    for (const delta of [0, 120_000, -120_000]) {
      const ok = verifyPastPortWebhook({ secrets, headers: w1.headers, raw: w1.body, path: w1.path, now: () => ts * 1000 + delta });
      assert.equal(ok.ok, true, String(delta));
    }
    for (const delta of [121_000, -121_000]) {
      const late = verifyPastPortWebhook({ secrets, headers: w1.headers, raw: w1.body, path: w1.path, now: () => ts * 1000 + delta });
      assert.equal(late.ok, false, String(delta));
    }
    let mode = 'grant';
    let clock = ts * 1000 - 90_000;
    const responseKey = parseOperatorPrivateKey(file.test_key.private_key_seed_hex_TEST_ONLY);
    const fetchImpl = async (url, options) => {
      if (mode === 'down') return { status: 503, ok: false, redirected: false, headers: { get: () => '' }, text: async () => '' };
      const rows = titles(true, '2027-06-01T00:00:00Z');
      const body = payload({
        nonce: options.headers['X-PastPort-Nonce'],
        timestamp: options.headers['X-PastPort-Timestamp'],
        keyId: options.headers['X-PastPort-Key-Id'],
        path: new URL(url).pathname + new URL(url).search,
        rows,
        issuedAt: new Date(Number(options.headers['X-PastPort-Timestamp']) * 1000).toISOString(),
        illicitId: illicit,
        clientId: 'c0dec0de-0000-4000-8000-00000000c0de',
      });
      body.kid = file.test_key.kid;
      const sig = sign(null, Buffer.concat([DOMAIN, jcsCanonicalize(body)]), responseKey).toString('base64url');
      return { status: 200, ok: true, redirected: false, headers: { get: () => '' }, text: async () => JSON.stringify({ payload: body, sig, kid: body.kid }) };
    };
    const disc = createPastPortProvider({
      enabled: true, baseUrl: 'https://pastport.example', keyId: 'codcity-test-ed25519-2026',
      privateKey: file.test_operator_key.private_key_seed_hex_TEST_ONLY,
      verifyKeys: JSON.stringify({ [file.test_key.kid]: { key: file.test_key.public_key_base64url, not_after: '2028-01-01T00:00:00Z' } }),
      clientId: 'c0dec0de-0000-4000-8000-00000000c0de',
      webhookSecrets: { 'other-kid': WEBHOOK_SECRET, [w1.headers['X-PastPort-Key-Id']]: w1.secret_utf8_TEST_ONLY },
      fetchImpl, now: () => clock, log: { error() {}, warn() {} },
    });
    assert.equal((await disc.verify({ illicitId: illicit })).licensed, true);
    mode = 'down';
    clock = ts * 1000 - 30_000;
    assert.equal((await disc.verify({ illicitId: illicit })).licensed, true);
    const cleared = disc.webhook(w1.headers, w1.body, w1.path);
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.type, 'license.released');
    assert.equal(cleared.body.licensed, undefined);
    const after = await disc.verify({ illicitId: illicit });
    assert.equal(after.licensed, false);
    assert.equal(after.status, 'unavailable');
    const flipped = (value) => `${value.slice(0, -1)}${value.endsWith('a') ? 'b' : 'a'}`;
    const badBody = disc.webhook(w1.headers, flipped(w1.body), w1.path);
    assert.notEqual(badBody.status, 200);
    for (const name of Object.keys(w1.headers)) {
      const headers = { ...w1.headers, [name]: flipped(w1.headers[name]) };
      const changed = disc.webhook(headers, w1.body, w1.path);
      assert.notEqual(changed.status, 200, name);
    }
    assert.notEqual(disc.webhook(w1.headers, w1.body, '/api/pastport/webhook').status, 200);
  });
});
