import { SOURCES } from './model.mjs';
import { normalizeNameStyle } from './game/match-presentation.mjs';
import { CUSTOMIZATION_LEVEL } from './player-unlocks.mjs';
import { normalizePlayerStats, normalizeZombieRecords } from './player-stats.mjs';
import { grenadeChoice } from './game/class-grenades.mjs';
import { normalizeStreakLoadout } from './game/killstreaks.mjs';
export { STREAK_CHOICES as CLASS_STREAKS, streakLabel } from './game/killstreaks.mjs';

export const PROFILE_KEY = 'cod.city.profile.v1';
export const CLASS_COUNT = 5;
// Selection catalogue only. Entries aren't claims of fully ported weapons.
export const CLASS_WEAPONS = Object.freeze([
  { id: 'm1911_zm', name: 'M1911', kind: 'pistol' },
  { id: 'mp5k_zm', name: 'MP5K', kind: 'smg' },
  { id: 'mp40_zm', name: 'MP40', kind: 'smg' },
  { id: 'ak47_zm', name: 'AK-47', kind: 'rifle' },
  { id: 'm14_zm', name: 'M14', kind: 'rifle' },
  { id: 'm16_zm', name: 'M16', kind: 'rifle' },
  { id: 'ak74u_zm', name: 'AK74u', kind: 'smg' },
  { id: 'aug_acog_zm', name: 'AUG', kind: 'rifle' },
  { id: 'cz75dw_zm', name: 'CZ75 Dual Wield', kind: 'pistol' },
  { id: 'famas_zm', name: 'FAMAS', kind: 'rifle' },
  { id: 'g11_lps_zm', name: 'G11', kind: 'rifle' },
  { id: 'galil_zm', name: 'Galil', kind: 'rifle' },
  { id: 'commando_zm', name: 'Commando', kind: 'rifle' },
  { id: 'hk21_zm', name: 'HK21', kind: 'lmg' },
  { id: 'hs10_zm', name: 'HS10', kind: 'shotgun' },
  { id: 'ithaca_zm', name: 'Stakeout', kind: 'shotgun' },
  { id: 'knife_ballistic_zm', name: 'Ballistic Knife', kind: 'special' },
  { id: 'mpl_zm', name: 'MPL', kind: 'smg' },
  { id: 'pm63_zm', name: 'PM63', kind: 'smg' },
  { id: 'rottweil72_zm', name: 'Olympia', kind: 'shotgun' },
  { id: 'spas_zm', name: 'SPAS-12', kind: 'shotgun' },
  { id: 'ray_gun_zm', name: 'Ray Gun', kind: 'wonder' },
  { id: 'thundergun_zm', name: 'Thunder Gun', kind: 'wonder' },
]);
export const MAX_RANK = 40;
const ids = new Set(CLASS_WEAPONS.map(weapon => weapon.id));
const safeText = (value, fallback, limit) => typeof value === 'string' && value.trim() ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, limit) || fallback : fallback;
const count = value => Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 1_000_000_000) : 0;

export function defaultClass(index = 0) {
  return { id: `class-${index + 1}`, name: `Custom ${index + 1}`, primary: 'mp5k_zm', secondary: 'm1911_zm', lethal: 'frag', tactical: 'concussion', streaks: normalizeStreakLoadout(null) };
}

function listIds(value) {
  return Array.isArray(value) ? [...new Set(value.filter(id => typeof id === 'string' && /^[a-z0-9_-]{1,64}$/.test(id)))].slice(0, 64) : [];
}
function normalizeCareer(value) {
  const weapons = {};
  if (value?.weapons && typeof value.weapons === 'object') {
    for (const [id, row] of Object.entries(value.weapons)) {
      if (!/^[a-z0-9_]{1,48}$/.test(id)) continue;
      weapons[id] = { xp: count(row?.xp), kills: count(row?.kills) };
    }
  }
  const challenges = {};
  if (value?.challenges && typeof value.challenges === 'object') {
    for (const [id, progress] of Object.entries(value.challenges)) {
      if (!/^[a-z0-9-]{1,40}$/.test(id)) continue;
      challenges[id] = count(progress);
    }
  }
  return { weapons, challenges, bestStreak: count(value?.bestStreak), unlocks: {
    cards: listIds(value?.unlocks?.cards), emblems: listIds(value?.unlocks?.emblems),
    camos: listIds(value?.unlocks?.camos), attachments: listIds(value?.unlocks?.attachments),
  } };
}

export function enterLocalPrestige(value) {
  const profile = normalizeProfile(value);
  if (rankForXP(profile.xp).level < MAX_RANK || profile.prestige >= 15) return profile;
  profile.prestige += 1; profile.xp = 0;
  return normalizeProfile(profile);
}

export function normalizeProfile(value) {
  const classes = Array.from({ length: CLASS_COUNT }, (_, index) => {
    const entry = value?.classes?.[index];
    return { ...defaultClass(index), name: safeText(entry?.name, `Custom ${index + 1}`, 24),
      primary: ids.has(entry?.primary) ? entry.primary : 'mp5k_zm',
      secondary: ids.has(entry?.secondary) ? entry.secondary : 'm1911_zm',
      lethal: grenadeChoice('lethal', entry?.lethal).id,
      tactical: grenadeChoice('tactical', entry?.tactical).id,
      streaks: normalizeStreakLoadout(entry?.streaks) };
  });
  return { schema: 1, name: safeText(value?.name, 'Player', 20), nameStyle:normalizeNameStyle(value?.nameStyle??value),
    clan: typeof value?.clan === 'string' ? value.clan.replace(/[^a-z0-9]/gi, '').slice(0, 4) : '', xp: count(value?.xp),
    prestige: Math.min(15, count(value?.prestige)),
    career: normalizeCareer(value?.career),
    stats: normalizePlayerStats(value?.stats),
    zombieRecords: normalizeZombieRecords(value?.zombieRecords),
    settledMatches: Array.isArray(value?.settledMatches) ? [...new Set(value.settledMatches.filter(id => typeof id === 'string' && /^[a-z0-9-]{8,80}$/i.test(id)))].slice(-128) : [],
    selectedClass: Number.isInteger(value?.selectedClass) && value.selectedClass >= 0 && value.selectedClass < CLASS_COUNT ? value.selectedClass : 0,
    classes, discs: SOURCES.filter(source => value?.discs?.some(disc => disc.source === source.discId && disc.status === 'recognized-header')).map(source => ({ source: source.discId, status: 'recognized-header' })) };
}

// Server progression, not a retail XP table. Leaving a level costs
// min(5000, 1000 + 250 * (level - 1)) XP. Rank 40 starts at 161,000 XP.
export function xpToNext(level) {
  const current = Number.isSafeInteger(level) && level >= 1 ? level : 1;
  if (current >= MAX_RANK) return 0;
  return Math.min(5000, 1000 + 250 * (current - 1));
}
export function levelForXp(xp) {
  const total = count(xp);
  let level = 1, spent = 0;
  while (level < MAX_RANK) {
    const need = xpToNext(level);
    if (total < spent + need) break;
    spent += need;
    level += 1;
  }
  const need = xpToNext(level);
  return { level, xp: total, next: level >= MAX_RANK ? null : spent + need, progress: level >= MAX_RANK ? 1 : (total - spent) / need };
}
export function rankForXP(xp) {
  const rank = levelForXp(xp);
  return { level: rank.level, xp: rank.xp, next: rank.next, progress: rank.progress };
}

export function loadoutForMode(profile, mode, level = rankForXP(profile?.xp).level) {
  if (!['multiplayer', 'coop', 'zombies', 'survival'].includes(mode)) throw new Error('Unknown game mode.');
  if (mode === 'zombies' || mode === 'survival') return null;
  const normalized = normalizeProfile(profile);
  if (!Number.isSafeInteger(level) || level < CUSTOMIZATION_LEVEL) return { ...defaultClass(), name: 'Rookie', id: 'rookie' };
  return { ...normalized.classes[normalized.selectedClass] };
}

export function saveProfile(storage, profile) {
  const normalized = normalizeProfile(profile);
  // Never retain a File, ROM bytes, file path or an ownership claim.
  storage.setItem(PROFILE_KEY, JSON.stringify(normalized));
  return normalized;
}

export function readProfile(storage) {
  try { return normalizeProfile(JSON.parse(storage.getItem(PROFILE_KEY))); }
  catch { return normalizeProfile(null); }
}
