// Account XP is awarded only from a match worker's own simulation.
// Local play, Combat Training, and bot lobbies run in the browser. This
// process cannot verify their kills, rounds, or objectives, so the
// progression-ticket path does not award account XP. Do not turn it back
// on by trusting a browser result. A sim calls awardFromServerSim with the
// counters it measured and submits that through the signed worker report.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const ROUND_SECONDS = 15;
export const XP_PER_SECOND = 8;
export const MATCH_XP_CAP = 2500;
export const STAT_CAP = 500;

export function durationBounds(duration) {
  const seconds = Math.max(0, Math.floor(Number(duration) || 0));
  return {
    rounds: Math.min(1000, Math.floor(seconds / ROUND_SECONDS)),
    xp: Math.min(MATCH_XP_CAP, seconds * XP_PER_SECOND),
    kills: Math.min(STAT_CAP, seconds * 2 + 20),
  };
}

function measured(stats, name, max) {
  if (!stats || !Object.hasOwn(stats, name) || !Number.isFinite(stats[name])) return 0;
  return Math.max(0, Math.min(max, Math.floor(stats[name])));
}

// sim.stats may only contain counters the simulation measured. A missing
// counter stays 0 and adds no XP. Duration caps the total; it is not itself
// an XP grant. training and local matches are refused.
export function awardFromServerSim(account, sim = {}, now = () => Date.now()) {
  if (!account?.verified || !UUID.test(account.linkId || '') || sim?.authoritative !== true) return null;
  if (sim.training === true || sim.local === true) return null;
  if (!UUID.test(sim.matchId || '')) return null;
  const duration = Number(sim.durationSeconds);
  if (!Number.isFinite(duration) || duration < 10 || duration > 86400) return null;
  const seconds = Math.floor(duration);
  const bounds = durationBounds(seconds);
  const stats = sim.stats && typeof sim.stats === 'object' ? sim.stats : {};
  const kills = measured(stats, 'kills', bounds.kills);
  const deaths = measured(stats, 'deaths', bounds.kills);
  const headshots = Math.min(kills, measured(stats, 'headshots', bounds.kills));
  const assists = measured(stats, 'assists', bounds.kills);
  const objectives = measured(stats, 'objectives', Math.min(200, seconds));
  const rounds = measured(stats, 'rounds', bounds.rounds);
  const mode = typeof sim.mode === 'string' ? sim.mode : '';
  const rate = mode === 'tdm' || mode === 'ffa' ? 50 : 10;
  const outcome = sim.outcome === 'victory' || sim.outcome === 'defeat' || sim.outcome === 'draw' ? sim.outcome : null;
  const bonus = (kills || rounds || objectives) && outcome ? (outcome === 'victory' ? 200 : 100) : 0;
  const xp = Math.min(bounds.xp, kills * rate + headshots * 10 + assists * (rate === 50 ? 50 : 25) + objectives * 150 + rounds * 100 + bonus);
  return {
    link_id: account.linkId,
    match_id: sim.matchId,
    mode,
    map: String(sim.map ?? '').slice(0, 64),
    result: outcome === 'victory' ? 'win' : outcome === 'draw' ? 'draw' : 'loss',
    score: measured(stats, 'score', 1e9),
    kills, deaths, assists, headshots, objectives, rounds,
    killstreak_xp: 0,
    weapon_kills: {},
    xp,
    duration_seconds: seconds,
    played_at: new Date(now()).toISOString(),
    training: false,
  };
}

// Kept so older callers fail closed. These functions do not sign a ticket
// and do not read a browser score.
export function issueProgressionTicket() {
  return null;
}

export function verifiedTicketResult() {
  return null;
}

export function createProgressionTickets() {
  return {
    issue() { return null; },
    consume() { return null; },
  };
}
