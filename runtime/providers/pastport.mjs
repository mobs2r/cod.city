import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { REQUIRED_TITLES } from '../../web/access-policy.mjs';
import { canonicalQuery, canonicalString, parseOperatorPrivateKey, signOperatorRequest } from './ed25519-request.mjs';
import { jcsCanonicalize } from './jcs.mjs';

// PastPort is a separate Wii homebrew channel (the name is a pun). Disc access
// comes only from server-to-server license_for_illicit / license_for_subject
// calls. The operator holds the private key. PastPort stores the public key
// under the key id. Client disc fingerprints and disc-build data are ignored.

export const WII_TITLE_IDS = Object.freeze({
  RCDE52: 'cod3',
  RJAE52: 'cod4',
  RVYE52: 'waw',
  SC7E52: 'black-ops',
  SM8E52: 'mw3',
});

const SKEW_MS = 60_000;
const WEBHOOK_SKEW_MS = 120_000;
const RESPONSE_NONCE_MS = 120_000;
// Webhook nonces are remembered at least 4 minutes (Vlad).
const NONCE_MS = 240_000;
const EVENT_MS = 10 * 60_000;
const POSITIVE_MS = 60_000;
const OUTAGE_MS = 15 * 60_000;
const MAX_REVISION = 2 ** 31 - 1;
const WEBHOOK_PATH = '/api/pastport/webhook';
const LICENSE_REF = /^[0-9a-f]{64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const RFC3339_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PASTPORT_SUBJECT = /^pps_[A-Za-z0-9_-]{22,}$/;
const LICENSE_TYPE = 'pastport.license.v1';
const CHECK_TYPE = 'pastport.license_check.v1';
// Published with the contract vectors. Never production keys.
const TEST_VERIFY_KID = 'pastport-test-ed25519-2026';
const TEST_VERIFY_RAW = Buffer.from('3ccd241cffc9b3618044b97d036d8614593d8b017c340f1dee8773385517654b', 'hex');
const TEST_OPERATOR_KID = 'codcity-test-ed25519-2026';
const TEST_OPERATOR_RAW = Buffer.from('2e4e83fdb2d88f88c5f03e663c39ea3f9c7536312b62a2b09a95712dccf11a40', 'hex');
const TEST_OPERATOR_SEED = 'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100';
const TEST_WEBHOOK_KID = 'codcity-webhook-test-2026';
const TEST_WEBHOOK_SECRET = 'TEST-ONLY-pastport-webhook-secret-do-not-use-in-prod';
const TEST_K_REF = 'TEST-ONLY-pastport-kref-do-not-use-in-prod';
const WEBHOOK_TYPES = new Set(['license.released', 'license.revoked', 'license.transferred', 'license.disputed', 'license.verified']);
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const RESPONSE_DOMAIN = Buffer.from('pastport/license-response/v1\0', 'utf8');
// Ed25519 group order L, little-endian. A signature scalar S must be < L.
const ED25519_L = Buffer.from('edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010', 'hex');
// Field prime p = 2^255 - 19, little-endian. The y coordinate is the low 255 bits and must be < p.
const FIELD_P = Buffer.from(`ed${'ff'.repeat(30)}7f`, 'hex');
// The eight points of the ed25519 8-torsion subgroup. Strict RFC 8032 rejects them.
const SMALL_ORDER = new Set([
  '0100000000000000000000000000000000000000000000000000000000000000',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  '0000000000000000000000000000000000000000000000000000000000000080',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
  '0000000000000000000000000000000000000000000000000000000000000000',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
]);

export function pastPortTitleId(value) {
  const text = String(value || '').trim();
  if (WII_TITLE_IDS[text]) return WII_TITLE_IDS[text];
  if (REQUIRED_TITLES.includes(text)) return text;
  return '';
}

// HTTPS only. A set-but-invalid URL disables the provider. It does not throw.
export function pastPortBaseUrl(value) {
  const text = String(value || '').trim();
  if (!text) return { ok: false, url: '', reason: 'unset' };
  let url;
  try { url = new URL(text); } catch { return { ok: false, url: '', reason: 'not an absolute URL' }; }
  if (url.username || url.password) return { ok: false, url: '', reason: 'userinfo is not allowed' };
  if (url.protocol !== 'https:') return { ok: false, url: '', reason: 'https is required' };
  return { ok: true, url: url.origin, reason: '' };
}

// Server identity only. account.discs, fingerprints, and client title lists are ignored.
// A fork passes the PastPort subject string (pps_…). A first-party server passes the
// core.accounts uuid as illicitId. Callers must not copy an Omerta link id into that field.
export function pastPortSubject(account) {
  if (account?.pastportUnavailable === true) return { unavailable: true };
  const illicitId = String(account?.illicitId || account?.illicit_id || '').trim();
  if (illicitId) return LOWER_UUID.test(illicitId) ? { illicitId } : { unavailable: true };
  const subject = String(account?.pastportSubject || (typeof account?.subject === 'string' ? account.subject : '') || '').trim();
  if (subject) return PASTPORT_SUBJECT.test(subject) ? { subject } : null;
  return null;
}

// One key: the exact subject this lookup used. Aliases are not written.
export function pastPortCacheKey(account) {
  const subject = pastPortSubject(account);
  if (!subject || subject.unavailable) return '';
  if (subject.illicitId) return `illicit:${subject.illicitId}`;
  return `subject:${subject.subject}`;
}

function notLicensed(extra = {}) {
  return { titles: [], provider: 'disc', status: 'not-licensed', licensed: false, optedOut: false, expiresAt: null, ...extra };
}

function scalarBelowL(scalar) {
  if (!scalar || scalar.length !== 32) return false;
  for (let index = 31; index >= 0; index -= 1) {
    if (scalar[index] < ED25519_L[index]) return true;
    if (scalar[index] > ED25519_L[index]) return false;
  }
  return false;
}

// Low 255 bits are the field element. Reject small-order points and y >= p.
function canonicalPublicPoint(raw) {
  if (!raw || raw.length !== 32 || SMALL_ORDER.has(raw.toString('hex'))) return false;
  const y = Buffer.from(raw);
  y[31] &= 0x7f;
  for (let index = 31; index >= 0; index -= 1) {
    if (y[index] < FIELD_P[index]) return true;
    if (y[index] > FIELD_P[index]) return false;
  }
  return false;
}

// RFC 8032 strict verify: canonical S, canonical point, then the equation.
export function ed25519VerifyStrict(publicKey, message, signature, rawPublic) {
  if (!signature || signature.length !== 64 || !scalarBelowL(signature.subarray(32))) return false;
  if (!canonicalPublicPoint(rawPublic)) return false;
  try { return verify(null, message, publicKey, signature) === true; } catch { return false; }
}

function decodeEd25519Public(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const raw = Buffer.from(value, 'base64url');
    return raw.length === 32 ? raw : null;
  } catch { return null; }
}

function testKeysAllowed() {
  return process.env.NODE_ENV === 'test';
}

function testOperatorMaterial(privateKey, keyObject) {
  const compact = String(privateKey || '').replace(/\s+/g, '').toLowerCase();
  if (compact.includes(TEST_OPERATOR_SEED)) return true;
  try {
    return createPublicKey(keyObject).export({ format: 'jwk' })?.x === 'Lk6D_bLYj4jF8D5mPDnqP5x1NjErYqKwmpVxLczxGkA';
  } catch { return false; }
}

// Pinned map from CODCITY_PASTPORT_VERIFY_KEYS: { "<kid>": { "key", "not_after" } }.
// The kid is resolved here, before any signature check. Response headers are not a key source.
export function parsePastPortVerifyKeys(value, { allowTestKeys = false } = {}) {
  const text = String(value || '').trim();
  if (!text) return new Map();
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return new Map();
  const allowTest = testKeysAllowed(allowTestKeys);
  const keys = new Map();
  for (const [kid, row] of Object.entries(data)) {
    if (!kid || !row || typeof row !== 'object' || Array.isArray(row)) continue;
    const raw = decodeEd25519Public(row.key);
    if (typeof row.not_after !== 'string' || !RFC3339_UTC.test(row.not_after)) continue;
    const notAfter = Date.parse(row.not_after);
    if (!raw || !Number.isFinite(notAfter) || !canonicalPublicPoint(raw)) continue;
    if (!allowTest && (kid === TEST_VERIFY_KID || kid === TEST_OPERATOR_KID || raw.equals(TEST_VERIFY_RAW) || raw.equals(TEST_OPERATOR_RAW))) continue;
    try {
      const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
      keys.set(kid, { key, raw, notAfter });
    } catch { /* a public key Node will not load is not pinned */ }
  }
  return keys;
}

// sha256 of the 7-line operator canonical string, hex. This is payload.req_sha256.
export function pastPortRequestSha256({ method = 'GET', path = '', query = '', timestamp = '', nonce = '', body = '', keyId = '' } = {}) {
  return createHash('sha256').update(canonicalString({ method, path, query, timestamp, nonce, body, keyId })).digest('hex');
}

function validLicenseRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  if (row.licensed === false) {
    return row.revision === 0 && row.expires_at === null && row.license_ref === null;
  }
  if (row.licensed !== true) return false;
  if (!Number.isInteger(row.revision) || row.revision < 0 || row.revision > MAX_REVISION) return false;
  if (typeof row.license_ref !== 'string' || !LICENSE_REF.test(row.license_ref)) return false;
  if (typeof row.expires_at !== 'string' || !RFC3339_UTC.test(row.expires_at)) return false;
  return Number.isFinite(Date.parse(row.expires_at));
}

function echoMatches(payload, query) {
  if (query?.illicitId) {
    return payload.subject === null && payload.illicit_id === query.illicitId && LOWER_UUID.test(payload.illicit_id);
  }
  return payload.illicit_id === null && payload.subject === query?.subject && PASTPORT_SUBJECT.test(payload.subject || '');
}

// Pass 8. Only an HTTP 200 envelope is a verdict. sig covers
// "pastport/license-response/v1\0" || JCS(payload as received).
// Order: https, status 200, envelope, pinned kid and not_after, strict signature,
// payload.kid, type for the endpoint, client_id, subject echo, licenses,
// req_sha256, nonce, issued_at.
export function verifyLicenseResponse({ data, keys, nonce, query, now, reqSha256, seen, https = false, clientId = '', status = 200, kind = 'licenses', titleIds = null }) {
  const current = typeof now === 'function' ? now() : now;
  if (https !== true) return { ok: false, reason: 'https' };
  if (status !== 200) return { ok: false, reason: 'status' };
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'envelope' };
  const payload = data.payload;
  const kid = typeof data.kid === 'string' ? data.kid : '';
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !kid || typeof data.sig !== 'string') return { ok: false, reason: 'envelope' };
  const pinned = keys?.get?.(kid);
  if (!pinned) return { ok: false, reason: 'unknown-kid' };
  if (!(current < pinned.notAfter)) return { ok: false, reason: 'not-after' };
  let signature;
  try { signature = Buffer.from(data.sig, 'base64url'); } catch { return { ok: false, reason: 'signature' }; }
  if (!ed25519VerifyStrict(pinned.key, Buffer.concat([RESPONSE_DOMAIN, jcsCanonicalize(payload)]), signature, pinned.raw)) return { ok: false, reason: 'signature' };
  if (payload.kid !== kid) return { ok: false, reason: 'kid' };
  const expectedType = kind === 'check' ? CHECK_TYPE : LICENSE_TYPE;
  if (payload.type !== expectedType) return { ok: false, reason: 'type' };
  if (typeof payload.client_id !== 'string' || !LOWER_UUID.test(clientId) || payload.client_id !== clientId) return { ok: false, reason: 'client_id' };
  if (!echoMatches(payload, query)) return { ok: false, reason: 'subject' };
  const rows = payload.licenses;
  const expectedTitles = Array.isArray(titleIds) && titleIds.length ? titleIds : Object.keys(WII_TITLE_IDS);
  if (!rows || typeof rows !== 'object' || Array.isArray(rows)) return { ok: false, reason: 'payload' };
  const rowIds = Object.keys(rows);
  if (rowIds.length !== expectedTitles.length || expectedTitles.some(id => !Object.hasOwn(rows, id))) return { ok: false, reason: 'payload' };
  for (const row of Object.values(rows)) {
    if (!validLicenseRow(row)) return { ok: false, reason: 'payload' };
  }
  if (typeof payload.req_sha256 !== 'string' || !HEX64.test(payload.req_sha256) || payload.req_sha256 !== reqSha256) return { ok: false, reason: 'req_sha256' };
  if (typeof payload.nonce !== 'string' || payload.nonce !== nonce) return { ok: false, reason: 'nonce' };
  if (seen?.has(payload.nonce)) return { ok: false, reason: 'replay' };
  if (typeof payload.issued_at !== 'string' || !RFC3339_UTC.test(payload.issued_at)) return { ok: false, reason: 'issued_at' };
  const issued = Date.parse(payload.issued_at);
  if (!Number.isFinite(issued) || Math.abs(current - issued) > SKEW_MS) return { ok: false, reason: 'issued_at' };
  seen?.add(payload.nonce);
  return { ok: true, payload, issuedAt: issued };
}

export function pastPortCanonical({ method = 'POST', path = WEBHOOK_PATH, timestamp, nonce, eventId, keyId, raw }) {
  const hash = createHash('sha256').update(raw).digest('hex');
  return ['pastport-webhook-v1', String(method), String(path), String(timestamp), String(nonce), String(eventId), String(keyId), hash].join('\n');
}

function sameText(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

function header(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const wanted = String(name || '').toLowerCase();
  const value = headers[name] ?? headers[wanted] ?? Object.entries(headers).find(([key]) => String(key).toLowerCase() === wanted)?.[1];
  return Array.isArray(value) ? String(value[0] || '') : String(value || '');
}

// A plain secret binds only to CODCITY_PASTPORT_WEBHOOK_KEY_ID. That id has one
// purpose and is never the request-signing key id. A JSON object is keyed by
// X-PastPort-Key-Id. An unset webhook key id leaves a plain secret unused.
function testWebhook(id, secret) {
  if (testKeysAllowed()) return false;
  return id === TEST_WEBHOOK_KID || secret === TEST_WEBHOOK_SECRET || secret === TEST_K_REF;
}

export function parsePastPortWebhookSecrets(value, webhookKeyId = '', { allowTestKeys = false, requestKeyId = '' } = {}) {
  const text = String(value || '').trim();
  const secrets = new Map();
  const blocked = String(requestKeyId || '');
  const own = String(webhookKeyId || '');
  if (!text) return secrets;
  if (text.startsWith('{')) {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return secrets;
    for (const [id, secret] of Object.entries(data)) {
      if (!id || id === blocked) continue;
      if (typeof secret === 'string' && secret.length >= 24 && !testWebhook(id, secret)) secrets.set(id, secret);
    }
    return secrets;
  }
  if (text.length >= 24 && own && own !== blocked && !testWebhook(own, text)) secrets.set(own, text);
  return secrets;
}

export function verifyPastPortWebhook({ secrets, headers, raw, path = WEBHOOK_PATH, now = Date.now }) {
  if (!secrets || secrets.size === 0) return { ok: false, status: 503, error: 'PastPort webhook secret is not configured.' };
  const keyId = header(headers, 'x-pastport-key-id');
  const secret = secrets.get(keyId) || '';
  if (!keyId || !secret) return { ok: false, status: 401, error: 'PastPort webhook key is not configured.' };
  const timestamp = header(headers, 'x-pastport-timestamp');
  const nonce = header(headers, 'x-pastport-nonce');
  const eventId = header(headers, 'x-pastport-event-id');
  const signature = header(headers, 'x-pastport-signature').toLowerCase();
  const seconds = Number(timestamp);
  if (!Number.isInteger(seconds) || !nonce || nonce.length > 128 || !eventId || eventId.length > 128 || !signature) {
    return { ok: false, status: 401, error: 'PastPort webhook is missing its signature.' };
  }
  const skew = Math.abs(now() - seconds * 1000);
  if (skew > WEBHOOK_SKEW_MS) return { ok: false, status: 401, error: 'PastPort webhook timestamp is outside the window.' };
  const expected = createHmac('sha256', secret).update(pastPortCanonical({ path, timestamp, nonce, eventId, keyId, raw })).digest('hex');
  if (!sameText(expected, signature)) return { ok: false, status: 401, error: 'PastPort webhook signature does not match.' };
  let body;
  try { body = JSON.parse(raw || '{}'); } catch { return { ok: false, status: 400, error: 'PastPort webhook body is not JSON.' }; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, status: 400, error: 'PastPort webhook body is not JSON.' };
  if (body.event_id !== eventId) return { ok: false, status: 400, error: 'PastPort event id does not match the body.' };
  if (!WEBHOOK_TYPES.has(body.type)) return { ok: false, status: 400, error: 'PastPort webhook type is not accepted.' };
  if (Object.hasOwn(body, 'claim_id') || Object.hasOwn(body, 'claim_ref')) return { ok: false, status: 400, error: 'PastPort webhook must not carry a raw claim id.' };
  const illicit = typeof body.illicit_id === 'string' ? body.illicit_id.trim() : '';
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  if (!illicit && !subject) return { ok: false, status: 400, error: 'PastPort webhook is missing its subject.' };
  return { ok: true, eventId, nonce, keyId, body };
}

function resultFromSigned(payload, current, issuedAt) {
  const titles = [];
  for (const [titleId, codId] of Object.entries(WII_TITLE_IDS)) {
    const row = payload.licenses?.[titleId];
    if (!row || row.licensed !== true) continue;
    const expiresAt = RFC3339_UTC.test(row.expires_at || '') ? Date.parse(row.expires_at) : NaN;
    if (!Number.isFinite(expiresAt) || expiresAt <= current) continue;
    titles.push({ id: codId, status: 'verified', expiresAt, revision: row.revision });
  }
  const licensed = REQUIRED_TITLES.every(id => titles.some(title => title.id === id));
  return {
    titles,
    provider: 'disc',
    status: licensed ? 'licensed' : 'not-licensed',
    licensed,
    optedOut: false,
    expiresAt: licensed ? Math.min(...titles.map(title => title.expiresAt)) : null,
    issuedAt,
  };
}

export function createPastPortProvider({ enabled = false, baseUrl = '', keyId = '', privateKey = '', verifyKeys = '', clientId = '', webhookKeyId = '', webhookSecret = '', webhookSecrets = null, allowTestKeys = false, fetchImpl = globalThis.fetch, now = Date.now, log = console, random = randomBytes } = {}) {
  const parsed = pastPortBaseUrl(baseUrl);
  if (baseUrl && !parsed.ok) log.error?.(`[cod.city] CODCITY_PASTPORT_URL is set but invalid (${parsed.reason}). PastPort stays off and disc stays not-licensed.`);
  const allowTest = testKeysAllowed(allowTestKeys);
  let key = privateKey ? parseOperatorPrivateKey(privateKey) : null;
  let rejectedTestKey = false;
  if (key && !allowTest && (keyId === TEST_OPERATOR_KID || testOperatorMaterial(privateKey, key))) {
    log.error?.('[cod.city] CODCITY_PASTPORT_KEY is the published test operator key. PastPort stays off.');
    key = null;
    rejectedTestKey = true;
  }
  if (privateKey && !key && !rejectedTestKey) log.error?.('[cod.city] CODCITY_PASTPORT_KEY is not an Ed25519 private key. PastPort stays off.');
  const client = String(clientId || '').trim();
  if (enabled && !client) log.error?.('[cod.city] CODCITY_PASTPORT_CLIENT_ID is unset. PastPort stays off.');
  let keys = new Map();
  if (verifyKeys) {
    try { keys = parsePastPortVerifyKeys(verifyKeys, { allowTestKeys }); }
    catch (error) { log.error?.(`[cod.city] CODCITY_PASTPORT_VERIFY_KEYS is set but invalid. PastPort stays off. ${error?.message || ''}`); }
  }
  if (verifyKeys && keys.size === 0) log.error?.('[cod.city] CODCITY_PASTPORT_VERIFY_KEYS has no pinned Ed25519 keys. PastPort stays off.');
  let secrets = new Map();
  const requestKeyId = String(keyId || '');
  if (webhookSecrets && typeof webhookSecrets === 'object' && !Array.isArray(webhookSecrets)) {
    for (const [id, secret] of Object.entries(webhookSecrets)) {
      if (!id || id === requestKeyId) continue;
      if (typeof secret === 'string' && secret.length >= 24 && !testWebhook(id, secret)) secrets.set(id, secret);
    }
  } else if (webhookSecret) {
    try { secrets = parsePastPortWebhookSecrets(webhookSecret, webhookKeyId, { allowTestKeys, requestKeyId }); }
    catch (error) { log.error?.(`[cod.city] CODCITY_PASTPORT_WEBHOOK_SECRET is set but invalid. Webhooks stay off. ${error?.message || ''}`); }
  }
  const ready = enabled === true && parsed.ok && Boolean(keyId) && Boolean(key) && keys.size > 0 && Boolean(client);
  const cache = new Map();
  const hits = new Map();
  const nonces = new Map();
  const events = new Map();
  const responseNonces = new Map();
  const clearedAt = new Map();

  function prune(map, maxAge) {
    for (const [item, at] of map) if (now() - at > maxAge) map.delete(item);
  }

  function limited(cacheKey) {
    const current = now();
    for (const [item, times] of hits) {
      const recent = times.filter(at => current - at < 60_000);
      if (recent.length) hits.set(item, recent);
      else hits.delete(item);
    }
    const recent = hits.get(cacheKey) || [];
    if (recent.length >= 30) return true;
    recent.push(current);
    hits.set(cacheKey, recent);
    return false;
  }

  function materialize(hit, current) {
    const titles = (hit.result.titles || []).filter(title => Number.isFinite(title.expiresAt) && title.expiresAt > current);
    const licensed = REQUIRED_TITLES.every(id => titles.some(title => title.id === id));
    if (hit.result.licensed && !licensed) return null;
    return {
      ...hit.result,
      titles,
      licensed,
      status: licensed ? 'licensed' : 'not-licensed',
      expiresAt: licensed ? Math.min(...titles.map(title => title.expiresAt)) : null,
      cached: true,
    };
  }

  function readFresh(cacheKey) {
    const hit = cache.get(cacheKey);
    if (!hit?.result || now() >= hit.freshUntil) return null;
    return materialize(hit, now());
  }

  // Last verified 200 only. Never past expires_at, and never via the old +10 minute grace.
  function readHold(cacheKey) {
    const hit = cache.get(cacheKey);
    if (!hit?.result) return null;
    const current = now();
    const cap = hit.expiresAt == null ? hit.verifiedAt + OUTAGE_MS : Math.min(hit.verifiedAt + OUTAGE_MS, hit.expiresAt);
    if (!(current < cap)) return null;
    return materialize(hit, current);
  }

  function unavailable(cacheKey, reason) {
    return readHold(cacheKey) || { ...notLicensed(), status: 'unavailable', reason };
  }

  function writeCache(cacheKey, result) {
    if (!cacheKey || result.status === 'unavailable') return;
    const cleared = clearedAt.get(cacheKey) || 0;
    if (Number.isFinite(result.issuedAt) && result.issuedAt < cleared) return;
    const current = now();
    const expiries = (result.titles || []).map(title => title.expiresAt).filter(Number.isFinite);
    const earliest = expiries.length ? Math.min(...expiries) : null;
    let freshUntil = current + POSITIVE_MS;
    if (earliest != null) freshUntil = Math.min(freshUntil, earliest);
    cache.set(cacheKey, { result, verifiedAt: current, freshUntil, expiresAt: earliest, issuedAt: result.issuedAt });
  }

  function bust(body) {
    const keys = [];
    const illicit = typeof body?.illicit_id === 'string' ? body.illicit_id.trim() : '';
    const subject = typeof body?.subject === 'string' ? body.subject.trim() : '';
    if (illicit) keys.push(`illicit:${illicit}`);
    if (subject) keys.push(`subject:${subject}`);
    if (!keys.length) return;
    const at = now();
    for (const cacheKey of keys) {
      cache.delete(cacheKey);
      clearedAt.set(cacheKey, at);
    }
  }

  async function lookup(account) {
    const query = pastPortSubject(account);
    if (query?.unavailable) return { ...notLicensed(), status: 'unavailable', reason: 'illicit_id' };
    if (!query) return notLicensed({ status: 'not-licensed' });
    const params = query.illicitId ? { illicit_id: query.illicitId } : { subject: query.subject };
    const search = canonicalQuery(params);
    const target = `/v1/licenses${search ? `?${search}` : ''}`;
    const url = new URL(target, parsed.url);
    const nonceBytes = random(16);
    if (!nonceBytes || nonceBytes.length < 16) return { ...notLicensed(), status: 'unavailable', reason: 'nonce' };
    const nonce = Buffer.from(nonceBytes).toString('base64url');
    prune(responseNonces, RESPONSE_NONCE_MS);
    if (responseNonces.has(nonce)) return { ...notLicensed(), status: 'unavailable', reason: 'replay' };
    const timestamp = String(Math.floor(now() / 1000));
    const signature = signOperatorRequest({
      privateKey: key, method: 'GET', path: url.pathname, query: search, timestamp, nonce, body: '', keyId,
    });
    // keyId is CODCITY_PASTPORT_KEY_ID, the same value sent as X-PastPort-Key-Id.
    // The response kid is not the request key-id line. req_sha256 hashes this exact string.
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000),
      headers: {
        Accept: 'application/json',
        'X-PastPort-Key-Id': keyId, 'X-PastPort-Timestamp': timestamp, 'X-PastPort-Nonce': nonce, 'X-PastPort-Signature': signature,
      },
    });
    responseNonces.set(nonce, now());
    // Only an exact HTTP 200 is a verdict. A signed 201, a redirect, or any other status is unavailable.
    if (response.status !== 200 || response.redirected) {
      return { ...notLicensed(), status: 'unavailable' };
    }
    // The body envelope is the verdict. X-PastPort-Response-Signature and
    // X-PastPort-Response-Key-Id are not read.
    let text = '';
    try { text = await response.text(); } catch { text = ''; }
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    const reqSha256 = pastPortRequestSha256({ method: 'GET', path: url.pathname, query: search, timestamp, nonce, body: '', keyId });
    const checked = verifyLicenseResponse({ data, keys, nonce, query, now, reqSha256, https: url.protocol === 'https:', clientId: client, status: response.status, kind: 'licenses' });
    if (!checked.ok) return { ...notLicensed(), status: 'unavailable', reason: checked.reason };
    return resultFromSigned(checked.payload, now(), checked.issuedAt);
  }

  function deny() { return notLicensed(); }

  return {
    id: 'pastport',
    provider: 'disc',
    enabled: ready,
    async verify(account) {
      if (!ready) return deny();
      const cacheKey = pastPortCacheKey(account);
      const fresh = cacheKey && readFresh(cacheKey);
      if (fresh) return fresh;
      if (cacheKey && limited(cacheKey)) return unavailable(cacheKey);
      try {
        const result = await lookup(account);
        if (result.status === 'unavailable') return unavailable(cacheKey, result.reason);
        const prior = cacheKey ? cache.get(cacheKey) : null;
        // A newer verified deny stays. An older licensed body does not replace it.
        if (prior && Number.isFinite(prior.issuedAt) && Number.isFinite(result.issuedAt) && result.issuedAt < prior.issuedAt) {
          return readFresh(cacheKey) || readHold(cacheKey) || { ...notLicensed(), status: 'unavailable', reason: 'stale' };
        }
        if (cacheKey) writeCache(cacheKey, result);
        return result;
      } catch {
        return unavailable(cacheKey);
      }
    },
    webhook(headers, raw, path = WEBHOOK_PATH) {
      if (!enabled) return { status: 404, body: { ok: false, error: 'PastPort is off.' } };
      const checked = verifyPastPortWebhook({ secrets, headers, raw, path, now });
      if (!checked.ok) return { status: checked.status, body: { ok: false, error: checked.error } };
      prune(nonces, NONCE_MS);
      prune(events, EVENT_MS);
      if (events.has(checked.eventId)) return { status: 200, body: { ok: true, duplicate: true } };
      if (nonces.has(checked.nonce)) return { status: 401, body: { ok: false, error: 'PastPort webhook nonce was already used.' } };
      nonces.set(checked.nonce, now());
      events.set(checked.eventId, now());
      bust(checked.body);
      return { status: 200, body: { ok: true, type: checked.body.type } };
    },
  };
}
