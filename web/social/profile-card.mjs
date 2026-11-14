// Opt-in public profile. Only these fields leave the browser.
// Favourite-gun numbers are the stats the player published from this browser.

import { normalizeEmblem } from '../emblem/emblem-model.mjs';
import { acceptEmblemArt } from './emblem-art.mjs';
import { CLASS_WEAPONS } from '../profile.mjs';
import { cleanClan, cleanName, cleanText, hasPlatformId } from './text.mjs';

const WEAPONS = new Set(CLASS_WEAPONS.map(weapon => weapon.id));
const weaponName = id => CLASS_WEAPONS.find(weapon => weapon.id === id)?.name || '';

function count(value) {
  const n = Math.floor(Number(value) || 0);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 1_000_000_000) : 0;
}

export function showcaseOf(weaponId, stats = {}) {
  const id = WEAPONS.has(weaponId) ? weaponId : '';
  return { weaponId: id, weaponName: id ? weaponName(id) : '', kills: count(stats.kills), xp: count(stats.xp) };
}

export function publicEmblem(value) {
  const emblem = normalizeEmblem(value);
  const art = acceptEmblemArt(emblem.art);
  if (!art) delete emblem.art;
  else emblem.art = art;
  return emblem;
}

// Returns the public card, or null when the body tries to carry a platform id
// or is too large to keep in memory.
export function publicProfile(input, fallback = {}) {
  if (hasPlatformId(input) || hasPlatformId(fallback)) return null;
  const name = cleanName(input?.name || fallback.name);
  const clan = cleanClan(input?.clan ?? fallback.clan);
  const card = {
    name,
    clan,
    bio: cleanText(input?.bio, 140),
    emblem: publicEmblem(input?.emblem),
    showcase: showcaseOf(input?.showcase?.weaponId || input?.favoriteWeapon, input?.showcase),
    commentsOpen: input?.commentsOpen !== false,
  };
  if (JSON.stringify(card).length > 48000 && card.emblem.layers.length > 8) card.emblem.layers = card.emblem.layers.slice(-8);
  if (JSON.stringify(card).length > 48000) {
    delete card.emblem.art;
    if (JSON.stringify(card).length > 48000) return null;
  }
  return card;
}
