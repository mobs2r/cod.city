import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { REQUIRED_TITLES } from '../../web/access-policy.mjs';
import { canonicalQuery, parseOperatorPrivateKey, signOperatorRequest } from './ed25519-request.mjs';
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
const NONCE_MS = 120_000;
const EVENT_MS = 10 * 60_000;
const POSITIVE_MS = 60_000;
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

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
// A fork passes the PastPort subject string (pps_…). Illicit mode passes illicit_id.
export function pastPortSubject(account) {
  const illicitId = String(account?.illicitId || account?.illicit_id || '').trim();
  if (illicitId) return { illicitId };
  const subject = String(account?.pastportSubject || (typeof account?.subject === 'string' ? account.subject : '') || '').trim();
  if (subject) return { subject };
  return null;
}

// One key: the exact subject this lookup used. Aliases are not written.
export function pastPortCacheKey(account) {
  const subject = pastPortSubject(account);
  if (!subject) return '';
  if (subject.illicitId) return `illicit:${subject.illicitId}`;
  return `subject:${subject.subject}`;
}

function notLicensed(extra = {}) {
  return { titles: [], provider: 'disc', status: 'not-licensed', licensed: false, optedOut: false, expiresAt: null, ...extra };
}

function expiryOf(value) {
  const at = Date.parse(value || '');
  return Number.isFinite(at) ? at : null;
}

export function interpretPastPortBody(data, now) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ...notLicensed(), status: 'unavailable' };
  if (data.result === 'unavailable' || data.status === 'unavailable') return { ...notLicensed(), status: 'unavailable' };
  const rows = Array.isArray(data.titles) ? data.titles : Array.isArray(data.claims) ? data.claims : null;
  if (!rows || rows.length === 0) {
    if (data.result === 'unlicensed' || data.result === 'not-licensed' || data.licensed === false) return notLicensed();
    return notLicensed({ reason: 'titles-required' });
  }
  const titles = [];
  let sawSettled = false;
  for (const row of rows) {
    const id = pastPortTitleId(row?.title_id || row?.titleId || row?.id);
    if (!id) continue;
    const state = String(row?.status || row?.result || '').toLowerCase();
    if (state === 'unavailable') return { ...notLicensed(), status: 'unavailable' };
    const expiresAt = expiryOf(row?.expires_at || row?.expiresAt);
    const fresh = expiresAt != null && expiresAt > now;
    if (state === 'licensed' || state === 'verified' || state === 'released') {
      sawSettled = true;
      if (!fresh || titles.some(title => title.id === id)) continue;
      titles.push({ id, status: 'verified', expiresAt });
    } else if (state === 'unlicensed' || state === 'revoked' || state === 'expired' || state === 'not-licensed') {
      sawSettled = true;
    }
  }
  if (!sawSettled) return { ...notLicensed(), status: 'unavailable' };
  const licensed = REQUIRED_TITLES.every(id => titles.some(title => title.id === id));
  return {
    titles,
    provider: 'disc',
    status: licensed ? 'licensed' : 'not-licensed',
    licensed,
    optedOut: false,
    expiresAt: licensed ? Math.min(...titles.map(title => title.expiresAt)) : null,
  };
}

export function parsePastPortVerifyKeys(value) {
  const text = String(value || '').trim();
  if (!text) return new Map();
  const data = JSON.parse(text);
  const list = Array.isArray(data?.keys) ? data.keys : [];
  const keys = new Map();
  for (const jwk of list) {
    if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.kid !== 'string' || !jwk.kid || typeof jwk.x !== 'string') continue;
    const raw = Buffer.from(jwk.x, 'base64url');
    if (raw.length !== 32) continue;
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
    keys.set(jwk.kid, key);
  }
  return keys;
}

// The signed object is exactly §5.5. Extra title fields are dropped so the
// bytes match the map PastPort signs: licensed, revision, expires_at.
export function pastPortSignedPayload(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const source = data.licenses;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const licenses = {};
  for (const titleId of Object.keys(source)) {
    if (!WII_TITLE_IDS[titleId]) return null;
    const row = source[titleId];
    if (!row || typeof row.licensed !== 'boolean' || !Number.isInteger(row.revision)) return null;
    if (row.expires_at != null && typeof row.expires_at !== 'string') return null;
    licenses[titleId] = { licensed: row.licensed, revision: row.revision, expires_at: row.expires_at ?? null };
  }
  if (!Object.keys(licenses).length) return null;
  if (typeof data.kid !== 'string' || typeof data.client_id !== 'string' || typeof data.issued_at !== 'string' || typeof data.nonce !== 'string') return null;
  if (data.subject != null && typeof data.subject !== 'string') return null;
  if (data.illicit_id != null && typeof data.illicit_id !== 'string') return null;
  return {
    kid: data.kid,
    client_id: data.client_id,
    subject: data.subject ?? null,
    illicit_id: data.illicit_id ?? null,
    licenses,
    issued_at: data.issued_at,
    nonce: data.nonce,
  };
}

// Draft response check used only by verifyLicenseResponse. PastPort spec pass 5
// replaces that function. Do not add header fields here.
function draftVerifyLicenseResponse({ keys, kid, signature, payload, nonce, query, now }) {
  if (!keys?.has?.(kid)) return { ok: false, reason: 'unknown-kid' };
  const signed = pastPortSignedPayload(payload);
  if (!signed || signed.kid !== kid) return { ok: false, reason: 'payload' };
  let sig;
  try { sig = Buffer.from(String(signature || ''), 'base64url'); } catch { return { ok: false, reason: 'signature' }; }
  let valid = false;
  try { valid = verify(null, jcsCanonicalize(signed), keys.get(kid), sig); } catch { valid = false; }
  if (!valid) return { ok: false, reason: 'signature' };
  if (signed.nonce !== nonce) return { ok: false, reason: 'nonce' };
  if (query?.illicitId) {
    if (signed.illicit_id !== query.illicitId || signed.subject != null) return { ok: false, reason: 'subject' };
  } else if (!query?.subject || signed.subject !== query.subject || signed.illicit_id != null) return { ok: false, reason: 'subject' };
  const issued = Date.parse(signed.issued_at);
  const current = typeof now === 'function' ? now() : now;
  if (!Number.isFinite(issued) || Math.abs(current - issued) > SKEW_MS) return { ok: false, reason: 'issued_at' };
  return { ok: true, payload: signed };
}

// Swap point for license responses. The body below is a draft.
// Spec pass 5 is expected to replace it with a JCS envelope `{payload, sig, kid}`
// signed over "pastport/license-response/v1\0" + JCS(payload). That payload adds
// license_ref and req_sha256 and lists every requested title. Nonces are at
// least 128 bits. The cache caps at the signed expires_at plus 10 minutes,
// then fails closed. Unsigned 401 and 403 are unavailable. Pinned keys carry
// a per-kid not_after. Verification follows strict RFC 8032.
export function verifyLicenseResponse({ response, data, keys, nonce, query, now }) {
  return draftVerifyLicenseResponse({
    keys,
    kid: responseHeader(response, 'x-pastport-response-key-id'),
    signature: responseHeader(response, 'x-pastport-response-signature'),
    payload: data,
    nonce,
    query,
    now,
  });
}

export function pastPortCanonical({ timestamp, nonce, eventId, raw }) {
  const hash = createHash('sha256').update(raw).digest('hex');
  return [String(timestamp), String(nonce), String(eventId), hash].join('\n');
}

function sameText(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

function header(headers, name) {
  const value = headers?.[name] ?? headers?.[name.toLowerCase()];
  return Array.isArray(value) ? String(value[0] || '') : String(value || '');
}

export function verifyPastPortWebhook({ secret, headers, raw, now = Date.now }) {
  if (!secret || secret.length < 24) return { ok: false, status: 503, error: 'PastPort webhook secret is not configured.' };
  const timestamp = header(headers, 'x-pastport-timestamp');
  const nonce = header(headers, 'x-pastport-nonce');
  const eventId = header(headers, 'x-pastport-event-id');
  const signature = header(headers, 'x-pastport-signature');
  const seconds = Number(timestamp);
  if (!Number.isInteger(seconds) || !nonce || nonce.length > 128 || !eventId || eventId.length > 128 || !signature) {
    return { ok: false, status: 401, error: 'PastPort webhook is missing its signature.' };
  }
  const skew = Math.abs(now() - seconds * 1000);
  if (skew > SKEW_MS) return { ok: false, status: 401, error: 'PastPort webhook timestamp is outside the window.' };
  const expected = createHmac('sha256', secret).update(pastPortCanonical({ timestamp, nonce, eventId, raw })).digest('base64url');
  if (!sameText(expected, signature)) return { ok: false, status: 401, error: 'PastPort webhook signature does not match.' };
  let body;
  try { body = JSON.parse(raw || '{}'); } catch { return { ok: false, status: 400, error: 'PastPort webhook body is not JSON.' }; }
  if (body?.event_id !== eventId) return { ok: false, status: 400, error: 'PastPort event id does not match the body.' };
  if (body?.type !== 'released' && body?.type !== 'revoked') return { ok: false, status: 400, error: 'PastPort webhook type must be released or revoked.' };
  return { ok: true, eventId, nonce, body };
}

function responseHeader(response, name) {
  const headers = response?.headers;
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || headers.get(name.toLowerCase()) || '';
  return headers[name] || headers[name.toLowerCase()] || '';
}

function resultFromSigned(payload, current) {
  const titles = [];
  let settled = false;
  for (const [titleId, row] of Object.entries(payload.licenses)) {
    const id = WII_TITLE_IDS[titleId];
    if (!id) continue;
    settled = true;
    if (row.licensed !== true) continue;
    const expiresAt = Date.parse(row.expires_at || '');
    if (!Number.isFinite(expiresAt) || expiresAt <= current) continue;
    titles.push({ id, status: 'verified', expiresAt, revision: row.revision });
  }
  if (!settled) return { ...notLicensed(), status: 'unavailable' };
  const licensed = REQUIRED_TITLES.every(id => titles.some(title => title.id === id));
  return {
    titles,
    provider: 'disc',
    status: licensed ? 'licensed' : 'not-licensed',
    licensed,
    optedOut: false,
    expiresAt: licensed ? Math.min(...titles.map(title => title.expiresAt)) : null,
  };
}

export function createPastPortProvider({ enabled = false, baseUrl = '', keyId = '', privateKey = '', verifyKeys = '', webhookSecret = '', fetchImpl = globalThis.fetch, now = Date.now, log = console } = {}) {
  const parsed = pastPortBaseUrl(baseUrl);
  if (baseUrl && !parsed.ok) log.error?.(`[cod.city] CODCITY_PASTPORT_URL is set but invalid (${parsed.reason}). PastPort stays off and disc stays not-licensed.`);
  const key = privateKey ? parseOperatorPrivateKey(privateKey) : null;
  if (privateKey && !key) log.error?.('[cod.city] CODCITY_PASTPORT_KEY is not an Ed25519 private key. PastPort stays off.');
  let keys = new Map();
  if (verifyKeys) {
    try { keys = parsePastPortVerifyKeys(verifyKeys); }
    catch (error) { log.error?.(`[cod.city] CODCITY_PASTPORT_VERIFY_KEYS is set but invalid. PastPort stays off. ${error?.message || ''}`); }
  }
  if (verifyKeys && keys.size === 0) log.error?.('[cod.city] CODCITY_PASTPORT_VERIFY_KEYS has no pinned Ed25519 keys. PastPort stays off.');
  const ready = enabled === true && parsed.ok && Boolean(keyId) && Boolean(key) && keys.size > 0;
  const cache = new Map();
  const hits = new Map();
  const nonces = new Map();
  const events = new Map();

  function prune(map, maxAge) {
    for (const [item, at] of map) if (now() - at > maxAge) map.delete(item);
  }

  function limited(cacheKey) {
    const current = now();
    const recent = (hits.get(cacheKey) || []).filter(at => current - at < 60_000);
    if (recent.length >= 30) { hits.set(cacheKey, recent); return true; }
    recent.push(current);
    hits.set(cacheKey, recent);
    return false;
  }

  function readCached(cacheKey) {
    const hit = cache.get(cacheKey);
    if (!hit?.result || hit.freshUntil <= now()) return null;
    return { ...hit.result, cached: true };
  }

  function writeCache(cacheKey, result) {
    if (!cacheKey || result.status === 'unavailable') return;
    const current = now();
    let freshUntil = current + POSITIVE_MS;
    for (const title of result.titles || []) {
      if (Number.isFinite(title.expiresAt)) freshUntil = Math.min(freshUntil, title.expiresAt);
    }
    if (freshUntil <= current) return;
    cache.set(cacheKey, { result, freshUntil });
  }

  function bust(body) {
    const cacheKey = pastPortCacheKey({
      illicitId: body?.illicit_id || body?.illicitId || '',
      pastportSubject: typeof body?.subject === 'string' ? body.subject : '',
    });
    if (!cacheKey) { cache.clear(); return; }
    cache.delete(cacheKey);
  }

  async function lookup(account) {
    const query = pastPortSubject(account);
    if (!query) return notLicensed({ status: 'not-licensed' });
    const params = query.illicitId ? { illicit_id: query.illicitId } : { subject: query.subject };
    const search = canonicalQuery(params);
    const url = new URL(`/v1/licenses${search ? `?${search}` : ''}`, parsed.url);
    const nonce = randomBytes(16).toString('base64url');
    const timestamp = String(Math.floor(now() / 1000));
    const signature = signOperatorRequest({
      privateKey: key, method: 'GET', path: url.pathname, query: search, timestamp, nonce, body: '', keyId,
    });
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000),
      headers: {
        Accept: 'application/json',
        'X-PastPort-Key-Id': keyId, 'X-PastPort-Timestamp': timestamp, 'X-PastPort-Nonce': nonce, 'X-PastPort-Signature': signature,
      },
    });
    if (response.status === 503 || response.status >= 500 || response.status === 429 || response.redirected) return { ...notLicensed(), status: 'unavailable' };
    let text = '';
    try { text = await response.text(); } catch { text = ''; }
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    const checked = verifyLicenseResponse({ response, data, keys, nonce, query, now });
    if (!checked.ok) return { ...notLicensed(), status: 'unavailable', reason: checked.reason };
    if (!response.ok) return { ...notLicensed(), status: 'unavailable' };
    return resultFromSigned(checked.payload, now());
  }

  function deny() { return notLicensed(); }

  return {
    id: 'pastport',
    provider: 'disc',
    enabled: ready,
    async verify(account) {
      if (!ready) return deny();
      const cacheKey = pastPortCacheKey(account);
      if (cacheKey && limited(cacheKey)) return readCached(cacheKey) || { ...notLicensed(), status: 'unavailable' };
      try {
        const result = await lookup(account);
        if (result.status === 'unavailable') return (cacheKey && readCached(cacheKey)) || { ...notLicensed(), status: 'unavailable' };
        if (cacheKey) writeCache(cacheKey, result);
        return result;
      } catch {
        return (cacheKey && readCached(cacheKey)) || { ...notLicensed(), status: 'unavailable' };
      }
    },
    webhook(headers, raw) {
      if (!enabled) return { status: 404, body: { ok: false, error: 'PastPort is off.' } };
      const checked = verifyPastPortWebhook({ secret: webhookSecret, headers, raw, now });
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
