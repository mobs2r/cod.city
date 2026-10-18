import { awardFromServerSim } from '../progression-ticket.mjs';

// Built from a dedicated receipt in the simulation process. Objectives and
// assists are not on that receipt, so they are omitted and award nothing.
// TDM and FFA do not record a completed-round counter; only zombies do.
export function awardsFromDedicatedResult(result, now = () => Date.now()) {
  if (!result || result.authority !== 'dedicated' || result.eligible !== true || !Array.isArray(result.players)) return [];
  const awards = [];
  for (const player of result.players) {
    if (!player || typeof player !== 'object') continue;
    const stats = {};
    if (Number.isFinite(player.kills)) stats.kills = player.kills;
    if (Number.isFinite(player.deaths)) stats.deaths = player.deaths;
    if (Number.isFinite(player.headshots)) stats.headshots = player.headshots;
    if (result.mode === 'zombies' && Number.isFinite(result.completedRounds)) stats.rounds = result.completedRounds;
    const award = awardFromServerSim({ verified: true, linkId: player.accountId }, {
      authoritative: true,
      matchId: result.matchId,
      mode: result.mode,
      map: result.mapId,
      durationSeconds: result.durationSeconds,
      outcome: outcomeFor(result, player),
      stats,
    }, now);
    if (award) awards.push(award);
  }
  return awards;
}

function outcomeFor(result, player) {
  const winner = result.winner;
  if (winner == null) return null;
  if (winner === 'draw') return 'draw';
  if (result.mode === 'ffa') return winner === player.id ? 'victory' : 'defeat';
  if (winner === player.team) return 'victory';
  if (winner === 0 || winner === 1) return 'defeat';
  return null;
}
