import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { serverNameOf } from './match-servers.mjs';

const TICKET_SECONDS = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const b64url = value => Buffer.from(value).toString('base64url');

function sign(payload, key) {
  const body = b64url(JSON.stringify(payload));
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
}

export function readMatchTicket(token, key) {
  if (!key || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra) return null;
  const expected = createHmac('sha256', key).update(body).digest('base64url');
  const left = Buffer.from(signature), right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
}

export function signWorkerBody(key, body) {
  return createHmac('sha256', key).update(body).digest('base64url');
}

export function verifyWorkerBody(key, body, signature) {
  if (!key || typeof body !== 'string' || typeof signature !== 'string') return false;
  const expected = signWorkerBody(key, body);
  const left = Buffer.from(signature), right = Buffer.from(expected);
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

const AUTH_WINDOW_MS = 60_000;

export function workerAuthMaterial({ ts, nonce, server, body }) {
  const digest = createHash('sha256').update(body).digest('base64url');
  return `${ts}.${nonce}.${server}.${digest}`;
}

export function signWorkerRequest(key, { server, body, now = Date.now(), nonce = randomBytes(16).toString('base64url') } = {}) {
  if (!key || typeof body !== 'string' || typeof server !== 'string' || !server) throw Error('Worker request is missing a key or server.');
  const ts = String(Math.floor(now / 1000));
  const signature = createHmac('sha256', key).update(workerAuthMaterial({ ts, nonce, server, body })).digest('base64url');
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'x-codcity-ts': ts,
      'x-codcity-nonce': nonce,
      'x-codcity-server': server,
      'x-codcity-signature': signature,
    },
  };
}

// One nonce per server inside the 60 second window. A restart clears it.
export function createWorkerAuth({ keyFor, now = () => Date.now(), windowMs = AUTH_WINDOW_MS, max = 10000 } = {}) {
  const seen = new Map();
  return {
    verify(headers, body) {
      const ts = headers?.['x-codcity-ts'];
      const nonce = headers?.['x-codcity-nonce'];
      const server = headers?.['x-codcity-server'];
      const signature = headers?.['x-codcity-signature'];
      if (typeof body !== 'string' || typeof ts !== 'string' || typeof nonce !== 'string' || typeof server !== 'string' || typeof signature !== 'string') return false;
      if (!/^[0-9]{10}$/.test(ts) || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce) || !/^[a-z][a-z0-9-]{0,31}$/.test(server)) return false;
      const at = Number(ts) * 1000;
      if (!Number.isFinite(at) || Math.abs(now() - at) > windowMs) return false;
      const key = keyFor?.(server);
      if (!key) return false;
      const expected = createHmac('sha256', key).update(workerAuthMaterial({ ts, nonce, server, body })).digest('base64url');
      const left = Buffer.from(signature), right = Buffer.from(expected);
      if (left.length !== right.length || !timingSafeEqual(left, right)) return false;
      const stamp = `${server}:${nonce}`;
      for (const [id, exp] of seen) if (exp <= now()) seen.delete(id);
      if (seen.has(stamp)) return false;
      if (seen.size >= max) seen.delete(seen.keys().next().value);
      seen.set(stamp, now() + windowMs);
      return true;
    },
  };
}

// One open match ticket per account. Issuing another invalidates the previous
// one. consume() spends it, so the same ticket cannot authenticate twice.
export function createMatchTickets({ key, now = () => Date.now(), maxOpen = 10000 } = {}) {
  const open = new Map();
  return {
    issue(account, serverName) {
      const server = serverNameOf(serverName);
      if (!key || key.length < 24 || !account?.verified || !UUID.test(account.linkId || '') || !server) return null;
      const at = Math.floor(now() / 1000);
      for (const [linkId, current] of open) if (at > current.exp) open.delete(linkId);
      if (open.size >= maxOpen && !open.has(account.linkId)) open.delete(open.keys().next().value);
      const jti = randomUUID();
      const payload = {
        v: 1, purpose: 'match', linkId: account.linkId,
        name: String(account.name || 'Omerta player').replace(/[<>\u0000-\u001f]/g, '').slice(0, 80) || 'Omerta player',
        server, jti, iat: at, exp: at + TICKET_SECONDS,
      };
      open.set(account.linkId, { jti, server, exp: payload.exp });
      return { ticket: sign(payload, key), expiresIn: TICKET_SECONDS, server };
    },
    consume(token) {
      const payload = readMatchTicket(token, key);
      if (!payload || payload.v !== 1 || payload.purpose !== 'match' || !UUID.test(payload.linkId || '') || !payload.jti) return null;
      const current = open.get(payload.linkId);
      const at = Math.floor(now() / 1000);
      if (!current || current.jti !== payload.jti || current.server !== payload.server || at < payload.iat || at > payload.exp) return null;
      open.delete(payload.linkId);
      return { verified: true, linkId: payload.linkId, name: payload.name, server: payload.server };
    },
  };
}
