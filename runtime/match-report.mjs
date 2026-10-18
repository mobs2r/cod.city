import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto';

// Ed25519 match report v1. Omerta computes XP. This body has no xp field.
// The private key stays on the match server. It is never a request header.
// https://github.com/mobs2r/cod.city — canonical string is the contract.

export const MATCH_REPORT_PATH = '/api/integrations/codcity/match-reports';
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function matchReportCanonical({ method = 'POST', path = MATCH_REPORT_PATH, timestamp, nonce, keyId, body } = {}) {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const hash = createHash('sha256').update(raw).digest('hex');
  return [
    'codcity-match-report-v1',
    method,
    path,
    String(timestamp),
    String(nonce),
    String(keyId),
    hash,
  ].join('\n');
}

// pkcs8Base64 is CODCITY_MATCH_SIGNING_KEY. keyId is `<server>:<kid>`.
export function signMatchReport(pkcs8Base64, { keyId, body, now = Date.now(), nonce = randomBytes(16).toString('base64url') } = {}) {
  if (!pkcs8Base64 || !keyId) throw Error('Match report signing key is not set.');
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const timestamp = String(Math.floor(now / 1000));
  const material = matchReportCanonical({ timestamp, nonce, keyId, body: raw });
  const key = createPrivateKey({ key: Buffer.from(pkcs8Base64, 'base64'), format: 'der', type: 'pkcs8' });
  const signature = sign(null, Buffer.from(material), key).toString('base64url');
  return {
    body: raw,
    headers: {
      'content-type': 'application/json',
      'x-codcity-key-id': keyId,
      'x-codcity-timestamp': timestamp,
      'x-codcity-nonce': nonce,
      'x-codcity-signature': signature,
    },
  };
}

export function ed25519PublicKey(raw) {
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'base64');
  if (bytes.length !== 32) return null;
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, bytes]), format: 'der', type: 'spki' });
}

// Verifies the four headers against the raw body. A miss does not touch tickets.
export function verifyMatchReport(publicKeys, headers, body) {
  const keyId = headers?.['x-codcity-key-id'];
  const nonce = headers?.['x-codcity-nonce'];
  const timestamp = headers?.['x-codcity-timestamp'];
  const signature = headers?.['x-codcity-signature'];
  if (typeof keyId !== 'string' || typeof timestamp !== 'string' || typeof nonce !== 'string' || typeof signature !== 'string') return false;
  if (!/^[A-Za-z0-9_-]{22,43}$/.test(nonce)) return false;
  const raw = publicKeys?.get?.(keyId);
  const key = raw ? ed25519PublicKey(raw) : null;
  if (!key) return false;
  const rawBody = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const canonical = matchReportCanonical({ timestamp, nonce, keyId, body: rawBody });
  try { return verify(null, Buffer.from(canonical), key, Buffer.from(signature, 'base64url')); }
  catch { return false; }
}

export function rosterWithinLimit(players) {
  return Array.isArray(players) && players.length >= 1 && players.length <= 10;
}

function counted(value) {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : null;
}

function playerResult(result, player) {
  const winner = result.winner;
  if (result.mode === 'zombies' || result.mode === 'coop' || result.mode === 'survival' || winner == null) return 'completed';
  if (winner === 'draw') return 'draw';
  if (result.mode === 'ffa') return winner === player.id ? 'win' : 'loss';
  if (winner === player.team) return 'win';
  if (winner === 0 || winner === 1) return 'loss';
  return 'completed';
}

// FFA rules.winner is the sim's internal player id. Omerta needs that player's link_id.
function reportWinner(result) {
  const winner = result.winner ?? null;
  if (result.mode !== 'ffa' || winner == null || winner === 'draw') return winner;
  const player = result.players.find(item => item.id === winner);
  const linkId = String(player?.accountId || '').toLowerCase();
  return UUID.test(linkId) ? linkId : undefined;
}

// One report for the whole roster. Counters the sim did not measure are
// omitted. training, bot fill, and ineligible matches are not reported.
export function matchReportFromDedicated(result, { server } = {}) {
  if (!result || result.authority !== 'dedicated' || result.eligible !== true || result.training === true) return null;
  if (!UUID.test(result.matchId || '') || !rosterWithinLimit(result.players)) return null;
  const winner = reportWinner(result);
  if (winner === undefined) return null;
  if (typeof server !== 'string' || !server) return null;
  const started = Number(result.startedAt);
  const duration = Number(result.durationSeconds);
  if (!Number.isFinite(started) || !Number.isFinite(duration) || duration < 0) return null;
  const seconds = Math.floor(duration);
  const players = [];
  const seen = new Set();
  for (const player of result.players) {
    const linkId = String(player?.accountId || '').toLowerCase();
    if (!UUID.test(linkId) || seen.has(linkId)) return null;
    seen.add(linkId);
    const row = { link_id: linkId, result: playerResult(result, player) };
    if (player.team === 0 || player.team === 1) row.team = player.team;
    const kills = counted(player.kills);
    const deaths = counted(player.deaths);
    const headshots = counted(player.headshots);
    if (kills != null) row.kills = kills;
    if (deaths != null) row.deaths = deaths;
    if (headshots != null) row.headshots = headshots;
    players.push(row);
  }
  const report = {
    v: 1,
    server,
    match_id: result.matchId,
    authority: 'dedicated',
    eligible: true,
    training: false,
    bot_fill: false,
    mode: result.mode,
    map: result.mapId,
    started_at: new Date(started).toISOString(),
    ended_at: new Date(started + seconds * 1000).toISOString(),
    duration_seconds: seconds,
    completed_rounds: result.mode === 'zombies' && Number.isFinite(result.completedRounds) ? Math.floor(result.completedRounds) : null,
    winner,
    players,
  };
  return report;
}
