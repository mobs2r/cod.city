// Recent players, friends, and profile toggles saved on this browser.
// Nothing here is a Steam, Discord, Xbox, or PSN id.

import { encounterMap } from './cache.mjs';
import { CLASS_WEAPONS } from '../profile.mjs';
import { cleanClan, cleanName, cleanText, createPublicId, PUBLIC_ID } from './text.mjs';

export const SOCIAL_KEY = 'cod.city.social.v1';
const WEAPONS = new Set(CLASS_WEAPONS.map(weapon => weapon.id));
const SIDES = new Set(['with', 'against', 'alongside']);

function empty(id = '') {
  return {
    publicId: PUBLIC_ID.test(id) ? id : createPublicId(),
    token: '',
    shareProfile: false,
    sharePresence: false,
    hideOthersEmblems: false,
    commentsOpen: true,
    bio: '',
    favoriteWeapon: '',
    friends: [],
    recent: [],
  };
}

export function readSocial(storage) {
  let raw = null;
  try { raw = JSON.parse(storage?.getItem(SOCIAL_KEY) || 'null'); } catch { raw = null; }
  const hadId = PUBLIC_ID.test(raw?.publicId || '');
  const base = empty(raw?.publicId);
  base.token = typeof raw?.token === 'string' && /^[a-z0-9_-]{20,80}$/i.test(raw.token) ? raw.token : '';
  base.shareProfile = raw?.shareProfile === true;
  base.sharePresence = raw?.sharePresence === true;
  base.hideOthersEmblems = raw?.hideOthersEmblems === true;
  base.commentsOpen = raw?.commentsOpen !== false;
  base.bio = cleanText(raw?.bio, 140);
  base.favoriteWeapon = WEAPONS.has(raw?.favoriteWeapon) ? raw.favoriteWeapon : '';
  base.friends = (Array.isArray(raw?.friends) ? raw.friends : []).map(normalizeFriend).filter(Boolean).slice(0, 48);
  base.recent = (Array.isArray(raw?.recent) ? raw.recent : []).map(normalizeRecent).filter(Boolean).slice(0, 24);
  if (!hadId) { try { storage?.setItem(SOCIAL_KEY, JSON.stringify(base)); } catch { /* Keep the id for this call. */ } }
  return base;
}

function normalizeFriend(row) {
  if (!PUBLIC_ID.test(row?.publicId || '')) return null;
  return { publicId: row.publicId, name: cleanName(row.name), clan: cleanClan(row.clan), at: Number.isFinite(row.at) ? row.at : 0 };
}

function normalizeRecent(row) {
  const publicId = PUBLIC_ID.test(row?.publicId || '') ? row.publicId : '';
  const name = cleanName(row?.name);
  if (!name) return null;
  return {
    publicId,
    name,
    clan: cleanClan(row?.clan),
    side: SIDES.has(row?.side) ? row.side : 'alongside',
    map: cleanText(row?.map, 40),
    mode: cleanText(row?.mode, 24),
    at: Number.isFinite(row?.at) ? row.at : 0,
  };
}

export function writeSocial(storage, patch) {
  const next = { ...readSocial(storage), ...patch };
  const saved = readSocial({ getItem: () => JSON.stringify(next) });
  saved.token = next.token && /^[a-z0-9_-]{20,80}$/i.test(next.token) ? next.token : saved.token;
  try { storage?.setItem(SOCIAL_KEY, JSON.stringify(saved)); } catch { /* This tab keeps the copy it already has. */ }
  return saved;
}

function sideBetween(you, them) {
  if (you == null || them == null || you === '' || them === '') return 'alongside';
  return String(you) === String(them) ? 'with' : 'against';
}

// Records the humans in a finished match. Bots are skipped. Returns how many
// people were written. Pass `ids` when a seat's public id was shared.
export function rememberMatch(storage, { players = [], youId = '', map = '', mode = '', at = Date.now(), ids = null } = {}) {
  const known = ids || encounterMap();
  const state = readSocial(storage);
  const you = players.find(player => player && (player.id === youId || player.you === true));
  const list = state.recent.slice();
  let count = 0;
  for (const player of players) {
    if (!player || player.id === youId || player.you === true) continue;
    const seat = String(player.id || '');
    if (!seat || /^bot/i.test(seat) || player.bot === true) continue;
    const publicId = PUBLIC_ID.test(player.publicId || '') ? player.publicId : (PUBLIC_ID.test(known[seat] || '') ? known[seat] : '');
    const row = normalizeRecent({
      publicId,
      name: player.name,
      clan: player.clan,
      side: sideBetween(you?.team, player.team),
      map,
      mode,
      at,
    });
    if (!row) continue;
    const existing = list.findIndex(item => {
      if (row.publicId && item.publicId === row.publicId) return true;
      if (item.name.toLowerCase() !== row.name.toLowerCase()) return false;
      return !item.publicId || !row.publicId;
    });
    if (existing >= 0) list.splice(existing, 1);
    list.unshift(row);
    count += 1;
  }
  writeSocial(storage, { recent: list.slice(0, 24) });
  return count;
}

export function addFriend(storage, person) {
  if (!PUBLIC_ID.test(person?.publicId || '')) return { ok: false, reason: 'They have not shared a profile.' };
  const state = readSocial(storage);
  if (person.publicId === state.publicId) return { ok: false, reason: 'That is your own player code.' };
  const friends = state.friends.filter(friend => friend.publicId !== person.publicId);
  friends.unshift({ publicId: person.publicId, name: cleanName(person.name), clan: cleanClan(person.clan), at: Date.now() });
  writeSocial(storage, { friends: friends.slice(0, 48) });
  return { ok: true };
}

export function removeFriend(storage, publicId) {
  const state = readSocial(storage);
  writeSocial(storage, { friends: state.friends.filter(friend => friend.publicId !== publicId) });
}
