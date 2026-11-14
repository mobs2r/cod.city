import { canonicalWeaponId, weaponDisplayName } from './game/armory-catalog.mjs';
import { readCvars } from './game/client-cvars.mjs';

export const DEFAULT_MAP = Object.freeze({ id: 'SC7E52:mp_firingrange', mapId: 'mp_firingrange', name: 'Firing Range' });
export const DEFAULT_WEAPON = Object.freeze({ id: 'mp5k_zm', name: 'MP5K' });
const SMG_TIE = new Set(['mp40', 'mpl', 'pm63', 'ak74u']);

const norm = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function samePlace(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  return a.length >= 6 && b.length >= 6 && (a.endsWith(b) || b.endsWith(a));
}

export function editDistance(a, b) {
  const left = String(a), right = String(b);
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= right.length; j++) {
      const saved = row[j];
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      row[j] = Math.min(prev + cost, row[j] + 1, row[j - 1] + 1);
      prev = saved;
    }
  }
  return row[right.length];
}

function count(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function mapKey(map) {
  return { id: norm(map?.id), mapId: norm(map?.mapId), name: norm(map?.name) };
}

function matchesMap(map, key) {
  const n = norm(key);
  const place = mapKey(map);
  return samePlace(place.id, n) || samePlace(place.mapId, n) || samePlace(place.name, n);
}

function firingScore(map) {
  const place = mapKey(map);
  const id = place.mapId || place.id;
  const name = place.name;
  if (id === 'mpfiringrange' || id.endsWith('mpfiringrange')) return 0;
  if (id.includes('firingrange') || name.includes('firingrange')) return 1;
  if ((id.includes('firing') && id.includes('range')) || (name.includes('firing') && name.includes('range'))) return 2;
  if (name === 'range' || id === 'range') return 3;
  return 10 + editDistance(id || name, 'mpfiringrange');
}

function favoriteMapKey(profile) {
  const totals = new Map();
  const add = (key, plays, seconds) => {
    const name = String(key ?? '').trim();
    if (!name || (plays <= 0 && seconds <= 0)) return;
    const prev = totals.get(name) ?? { plays: 0, seconds: 0 };
    prev.plays += plays;
    prev.seconds += seconds;
    totals.set(name, prev);
  };
  const maps = profile?.career?.maps;
  if (maps && typeof maps === 'object' && !Array.isArray(maps)) {
    for (const [id, row] of Object.entries(maps)) {
      if (row && typeof row === 'object') add(id, count(row.matches ?? row.plays ?? row.count), count(row.seconds));
      else add(id, count(row), 0);
    }
  }
  for (const row of Array.isArray(profile?.zombieRecords) ? profile.zombieRecords : []) add(row?.map, 1, count(row?.seconds));
  let best = null;
  for (const [key, row] of totals) {
    if (!best || row.plays > best.plays || (row.plays === best.plays && row.seconds > best.seconds)) best = { key, ...row };
  }
  return best;
}

function pickMap(maps, profile, notes) {
  const list = Array.isArray(maps) ? maps.filter(map => map && (map.id || map.mapId || map.name)) : [];
  const favorite = favoriteMapKey(profile);
  if (favorite && list.length) {
    const found = list.find(map => matchesMap(map, favorite.key));
    if (found) return { map: found, source: 'stats' };
    notes.push('Most played map ' + favorite.key + ' is not in the loaded maps.');
  }
  if (!list.length) return { map: DEFAULT_MAP, source: 'default' };
  let best = list[0], bestScore = firingScore(list[0]);
  for (const map of list.slice(1)) {
    const score = firingScore(map);
    if (score < bestScore) { best = map; bestScore = score; }
  }
  if (bestScore === 0) return { map: best, source: favorite ? 'fallback' : 'default' };
  notes.push('Firing Range is not in the loaded maps. Showing ' + (best.name || best.mapId || best.id) + '.');
  return { map: best, source: 'fallback' };
}

function weaponRow(id, row) {
  return { id, kills: count(row?.kills), xp: count(row?.xp) };
}

function favoriteWeaponId(profile) {
  const table = profile?.career?.weapons;
  if (!table || typeof table !== 'object') return null;
  const rows = Object.entries(table).map(([id, row]) => weaponRow(id, row)).filter(row => row.kills > 0 || row.xp > 0);
  if (!rows.length) return null;
  const anyKills = rows.some(row => row.kills > 0);
  rows.sort((a, b) => (anyKills ? b.kills - a.kills : b.xp - a.xp) || b.xp - a.xp || a.id.localeCompare(b.id));
  return { id: rows[0].id, source: anyKills ? 'kills' : 'used' };
}

function weaponName(entry) {
  return entry?.name || weaponDisplayName(entry);
}

function pickWeapon(weapons, favorite, notes, weaponsKnown) {
  const list = Array.isArray(weapons) ? weapons.filter(entry => entry?.id) : [];
  const canon = id => { try { return canonicalWeaponId({ id }); } catch { return norm(id); } };
  if (favorite && list.length) {
    const exact = list.find(entry => entry.id === favorite.id) || list.find(entry => canon(entry.id) === canon(favorite.id));
    if (exact) return { weapon: { id: exact.id, name: weaponName(exact) }, source: favorite.source };
    notes.push('Saved weapon ' + favorite.id + ' is not in the loaded weapons.');
  }
  const mp5 = list.find(entry => canon(entry.id) === 'mp5k' || /mp5k/i.test(entry.id));
  if (mp5) return { weapon: { id: mp5.id, name: weaponName(mp5) }, source: favorite ? 'fallback' : 'default' };
  if (!list.length) {
    if (weaponsKnown) notes.push('MP5K is not in the loaded weapons. No weapon catalog is loaded.');
    return { weapon: DEFAULT_WEAPON, source: 'default' };
  }
  let best = list[0], bestScore = Infinity;
  for (const entry of list) {
    const key = canon(entry.id);
    const score = editDistance(norm(key), 'mp5k') * 10 + (SMG_TIE.has(key) ? 0 : 3);
    if (score < bestScore) { best = entry; bestScore = score; }
  }
  notes.push('MP5K is not in the loaded weapons. Showing ' + weaponName(best) + '.');
  return { weapon: { id: best.id, name: weaponName(best) }, source: 'fallback' };
}

export function resolveCustomizeStage({ profile = null, maps = [], weapons = [], weaponsKnown = false } = {}) {
  const notes = [];
  const place = pickMap(maps, profile, notes);
  const gun = pickWeapon(weapons, favoriteWeaponId(profile), notes, weaponsKnown);
  const map = { id: place.map.id, mapId: place.map.mapId || '', name: place.map.name || place.map.mapId || place.map.id };
  return { map, mapSource: place.source, weapon: gun.weapon, weaponSource: gun.source, notes };
}

export function stageCaption(stage) {
  const place = stage?.map?.name || 'Map';
  const gun = stage?.weapon?.name || 'Weapon';
  return [place + ' · ' + gun, ...(stage?.notes ?? [])].filter(Boolean).join(' ');
}

export function customizePreviewBudget({ quality = 1, userAgent = '', reducedMotion = false, surface = 'menu' } = {}) {
  if (Number(quality) <= 0) return { mode: 'still', reason: 'Picture quality is low, so Customize keeps a still image.' };
  if (/\b(wii|nintendo|dolphinbar)\b/i.test(String(userAgent))) return { mode: 'still', reason: 'Wii uses a still image for this preview.' };
  if (surface === 'tile' && reducedMotion) return { mode: 'still', reason: 'Reduced motion keeps this tile still.' };
  return { mode: 'live', reason: '' };
}

export function readCustomizeBudget(storage, surface = 'menu') {
  let quality = 1;
  try { quality = readCvars(storage).r_quality; } catch { quality = 1; }
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
  return customizePreviewBudget({ quality, userAgent: globalThis.navigator?.userAgent ?? '', reducedMotion: reduced, surface });
}
