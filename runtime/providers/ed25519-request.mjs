import { createHash, createPrivateKey, sign } from 'node:crypto';

// Shared Ed25519 request signature. The operator holds the private key.
// Canonical string (UTF-8, joined by \n):
//   METHOD
//   path without query or origin
//   canonical query (params sorted by key, then value)
//   unix timestamp in seconds
//   nonce
//   lowercase hex sha256 of the raw body (empty body still hashed)
//   key id

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

export function parseOperatorPrivateKey(secret) {
  if (secret == null || secret === '') return null;
  if (typeof secret === 'object' && secret.type === 'private') return secret;
  const text = String(secret).trim();
  if (!text) return null;
  try {
    if (text.includes('BEGIN')) return createPrivateKey(text);
    let raw;
    if (/^[0-9a-fA-F]{64}$/.test(text) || /^[0-9a-fA-F]{128}$/.test(text)) raw = Buffer.from(text, 'hex');
    else raw = Buffer.from(text, /[+/=]/.test(text) ? 'base64' : 'base64url');
    const seed = raw.length === 32 ? raw : raw.length === 64 ? raw.subarray(0, 32) : null;
    if (!seed) return null;
    return createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  } catch {
    return null;
  }
}

export function bodyHash(body) {
  const raw = body == null || body === '' ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  return createHash('sha256').update(raw).digest('hex');
}

export function canonicalQuery(query) {
  if (query == null || query === '') return '';
  const params = [];
  const push = (key, value) => params.push([String(key), value == null ? '' : String(value)]);
  if (typeof query === 'string') {
    const text = query.startsWith('?') ? query.slice(1) : query;
    if (!text) return '';
    for (const part of text.split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      const key = decodeURIComponent((eq < 0 ? part : part.slice(0, eq)).replace(/\+/g, ' '));
      const value = decodeURIComponent((eq < 0 ? '' : part.slice(eq + 1)).replace(/\+/g, ' '));
      push(key, value);
    }
  } else if (typeof query?.entries === 'function') {
    for (const [key, value] of query.entries()) push(key, value);
  } else if (typeof query === 'object') {
    for (const [key, value] of Object.entries(query)) {
      if (Array.isArray(value)) for (const item of value) push(key, item);
      else if (value != null) push(key, value);
    }
  }
  params.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return params.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
}

export function splitPathQuery(path, query) {
  const raw = String(path || '');
  const at = raw.indexOf('?');
  const clean = at < 0 ? raw : raw.slice(0, at);
  const embedded = at < 0 ? '' : raw.slice(at + 1);
  return { path: clean, query: canonicalQuery(query != null && query !== '' ? query : embedded) };
}

export function canonicalString({ method, path, query, timestamp, nonce, body, keyId = '' }) {
  const parts = splitPathQuery(path, query);
  return [String(method || 'GET').toUpperCase(), parts.path, parts.query, String(timestamp), String(nonce), bodyHash(body), String(keyId || '')].join('\n');
}

export function signOperatorRequest({ privateKey, secret, method, path, query, timestamp, nonce, body, keyId = '' }) {
  const key = privateKey || parseOperatorPrivateKey(secret);
  if (!key) throw Error('Operator key is not an Ed25519 private key.');
  return sign(null, Buffer.from(canonicalString({ method, path, query, timestamp, nonce, body, keyId })), key).toString('base64url');
}
