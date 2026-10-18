// Device-local history. Never treat this editable save as a competitive ledger.
export const STAT_MODES = Object.freeze(['zombies', 'campaign', 'survival', 'director', 'multiplayer']);
export const ACTIVITY_STATS = Object.freeze(['sodasDrank', 'pillsPopped', 'powerupsCollected', 'mysteryBoxGambles', 'doorsOpened', 'weaponsUpgraded', 'wallBuys', 'powerSwitches']);
const totals = ['matches', 'kills', 'deaths', 'assists', 'objectives', 'wins', 'headshots', 'seconds', 'rounds', ...ACTIVITY_STATS];
export const statCount = value => Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 1_000_000_000) : 0;
export const statMode = mode => mode === 'coop' ? 'campaign' : mode;
export function purchaseStat(result) {
  if (!result?.bought) return null;
  return ({ perk: 'sodasDrank', box: 'mysteryBoxGambles', door: 'doorsOpened', pap: 'weaponsUpgraded', weapon: 'wallBuys', power: 'powerSwitches' })[result.kind] ?? null;
}
export function normalizePlayerStats(value = {}) {
  const counters = input => Object.fromEntries(totals.map(key => [key, statCount(input?.[key])]));
  return { ...counters(value), byMode: Object.fromEntries(STAT_MODES.map(mode => [mode, {
    ...counters(value?.byMode?.[mode]), highestRound: statCount(value?.byMode?.[mode]?.highestRound),
  }])) };
}
export function normalizeZombieRecords(value) {
  if (!Array.isArray(value)) return [];
  const ids = new Set();
  return value.slice(0, 1000).filter(row => {
    if (!row || !/^[a-z0-9-]{8,80}$/i.test(row.id ?? '') || ids.has(row.id) || !statCount(row.rounds)) return false;
    ids.add(row.id); return true;
  }).map(row => ({
    id: row.id, map: String(row.map ?? '').slice(0, 64), name: String(row.name ?? 'Player').slice(0, 24),
    partySize: Math.max(1, Math.min(4, statCount(row.partySize))),
    rounds: Math.min(1000, statCount(row.rounds)), reached: Math.min(1001, statCount(row.reached)),
    kills: statCount(row.kills), seconds: statCount(row.seconds),
  })).sort((a, b) => b.rounds - a.rounds || b.kills - a.kills || a.seconds - b.seconds || a.id.localeCompare(b.id)).slice(0, 100);
}
export function zombieRecordRows(value) {
  // Separate maps and party sizes: a solo run must not compete with a four-player run.
  return normalizeZombieRecords(value).sort((a, b) => a.map.localeCompare(b.map) || a.partySize - b.partySize || b.rounds - a.rounds || b.kills - a.kills || a.seconds - b.seconds || a.id.localeCompare(b.id));
}
export function playerStatRows(profile = {}) {
  const stats = normalizePlayerStats(profile.stats ?? profile), m = stats.byMode;
  return [
    ['Matches', stats.matches], ['Wins', stats.wins], ['Kills', stats.kills], ['Deaths', stats.deaths],
    ['Assists', stats.assists], ['Objectives', stats.objectives], ['Headshots', stats.headshots], ['Time Played', Math.floor(stats.seconds / 3600) + 'h ' + Math.floor(stats.seconds / 60) % 60 + 'm'],
    ['Zombie Kills', m.zombies.kills], ['Highest Round', m.zombies.highestRound],
    ['Zombie Rounds Survived', m.zombies.rounds], ['Sodas Drank', stats.sodasDrank], ['Pills Popped', stats.pillsPopped],
    ['Power-Ups Collected', stats.powerupsCollected], ['Mystery Box Gambles', stats.mysteryBoxGambles],
    ['Doors Opened', stats.doorsOpened], ['Weapons Upgraded', stats.weaponsUpgraded],
    ['Wall Buys', stats.wallBuys], ['Power Switches', stats.powerSwitches],
    ['Campaign Kills', m.campaign.kills], ['Campaign Victories', m.campaign.wins],
    ['Survival Kills', m.survival.kills], ['Highest Survival Round', m.survival.highestRound],
    ['Director Kills', m.director.kills], ['Director Wins', m.director.wins],
    ['Multiplayer Kills', m.multiplayer.kills], ['Multiplayer Deaths', m.multiplayer.deaths],
    ['Multiplayer Wins', m.multiplayer.wins],
    ['Multiplayer KDR', (m.multiplayer.kills / Math.max(1, m.multiplayer.deaths)).toFixed(2)],
    // A shared XP level isn't a skill rating. There is no trusted ranked ledger yet.
    ['Multiplayer Rank', 'Unranked'],
  ];
}
