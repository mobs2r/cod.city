import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { serverNameOf } from './match-servers.mjs';

const TICKET_SECONDS = 60;

// 2xx commits the reservation. A definite 400, 401, or 422 releases it.
// A timeout, a 5xx, or any other non-2xx leaves the rows pending.
export function rosterAfterRelay(status) {
  const code = Number(status);
  if (code >= 200 && code < 300) return 'commit';
  if (code === 400 || code === 401 || code === 422) return 'release';
  return 'keep';
}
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

export function workerAuthMaterial({ method, path, ts, nonce, server, body }) {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const digest = createHash('sha256').update(raw).digest('hex');
  return `${method}\n${path}\n${ts}.${nonce}.${server}.${digest}`;
}

const RELAY_REPORT_PATH = '/api/internal/matches/report';

// Worker-to-web HMAC for match reports. Distinct header names so they do not
// collide with the v1 X-Codcity-Nonce and X-Codcity-Signature headers.
export function signRelayHeaders(key, { server, body, now = Date.now(), nonce = randomBytes(16).toString('base64url') } = {}) {
  const signed = signWorkerRequest(key, { method: 'POST', path: RELAY_REPORT_PATH, server, body, now, nonce });
  return {
    'x-codcity-relay-ts': signed.headers['x-codcity-ts'],
    'x-codcity-relay-nonce': signed.headers['x-codcity-nonce'],
    'x-codcity-relay-signature': signed.headers['x-codcity-signature'],
  };
}

export function signWorkerRequest(key, { method, path, server, body, now = Date.now(), nonce = randomBytes(16).toString('base64url') } = {}) {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''));
  if (!key || !method || !path || typeof server !== 'string' || !server) throw Error('Worker request is missing a key, method, path, or server.');
  const ts = String(Math.floor(now / 1000));
  const signature = createHmac('sha256', key).update(workerAuthMaterial({ method, path, ts, nonce, server, body: raw })).digest('base64url');
  return {
    body: raw,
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
    verify(headers, body, { method, path } = {}) {
      const raw = Buffer.isBuffer(body) ? body : null;
      const ts = headers?.['x-codcity-ts'];
      const nonce = headers?.['x-codcity-nonce'];
      const server = headers?.['x-codcity-server'];
      const signature = headers?.['x-codcity-signature'];
      if (!raw || typeof method !== 'string' || typeof path !== 'string' || typeof ts !== 'string' || typeof nonce !== 'string' || typeof server !== 'string' || typeof signature !== 'string') return false;
      if (!/^[0-9]{10}$/.test(ts) || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce) || !/^[a-z][a-z0-9-]{0,31}$/.test(server)) return false;
      const at = Number(ts) * 1000;
      if (!Number.isFinite(at) || Math.abs(now() - at) > windowMs) return false;
      const key = keyFor?.(server);
      if (!key) return false;
      const expected = createHmac('sha256', key).update(workerAuthMaterial({ method, path, ts, nonce, server, body: raw })).digest('base64url');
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
  const spent = new Map();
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
    consume(token, expectedServer) {
      const payload = readMatchTicket(token, key);
      if (!payload || payload.v !== 1 || payload.purpose !== 'match' || !UUID.test(payload.linkId || '') || !payload.jti) return null;
      if (expectedServer != null && serverNameOf(expectedServer) !== payload.server) return null;
      const current = open.get(payload.linkId);
      const at = Math.floor(now() / 1000);
      if (!current || current.jti !== payload.jti || current.server !== payload.server || at < payload.iat || at > payload.exp) return null;
      open.delete(payload.linkId);
      const linkId = payload.linkId.toLowerCase();
      const rows = spent.get(linkId) || [];
      rows.push({ server: payload.server, at: now(), matchId: null });
      spent.set(linkId, rows.slice(-8));
      return { verified: true, linkId: payload.linkId, name: payload.name, server: payload.server };
    },
    // A report is accepted only when every roster link spent a ticket for
    // this server during that match. One spend covers one match id.
    claimRoster(report) {
      const server = serverNameOf(report?.server);
      const matchId = String(report?.match_id || '').toLowerCase();
      const started = Date.parse(report?.started_at);
      const ended = Date.parse(report?.ended_at);
      const players = Array.isArray(report?.players) ? report.players : [];
      if (!server || !UUID.test(matchId) || !Number.isFinite(started) || !Number.isFinite(ended) || ended < started || !players.length) return false;
      const seen = new Set();
      const chosen = [];
      for (const player of players) {
        const linkId = String(player?.link_id || '').toLowerCase();
        if (!UUID.test(linkId) || seen.has(linkId)) return false;
        seen.add(linkId);
        const row = (spent.get(linkId) || []).find(item => item.server === server && item.at >= started - 180_000 && item.at <= ended + 5_000 && (item.matchId === matchId || (item.matchId == null && (item.pending == null || item.pending === matchId))));
        if (!row) return false;
        chosen.push(row);
      }
      for (const row of chosen) if (row.matchId !== matchId) row.pending = matchId;
      return true;
    },
    // Bind rows reserved for this match, including a spend that was released
    // on a definite 400/401/422 and then claimed again. A released row that
    // was not claimed again stays free.
    commitRoster(report) {
      const server = serverNameOf(report?.server);
      const matchId = String(report?.match_id || '').toLowerCase();
      const players = Array.isArray(report?.players) ? report.players : [];
      if (!server || !UUID.test(matchId) || !players.length) return false;
      const chosen = [];
      const seen = new Set();
      for (const player of players) {
        const linkId = String(player?.link_id || '').toLowerCase();
        if (!UUID.test(linkId) || seen.has(linkId)) return false;
        seen.add(linkId);
        const row = (spent.get(linkId) || []).find(item => item.server === server && (item.pending === matchId || item.matchId === matchId));
        if (!row) return false;
        chosen.push(row);
      }
      for (const row of chosen) {
        row.matchId = matchId;
        row.pending = null;
      }
      return true;
    },
    // Drops the reservation for this server only. A committed match id stays.
    releaseRoster(report) {
      const server = serverNameOf(report?.server);
      const matchId = String(report?.match_id || '').toLowerCase();
      if (!server || !UUID.test(matchId)) return;
      for (const rows of spent.values()) {
        for (const row of rows) if (row.server === server && row.pending === matchId && row.matchId !== matchId) row.pending = null;
      }
    },
  };
}

// In-memory bans checked at ticket issue. A restart clears them. Omerta is
// the store that survives; this only covers the gap until that read exists.
export function createServerBans({ now = () => Date.now(), ttlMs = 15 * 60 * 1000 } = {}) {
  const bans = new Map();
  return {
    ban(server, linkId) {
      const name = serverNameOf(server);
      const id = String(linkId || '').toLowerCase();
      if (!name || !UUID.test(id)) return false;
      bans.set(`${name}\0${id}`, now() + ttlMs);
      return true;
    },
    banned(server, linkId) {
      const name = serverNameOf(server);
      const id = String(linkId || '').toLowerCase();
      const key = `${name || ''}\0${id}`;
      const until = bans.get(key);
      if (!until) return false;
      if (until <= now()) { bans.delete(key); return false; }
      return true;
    },
    lift(server, linkId) {
      const name = serverNameOf(server);
      const id = String(linkId || '').toLowerCase();
      if (!name || !UUID.test(id)) return false;
      return bans.delete(`${name}\0${id}`);
    },
  };
}
