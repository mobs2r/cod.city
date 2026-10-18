import { randomBytes } from 'node:crypto';
import { bodyHash, canonicalQuery, canonicalString, parseOperatorPrivateKey, signOperatorRequest, splitPathQuery } from '../providers/ed25519-request.mjs';

export { bodyHash, canonicalQuery, canonicalString, parseOperatorPrivateKey, signOperatorRequest, splitPathQuery };

// Ed25519 operator key. The operator holds the private key. Illicit stores
// only the public key under the key id. The raw key is never sent.
// The canonical string is defined in runtime/providers/ed25519-request.mjs.
// The key id is the seventh line. Illicit rejects timestamps outside ±60s
// and remembers nonces for 120s.
// HTTP 403 is "feature off" only when the body says missing_scope.

export const OPERATOR_SCOPES = Object.freeze([
  'id:read',
  'trust:read',
]);

// Named so a later Illicit route can adopt them. cod.city does not call these.
// coins:read stays here until Omerta serves the balance route.
export const PENDING_SCOPES = Object.freeze([
  'coins:read',
]);

export const PROPOSED_SCOPES = Object.freeze([
  'connections:read',
  'bans:read',
  'bans:write',
  'roles:read',
  'age:read',
]);

export const OPERATOR_SKEW_SECONDS = 60;
export const OPERATOR_NONCE_CACHE_SECONDS = 120;

const NOT_SHARED = Object.freeze({ result: 'not_shared' });

export function operatorHeaders({ keyId, secret, method, path, query, body, now = Date.now }) {
  const parts = splitPathQuery(path, query);
  const timestamp = String(Math.floor(now() / 1000));
  const nonce = randomBytes(16).toString('base64url');
  const raw = body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  return {
    urlPath: parts.path + (parts.query ? `?${parts.query}` : ''),
    headers: {
      Accept: 'application/json',
      'X-Illicit-Key-Id': keyId,
      'X-Illicit-Timestamp': timestamp,
      'X-Illicit-Nonce': nonce,
      'X-Illicit-Signature': signOperatorRequest({ secret, method, path: parts.path, query: parts.query, timestamp, nonce, body: raw, keyId }),
      ...(raw ? { 'Content-Type': 'application/json' } : {}),
    },
    body: raw,
  };
}

export function missingScopeBody(data) {
  return data?.error === 'missing_scope' || data?.result === 'missing_scope';
}

// One result for opted-out and unknown. Lookups never create rows.
// Illicit returns the same status, headers, and body bytes for both.
// Canonical: HTTP 404 and { "result": "not_shared" }. A 200 with that body is
// the same result. A bare 404 (no body) is a missing route, not an opt-out.
export function isNotShared(status, data) {
  return data?.result === 'not_shared' && (status === 404 || status === 200);
}

export function createOperatorClient({ origin, keyId, secret, legacyKey, fetchImpl = globalThis.fetch, log = console, now = Date.now } = {}) {
  const privateKey = secret ? parseOperatorPrivateKey(secret) : null;
  if (secret && !privateKey) throw Error('CODCITY_OPERATOR_KEY_SECRET must be an Ed25519 private key (PKCS8 PEM or a 32-byte seed).');
  const disabled = new Map();
  const operatorReady = Boolean(origin && keyId && privateKey && typeof fetchImpl === 'function');
  const legacyReady = Boolean(origin && legacyKey && legacyKey.length >= 24 && typeof fetchImpl === 'function');

  function featureOff(scope, status) {
    if (disabled.has(scope)) return;
    disabled.set(scope, status);
    log.warn?.(`[cod.city] Illicit scope ${scope} is off (HTTP ${status} missing_scope). That feature stays disabled.`);
  }

  async function call({ method = 'GET', path, scope, body, auth = 'operator' }) {
    if (scope && disabled.has(scope)) return { ok: false, featureOff: true, scope, status: disabled.get(scope), data: null };
    const useOperator = auth === 'operator' && operatorReady;
    const useLegacy = auth === 'legacy' && legacyReady;
    if (!useOperator && !useLegacy) return { ok: false, unconfigured: true, scope, status: 0, data: null };
    const raw = body == null ? '' : JSON.stringify(body);
    let headers;
    let url = origin + path;
    if (useOperator) {
      const signed = operatorHeaders({ keyId, secret, method, path, body: raw, now });
      headers = signed.headers;
      url = origin + signed.urlPath;
    } else headers = { Accept: 'application/json', 'X-CodCity-Key': legacyKey, ...(raw ? { 'Content-Type': 'application/json' } : {}) };
    let response;
    try {
      response = await fetchImpl(url, {
        method, redirect: 'manual', signal: AbortSignal.timeout(7000), headers, ...(raw ? { body: raw } : {}),
      });
    } catch (error) {
      return { ok: false, error: true, scope, status: 0, data: null, message: error?.message || 'Illicit request failed' };
    }
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    if (response.status === 403 && missingScopeBody(data)) {
      featureOff(scope || 'unknown', 403);
      return { ok: false, featureOff: true, scope, status: 403, data };
    }
    if (isNotShared(response.status, data)) return { ok: false, notShared: true, scope, status: 404, data: NOT_SHARED };
    if (!response.ok || response.redirected) return { ok: false, error: true, scope, status: response.status, data };
    return { ok: true, scope, status: response.status, data };
  }

  return {
    operatorReady,
    legacyReady,
    disabled: () => Object.fromEntries(disabled),
    call,
    notShared: NOT_SHARED,
  };
}
