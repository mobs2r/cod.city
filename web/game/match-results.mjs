import { normalizeProfile, rankForXP } from '../profile.mjs';

// cod.city's shared preview progression, not retail XP tables or an Illicit ledger.
const modes = new Set(['zombies', 'survival', 'multiplayer', 'coop']);
const count = (value, max = 100000) => Number.isFinite(value) ? Math.min(max, Math.max(0, Math.floor(value))) : 0;
export function multiplayerOutcome(rules, id) {
  if (rules?.winner === 'draw') return 'draw';
  const player = rules?.players.get(id);
  if (!player || rules?.phase !== 'ended') return 'defeat';
  const side = rules.definition.id === 'infected' ? (player.infected ? 'infected' : 'survivors') : rules.definition.teams ? player.team : id;
  return rules.winner === side ? 'victory' : 'defeat';
}
export function normalizeMatchResult(value) {
  if (!value || !modes.has(value.mode) || !/^[a-z0-9-]{8,80}$/i.test(value.id ?? '')) throw Error('Invalid match result');
  const kills = count(value.kills), headshots = Math.min(kills, count(value.headshots));
  return { id: value.id, mode: value.mode, map: String(value.map ?? '').slice(0, 64), outcome: ['victory', 'defeat', 'draw'].includes(value.outcome) ? value.outcome : 'defeat',
    kills, headshots, deaths: count(value.deaths), rounds: count(value.rounds, 1000), reached: count(value.reached, 1001), seconds: count(value.seconds, 86400),
    completed: value.completed === true, assisted: value.assisted === true };
}
export function matchXP(value) {
  const r = normalizeMatchResult(value), eligible = r.completed && !r.assisted && r.seconds >= 10;
  const rows = [
    { label: 'Combat', xp: r.kills * (r.mode === 'multiplayer' ? 50 : 10) },
    { label: 'Headshots', xp: r.headshots * 10 },
    { label: 'Rounds completed', xp: r.rounds * 100 },
    { label: 'Match bonus', xp: r.kills || r.rounds ? (r.outcome === 'victory' ? 200 : 100) : 0 },
  ].map(row => ({ ...row, xp: eligible ? row.xp : 0 }));
  return { rows, total: rows.reduce((sum, row) => sum + row.xp, 0), eligible };
}
export function settleMatch(profile, value) {
  const result = normalizeMatchResult(value), next = normalizeProfile(profile), reward = matchXP(result);
  const before = rankForXP(next.xp), duplicate = next.settledMatches.includes(result.id);
  const awarded = !duplicate && reward.eligible;
  if (!duplicate && result.completed) {
    next.settledMatches = [...next.settledMatches, result.id].slice(-128);
    next.stats.matches++;
    next.stats.kills += result.kills; next.stats.deaths += result.deaths;
    if (result.outcome === 'victory') next.stats.wins++;
    next.xp += awarded ? reward.total : 0;
  }
  const saved = normalizeProfile(next);
  return { profile: saved, receipt: { before, after: rankForXP(saved.xp), gained: Math.max(0, saved.xp - before.xp),
    rows: reward.rows, duplicate, assisted: result.assisted, local: true } };
}
export function createMatchRecorder({ mode, map, assisted = false, id = crypto.randomUUID() }) {
  let seconds = 0, kills = 0, headshots = 0, deaths = 0, rounds = 0, finished = null;
  return {
    tick(dt) { if (!finished && Number.isFinite(dt) && dt > 0) seconds += Math.min(dt, .1); },
    kill(hit = {}) { if (finished) return; kills++; if (hit.hitLocation === 'head' || hit.hitLocation === 'helmet') headshots++; },
    down() { if (!finished) deaths++; },
    round(n) { if (!finished) rounds = Math.max(rounds, count(n, 1000)); },
    finish({ reached = rounds, outcome = 'defeat', player = null } = {}) {
      return finished ??= Object.freeze(normalizeMatchResult({ id, mode, map, assisted, completed: true, seconds, rounds, reached, outcome,
        kills: player?.kills ?? kills, headshots, deaths: player?.deaths ?? deaths }));
    },
  };
}
