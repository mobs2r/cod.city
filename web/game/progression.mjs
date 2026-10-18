// cod.city career rules. Account XP still lands in Omerta; this module is the
// shared table for match awards, weapon levels, and playercard challenges.
import { rankForXP, MAX_RANK } from '../profile.mjs';

export const MAX_PRESTIGE = 15;
export const WEAPON_LEVEL_XP = Object.freeze([0, 100, 250, 500, 800, 1200, 1700, 2300, 3000, 4000]);
export const WEAPON_UNLOCKS = Object.freeze([
  { level: 2, type: 'attachment', id: 'reflex', name: 'Reflex' },
  { level: 3, type: 'attachment', id: 'grip', name: 'Grip' },
  { level: 4, type: 'attachment', id: 'suppressor', name: 'Suppressor' },
  { level: 5, type: 'attachment', id: 'extmag', name: 'Extended Mag' },
  { level: 6, type: 'camo', id: 'solid_camo_woodland', name: 'Woodland' },
  { level: 8, type: 'camo', id: 'digital-pattern', name: 'Digital' },
  { level: 10, type: 'camo', id: 'camo_gold', name: 'Gold' },
]);
export const CHALLENGES = Object.freeze([
  { id: 'rookie', name: 'Welcome to the City', stat: 'matches', goal: 1, reward: { type: 'card', id: 'card-rookie', name: 'Rookie Card' } },
  { id: 'headhunter', name: 'Headhunter', stat: 'headshots', goal: 25, reward: { type: 'card', id: 'card-headhunter', name: 'Headhunter' } },
  { id: 'winner', name: 'Victor', stat: 'wins', goal: 5, reward: { type: 'card', id: 'card-victor', name: 'Victor' } },
  { id: 'objective', name: 'Objective Player', stat: 'objectives', goal: 10, reward: { type: 'card', id: 'card-objective', name: 'Objective' } },
  { id: 'slayer', name: 'Slayer', stat: 'kills', goal: 100, reward: { type: 'emblem', id: 'emblem-slayer', name: 'Slayer Emblem' } },
  { id: 'relentless', name: 'Relentless', stat: 'bestStreak', goal: 5, reward: { type: 'emblem', id: 'emblem-relentless', name: 'Relentless' } },
  { id: 'survivor', name: 'Survivor', stat: 'bestZombieRound', goal: 10, reward: { type: 'emblem', id: 'emblem-survivor', name: 'Survivor' } },
]);
const STREAK_BONUS = Object.freeze([[11, 750], [9, 500], [7, 300], [5, 200], [3, 100]]);

export function combatRate(mode) {
  return mode === 'multiplayer' || mode === 'tdm' || mode === 'ffa' ? 50 : 10;
}

export function matchAwardRows(result) {
  const eligible = result.completed === true && result.assisted !== true && result.seconds >= 10;
  const rate = combatRate(result.mode);
  const played = result.kills || result.rounds || result.objectives;
  const rows = [
    { label: 'Combat', xp: result.kills * rate },
    { label: 'Assists', xp: (result.assists || 0) * (rate === 50 ? 50 : 25) },
    { label: 'Headshots', xp: result.headshots * 10 },
    { label: 'Objectives', xp: (result.objectives || 0) * 150 },
    { label: 'Killstreaks', xp: result.killstreakXp || 0 },
    { label: 'Rounds completed', xp: result.rounds * 100 },
    { label: 'Match bonus', xp: played ? (result.outcome === 'victory' ? 200 : 100) : 0 },
  ];
  return rows.map(row => ({ label: row.label, xp: eligible ? row.xp : 0 }));
}

export function awardXP(result) {
  return matchAwardRows(result).reduce((sum, row) => sum + row.xp, 0);
}

export function weaponRank(xp) {
  const total = Number.isFinite(xp) ? Math.max(0, Math.floor(xp)) : 0;
  let level = 1;
  for (let i = 1; i < WEAPON_LEVEL_XP.length; i++) if (total >= WEAPON_LEVEL_XP[i]) level = i + 1;
  const next = level >= WEAPON_LEVEL_XP.length ? null : WEAPON_LEVEL_XP[level];
  const floor = WEAPON_LEVEL_XP[level - 1];
  return { level, xp: total, max: WEAPON_LEVEL_XP.length, next, progress: next == null ? 1 : (total - floor) / (next - floor) };
}

export function streakBonus(streak) {
  return STREAK_BONUS.find(([need]) => streak >= need)?.[1] ?? 0;
}

export function prestigeReady(profile) {
  return rankForXP(profile?.xp).level >= MAX_RANK && (profile?.prestige || 0) < MAX_PRESTIGE;
}

function challengeValue(profile, stat) {
  if (stat === 'bestStreak') return profile.career?.bestStreak || 0;
  if (stat === 'bestZombieRound') return profile.stats?.byMode?.zombies?.highestRound || 0;
  if (stat === 'objectives') return profile.stats?.objectives || 0;
  return profile.stats?.[stat] || 0;
}

export function careerUnlocks(profile) {
  const cards = [], emblems = [], camos = [], attachments = [];
  for (const weaponId of Object.keys(profile.career?.weapons || {})) {
    const level = weaponRank(profile.career.weapons[weaponId].xp).level;
    for (const unlock of WEAPON_UNLOCKS) {
      if (level < unlock.level) continue;
      const bucket = unlock.type === 'camo' ? camos : attachments;
      if (!bucket.includes(unlock.id)) bucket.push(unlock.id);
    }
  }
  for (const challenge of CHALLENGES) {
    if (challengeValue(profile, challenge.stat) < challenge.goal) continue;
    const bucket = challenge.reward.type === 'card' ? cards : emblems;
    if (!bucket.includes(challenge.reward.id)) bucket.push(challenge.reward.id);
  }
  return { cards, emblems, camos, attachments };
}

export function freshUnlocks(before, after) {
  const names = [];
  const prior = new Set([...(before.cards || []), ...(before.emblems || []), ...(before.camos || []), ...(before.attachments || [])]);
  for (const unlock of WEAPON_UNLOCKS) if (!prior.has(unlock.id) && (after.camos.includes(unlock.id) || after.attachments.includes(unlock.id))) names.push(`${unlock.name} unlocked`);
  for (const challenge of CHALLENGES) if (!prior.has(challenge.reward.id) && (after.cards.includes(challenge.reward.id) || after.emblems.includes(challenge.reward.id))) names.push(`${challenge.reward.name} unlocked`);
  return names;
}

export function camoUnlocked(profile, weaponId, finishId) {
  if (!finishId || finishId === 'standard') return true;
  const rule = WEAPON_UNLOCKS.find(unlock => unlock.type === 'camo' && unlock.id === finishId);
  if (!rule) return true;
  return weaponRank(profile?.career?.weapons?.[weaponId]?.xp || 0).level >= rule.level;
}

export function weaponUnlockNotes(profile, weaponId) {
  const level = weaponRank(profile?.career?.weapons?.[weaponId]?.xp || 0).level;
  return WEAPON_UNLOCKS.map(unlock => `${unlock.name} · ${level >= unlock.level ? 'unlocked' : `weapon level ${unlock.level}`}`);
}

export function challengeRows(profile) {
  return CHALLENGES.map(challenge => {
    const value = challengeValue(profile, challenge.stat);
    return { ...challenge, value: Math.min(challenge.goal, value), done: value >= challenge.goal };
  });
}

export function applyMatchCareer(profile, result) {
  const career = profile.career || { weapons: {}, challenges: {}, bestStreak: 0, unlocks: { cards: [], emblems: [], camos: [], attachments: [] } };
  const weapons = { ...career.weapons };
  for (const [id, kills] of Object.entries(result.weaponKills || {})) {
    if (!/^[a-z0-9_]{1,48}$/.test(id) || !kills) continue;
    const previous = weapons[id] || { xp: 0, kills: 0 };
    weapons[id] = { xp: previous.xp + kills * 100, kills: previous.kills + kills };
  }
  const bestStreak = Math.max(career.bestStreak || 0, result.bestStreak || 0);
  const next = { ...profile, career: { ...career, weapons, bestStreak } };
  next.career.unlocks = careerUnlocks(next);
  next.career.challenges = Object.fromEntries(CHALLENGES.map(challenge => [challenge.id, Math.min(challenge.goal, challengeValue(next, challenge.stat))]));
  return next.career;
}
