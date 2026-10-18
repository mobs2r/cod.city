import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { steamIdOf } from './ids.mjs';

// Standalone platform session. Illicit mode keeps the Omerta cookie; this
// cookie is only the Steam OpenID proof for a fork that has no Illicit API.

const COOKIE = 'codcity_platform';
const SESSION_SECONDS = 12 * 60 * 60;
const SESSION_VERSION = 2;

const b64 = value => Buffer.from(value).toString('base64url');
const unb64 = value => Buffer.from(value, 'base64url').toString('utf8');

function cookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const at = part.indexOf('=');
    if (at < 1) continue;
    const name = part.slice(0, at).trim();
    if (!name) continue;
    try { out[name] = decodeURIComponent(part.slice(at + 1).trim()); }
    catch { /* A bad percent-encoding such as x=% must not throw. */ }
  }
  return out;
}

function equal(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

export function createPlatformSession({ secret, now = Date.now } = {}) {
  const key = typeof secret === 'string' && secret.length >= 24 ? secret : null;
  const sign = payload => createHmac('sha256', key).update(payload).digest('base64url');
  function seal({ steamId, name }) {
    if (!key || !steamIdOf(steamId)) throw Error('Platform sign-in is not configured.');
    const issued = Math.floor(now() / 1000);
    const payload = b64(JSON.stringify({ v: SESSION_VERSION, steamId: steamIdOf(steamId), name: String(name || 'Steam player').slice(0, 80), iat: issued, exp: issued + SESSION_SECONDS }));
    return `${payload}.${sign(payload)}`;
  }
  function open(token) {
    if (!key || typeof token !== 'string') return null;
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra || !equal(signature, sign(payload))) return null;
    try {
      const value = JSON.parse(unb64(payload));
      const current = Math.floor(now() / 1000);
      if (value.v !== SESSION_VERSION || !steamIdOf(value.steamId) || !Number.isSafeInteger(value.exp) || value.exp <= current) return null;
      return { verified: true, accountId: value.steamId, steamId: value.steamId, name: String(value.name || 'Steam player'), platform: 'steam', platformVerified: true };
    } catch { return null; }
  }
  function fromRequest(request) { return open(cookies(request?.headers?.cookie)[COOKIE]); }
  const setCookie = (account, { secure = true } = {}) => `${COOKIE}=${seal(account)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure ? '; Secure' : ''}`;
  const clearCookie = ({ secure = true } = {}) => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
  return { configured: Boolean(key), fromRequest, setCookie, clearCookie, seal, open };
}

const STEAM_OPENID = 'https://steamcommunity.com/openid/login';
const CLAIMED_ID = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;
const REQUIRED_SIGNED = Object.freeze(['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce', 'assoc_handle']);
const NONCE_TTL_MS = 10 * 60 * 1000;
const steamNonceCache = new Map();

const NONCE_PAST_MS = 5 * 60 * 1000;
const NONCE_FUTURE_MS = 60 * 1000;

export function steamNonceFresh(nonce, now = Date.now) {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/.exec(String(nonce || ''));
  if (!match) return false;
  const at = Date.parse(match[1]);
  if (!Number.isFinite(at)) return false;
  const current = typeof now === 'function' ? now() : now;
  return at >= current - NONCE_PAST_MS && at <= current + NONCE_FUTURE_MS;
}

export function rememberSteamNonce(nonce, now = Date.now(), cache = steamNonceCache) {
  const text = String(nonce || '');
  if (!text || text.length > 256) return false;
  for (const [key, at] of cache) if (now - at > NONCE_TTL_MS) cache.delete(key);
  if (cache.has(text)) return false;
  cache.set(text, now);
  return true;
}

export function steamOpenIdStart(returnTo, realm) {
  const url = new URL(STEAM_OPENID);
  url.searchParams.set('openid.ns', 'http://specs.openid.net/auth/2.0');
  url.searchParams.set('openid.mode', 'checkid_setup');
  url.searchParams.set('openid.return_to', returnTo);
  url.searchParams.set('openid.realm', realm);
  url.searchParams.set('openid.identity', 'http://specs.openid.net/auth/2.0/identifier_select');
  url.searchParams.set('openid.claimed_id', 'http://specs.openid.net/auth/2.0/identifier_select');
  return url.href;
}

export async function verifySteamOpenId(params, fetchOrOptions = globalThis.fetch) {
  const options = typeof fetchOrOptions === 'function' ? { fetchImpl: fetchOrOptions } : (fetchOrOptions || {});
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const nonceCache = options.nonceCache || steamNonceCache;
  const now = options.now || Date.now;
  const claimed = String(params.get('openid.claimed_id') || '');
  const match = CLAIMED_ID.exec(claimed);
  const steamId = match ? steamIdOf(match[1]) : '';
  if (!steamId || params.get('openid.ns') !== 'http://specs.openid.net/auth/2.0') return null;
  if (params.get('openid.mode') !== 'id_res') return null;
  if (params.get('openid.identity') !== claimed) return null;
  if (params.get('openid.op_endpoint') !== STEAM_OPENID) return null;
  const signed = new Set(String(params.get('openid.signed') || '').split(',').map(part => part.trim()).filter(Boolean));
  if (REQUIRED_SIGNED.some(field => !signed.has(field))) return null;
  const returnTo = String(params.get('openid.return_to') || '');
  if (!options.returnTo || returnTo !== options.returnTo) return null;
  const nonce = String(params.get('openid.response_nonce') || '');
  if (!steamNonceFresh(nonce, now) || nonceCache.has(nonce)) return null;
  const body = new URLSearchParams(params);
  body.set('openid.mode', 'check_authentication');
  const response = await fetchImpl(STEAM_OPENID, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(7000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/plain' },
    body,
  });
  const text = await response.text();
  if (!response.ok || !/^is_valid\s*:\s*true\s*$/im.test(text)) return null;
  if (!rememberSteamNonce(nonce, now(), nonceCache)) return null;
  return { steamId, name: 'Steam player' };
}

export function ephemeralSecret() { return randomBytes(32).toString('hex'); }
