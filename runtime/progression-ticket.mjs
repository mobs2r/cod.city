import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

const MODES = new Set(['zombies', 'survival', 'multiplayer', 'coop', 'campaign', 'director']);
const TICKET_SECONDS = 4 * 60 * 60;
const b64url = value => Buffer.from(value).toString('base64url');
const integer = (value, max) => Number.isFinite(value) ? Math.max(0, Math.min(max, Math.floor(value))) : 0;
// One round per 15 seconds of server-measured time, and 8 account XP per
// second, never above the 2,500 match cap.
export const ROUND_SECONDS = 15;
export const XP_PER_SECOND = 8;
export const MATCH_XP_CAP = 2500;
// record_codcity_match rejects kills, deaths, assists, and headshots above 500.
export const STAT_CAP = 500;

export function durationBounds(duration) {
  const seconds = Math.max(0, Math.floor(Number(duration) || 0));
  return {
    rounds: Math.min(1000, Math.floor(seconds / ROUND_SECONDS)),
    xp: Math.min(MATCH_XP_CAP, seconds * XP_PER_SECOND),
    kills: Math.min(STAT_CAP, seconds * 2 + 20),
  };
}

function sign(payload, apiKey) {
  return `${b64url(JSON.stringify(payload))}.${createHmac('sha256', apiKey).update(b64url(JSON.stringify(payload))).digest('base64url')}`;
}

function read(token, apiKey) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, signature] = token.split('.');
  const expected = createHmac('sha256', apiKey).update(body).digest('base64url');
  const left = Buffer.from(signature), right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
}

// A local or Combat Training match has no lobby on the match service. The web
// process signs the match id and the clock; the browser only supplies bounded scores.
export function issueProgressionTicket(account, { mode, map } = {}, { apiKey, now = () => Date.now() } = {}) {
  if (!apiKey || !account?.verified || !/^[0-9a-f-]{36}$/i.test(account.linkId || '') || !MODES.has(mode)) return null;
  const matchId = randomUUID(), iat = Math.floor(now() / 1000);
  const payload = { v: 1, purpose: 'progression', linkId: account.linkId, matchId, mode, map: String(map ?? '').slice(0, 64), iat, exp: iat + TICKET_SECONDS };
  return { matchId, token: sign(payload, apiKey) };
}

export function verifiedTicketResult(account, matchId, token, result = {}, { apiKey, now = () => Date.now() } = {}) {
  if (!apiKey || !account?.verified || account.linkId !== undefined && !/^[0-9a-f-]{36}$/i.test(account.linkId || '')) return null;
  if (result?.ranked === true || result?.competitive === true || result?.completed !== true || result?.assisted === true) return null;
  const payload = read(token, apiKey);
  const at = Math.floor(now() / 1000);
  if (!payload || payload.v !== 1 || payload.purpose !== 'progression' || payload.linkId !== account.linkId || payload.matchId !== matchId || !MODES.has(payload.mode)) return null;
  if (!Number.isInteger(payload.iat) || !Number.isInteger(payload.exp) || at < payload.iat || at > payload.exp) return null;
  const duration = at - payload.iat;
  if (duration < 10) return null;
  const bounds = durationBounds(duration);
  const killCap = bounds.kills;
  const kills = integer(result.kills, killCap), deaths = integer(result.deaths, killCap), headshots = Math.min(kills, integer(result.headshots, killCap));
  const assists = integer(result.assists, killCap), objectives = integer(result.objectives, Math.min(200, duration)), rounds = integer(result.rounds, bounds.rounds);
  const streakXp = integer(result.killstreakXp, 2000);
  const outcome = ['victory', 'defeat', 'draw'].includes(result.outcome) ? result.outcome : 'defeat';
  const rate = payload.mode === 'multiplayer' || payload.mode === 'tdm' || payload.mode === 'ffa' ? 50 : 10;
  const xp = Math.min(bounds.xp, kills * rate + headshots * 10 + assists * (rate === 50 ? 50 : 25) + objectives * 150 + rounds * 100 + streakXp + (kills || rounds || objectives ? outcome === 'victory' ? 200 : 100 : 0));
  return {
    link_id: account.linkId, match_id: payload.matchId, mode: payload.mode, map: payload.map || '',
    result: outcome === 'victory' ? 'win' : outcome === 'draw' ? 'draw' : 'loss',
    score: integer(result.score, 1e9), kills, deaths, assists, headshots, objectives, rounds, killstreak_xp: streakXp,
    weapon_kills: boundedWeaponKills(result.weaponKills, kills), xp, duration_seconds: duration,
    played_at: new Date(now()).toISOString(), training: true,
  };
}

export function boundedWeaponKills(value, kills) {
  const out = {};
  if (!value || typeof value !== 'object') return out;
  let left = kills;
  for (const [id, count] of Object.entries(value)) {
    if (!/^[a-z0-9_]{1,48}$/.test(id)) continue;
    const taken = integer(count, left);
    if (!taken) continue;
    out[id] = taken; left -= taken;
    if (!left) break;
  }
  return out;
}

// One open Combat Training ticket per account on this web process.
export function createProgressionTickets({ apiKey, now = () => Date.now(), maxOpen = 10000 } = {}) {
  const open = new Map();
  return {
    issue(account, input) {
      const issued = issueProgressionTicket(account, input, { apiKey, now });
      if (!issued) return null;
      const at = Math.floor(now() / 1000);
      for (const [linkId, current] of open) if (at > current.exp) open.delete(linkId);
      if (open.size >= maxOpen && !open.has(account.linkId)) open.delete(open.keys().next().value);
      open.set(account.linkId, { matchId: issued.matchId, exp: at + TICKET_SECONDS });
      return issued;
    },
    consume(account, matchId, token, result) {
      const current = open.get(account?.linkId);
      if (!current || current.matchId !== matchId) return null;
      const match = verifiedTicketResult(account, matchId, token, result, { apiKey, now });
      if (!match) return null;
      open.delete(account.linkId);
      return match;
    },
  };
}
