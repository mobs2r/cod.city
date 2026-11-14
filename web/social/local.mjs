// Recent players, friends, and profile toggles saved on this browser.
// Nothing here is a Steam, Discord, Xbox, or PSN id.

import { encounterMap } from './cache.mjs';
import { CLASS_WEAPONS } from '../profile.mjs';
import { cleanClan, cleanName, cleanText, createPublicId, PUBLIC_ID } from './text.mjs';

export const SOCIAL_KEY = 'cod.city.social.v1';
const WEAPONS = new Set(CLASS_WEAPONS.map(weapon => weapon.id));
const SIDES = new Set(['with', 'against', 'alongside']);
const SEAT = /^[a-z0-9_.:-]{1,80}$/i;

function cleanSeat(value) {
  const seat = String(value || '');
  return SEAT.test(seat) && !/^bot/i.test(seat) && !PUBLIC_ID.test(seat) ? seat : '';
}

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
  const id = PUBLIC_ID.test(row?.publicId || '') ? row.publicId : '';
  const seat = cleanSeat(row?.seat);
  const name = cleanName(row?.name);
  if (!id && !seat) return null;
  if (name === 'Player' && !String(row?.name || '').trim()) return null;
  return { publicId: id, seat, name, clan: cleanClan(row?.clan), at: Number.isFinite(row.at) ? row.at : 0 };
}

function normalizeRecent(row) {
  const publicId = PUBLIC_ID.test(row?.publicId || '') ? row.publicId : '';
  const name = cleanName(row?.name);
  if (!name) return null;
  return {
    publicId,
    seat: cleanSeat(row?.seat),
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
      seat,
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
      if (row.seat && item.seat === row.seat) return true;
      if (row.seat || item.seat) return false;
      if (item.name.toLowerCase() !== row.name.toLowerCase()) return false;
      return !item.publicId || !row.publicId;
    });
    if (existing >= 0) list.splice(existing, 1);
    list.unshift(row);
    count += 1;
    if (publicId) adoptFriendId(storage, { seat, name: player.name, publicId, clan: player.clan });
  }
  writeSocial(storage, { recent: list.slice(0, 24) });
  return count;
}

export function addFriend(storage, person) {
  const publicId = PUBLIC_ID.test(person?.publicId || '') ? person.publicId : '';
  const seat = cleanSeat(person?.seat);
  if (!publicId && !seat) return { ok: false, reason: 'They have not shared a profile.' };
  const state = readSocial(storage);
  if (publicId && publicId === state.publicId) return { ok: false, reason: 'That is your own player code.' };
  const friends = state.friends.filter(friend => {
    if (publicId && friend.publicId === publicId) return false;
    if (seat && friend.seat === seat && !friend.publicId) return false;
    return true;
  });
  friends.unshift({ publicId, seat, name: cleanName(person.name), clan: cleanClan(person.clan), at: Date.now() });
  writeSocial(storage, { friends: friends.slice(0, 48) });
  return { ok: true, linked: !!publicId };
}

// A friend saved from a match seat before that player shared a profile picks up
// the public id when the same seat later publishes one. A different seat keeps
// its own row, so two people with the same display name stay separate.
export function adoptFriendId(storage, { seat = '', name = '', publicId = '', clan = '' } = {}) {
  if (!PUBLIC_ID.test(publicId || '')) return false;
  const seatKey = cleanSeat(seat);
  if (!seatKey) return false;
  const state = readSocial(storage);
  let changed = false;
  const friends = state.friends.map(friend => {
    if (friend.publicId || friend.seat !== seatKey) return friend;
    changed = true;
    return { ...friend, publicId, clan: friend.clan || cleanClan(clan), name: friend.name || cleanName(name) };
  });
  if (!changed) return false;
  writeSocial(storage, { friends });
  return true;
}

export function removeFriend(storage, id) {
  const state = readSocial(storage);
  const publicId = PUBLIC_ID.test(id || '') ? id : '';
  const seat = publicId ? '' : cleanSeat(id);
  if (!publicId && !seat) return;
  writeSocial(storage, {
    friends: state.friends.filter(friend => (publicId ? friend.publicId !== publicId : true) && (seat ? friend.seat !== seat || friend.publicId : true)),
  });
}
