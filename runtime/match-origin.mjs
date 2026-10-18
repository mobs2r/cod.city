import { timingSafeEqual } from 'node:crypto';

// Browser pages on cod.city open matchmaking against a different Railway host.
// PUBLIC_HOSTS cannot fix that when it only lists the match service's own domain,
// and the same-host check refuses the upgrade before that list is consulted.
export function parseOriginList(value) {
  if (typeof value !== 'string' || !value.trim()) return [];
  return value.split(',').map(entry => entry.trim()).filter(Boolean).map(entry => {
    let url;
    try { url = new URL(entry); } catch { throw Error(`CODCITY_MATCH_ORIGINS entry is not a URL: ${entry}`); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.pathname !== '/' && url.pathname !== '')) throw Error(`CODCITY_MATCH_ORIGINS entries must be origins: ${entry}`);
    return url.origin;
  });
}

export function parseServerKeys(value, name = 'CODCITY_MATCH_SERVER_KEYS') {
  const keys = new Map();
  if (typeof value !== 'string' || !value.trim()) return keys;
  for (const part of value.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) throw Error(`${name} entries are name=secret.`);
    const server = trimmed.slice(0, eq);
    const secret = trimmed.slice(eq + 1);
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(server)) throw Error(`${name} name is invalid: ${server}`);
    if (secret.length < 24) throw Error(`${name} secret for ${server} must be at least 24 characters.`);
    if (keys.has(server)) throw Error(`${name} repeats ${server}.`);
    keys.set(server, secret);
  }
  return keys;
}

export function privateServiceOrigin(value, name) {
  let url;
  try { url = new URL(value); } catch { throw Error(`${name} must be an absolute URL.`); }
  if (url.username || url.password) throw Error(`${name} must not contain credentials.`);
  const internal = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname.endsWith('.railway.internal') || url.hostname.endsWith('.internal');
  if (url.protocol === 'https:' || (url.protocol === 'http:' && internal)) return url.origin;
  throw Error(`${name} must be https, or http on a Railway private hostname.`);
}

export function secureKeyEqual(presented, expected) {
  if (typeof presented !== 'string' || typeof expected !== 'string' || !presented || !expected) return false;
  const left = Buffer.from(presented), right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

// The presented bearer is the proxy key, never the match ticket key and never
// the report-signing key. When a per-server key is set, only that key matches.
export function proxyBearerAllowed(presented, { shared = '', serverKey = '' } = {}) {
  if (serverKey) return secureKeyEqual(presented, serverKey);
  return Boolean(shared) && secureKeyEqual(presented, shared);
}

export function matchmakingOriginAllowed({ hostHeader, origin, bindHost, matchService = false, publicHosts = [], matchOrigins = [], onionUrl = null, proxyKey = '', proxyBearer = '', serverKey = '' }) {
  if (proxyBearerAllowed(proxyKey, { shared: proxyBearer, serverKey })) return { ok: true, via: 'proxy' };
  if (typeof hostHeader !== 'string' || typeof origin !== 'string') return { ok: false, reason: 'An Origin header is required for matchmaking.' };
  let parsed;
  try { parsed = new URL(origin); } catch { return { ok: false, reason: 'Matchmaking origin is not a valid URL.' }; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return { ok: false, reason: 'Matchmaking origin must be http or https.' };
  const sameHost = parsed.host === hostHeader;
  const listedHost = publicHosts.includes(parsed.hostname);
  const allowedOrigin = matchOrigins.includes(parsed.origin);
  // A dedicated match host's own PUBLIC_HOSTS is its Railway domain, not cod.city.
  if (!sameHost && !allowedOrigin && !(matchService && listedHost)) {
    return { ok: false, reason: 'The page origin does not match this match server. Set CODCITY_MATCH_ORIGINS to https://cod.city,https://www.cod.city on Cod City Match, or set CODCITY_MATCH_URL on the web service so it proxies the socket.' };
  }
  if (['127.0.0.1', 'localhost', '::1'].includes(bindHost)) {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
      ? { ok: true, via: 'loopback' }
      : { ok: false, reason: 'Loopback matchmaking only accepts a loopback page.' };
  }
  if (listedHost || allowedOrigin || (onionUrl && parsed.origin === onionUrl)) return { ok: true, via: allowedOrigin && !sameHost ? 'allowed-origin' : 'public-host' };
  return { ok: false, reason: 'This page is not in PUBLIC_HOSTS or CODCITY_MATCH_ORIGINS.' };
}
