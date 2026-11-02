// Whether a player's emblem should be drawn.
// The local "hide everyone else's emblems" toggle is applied here.
// Personal mute/block can hide one player by registering a gate:
//   import { setEmblemHidden } from './social/emblem-gate.mjs';
//   setEmblemHidden(player => blocked(player));
// Return true to hide. Your own emblem (player.you) still draws.

import { readCustomization } from '../customization.mjs';
import { renderEmblem } from '../emblem/emblem-render.mjs';
import { acceptEmblemArt } from './emblem-art.mjs';

const SOCIAL_KEY = 'cod.city.social.v1';
let hiddenBy = () => false;
let ownMark = () => '';
const marks = new Map();

export function setEmblemHidden(fn) {
  hiddenBy = typeof fn === 'function' ? fn : () => false;
}

export function setOwnEmblem(fn) {
  ownMark = typeof fn === 'function' ? fn : () => '';
}

export function setPlayerEmblem(id, svg) {
  const key = typeof id === 'string' ? id : '';
  if (!key) return;
  if (trustedEmblem(svg)) marks.set(key, svg);
  else marks.delete(key);
}

export function clearPlayerEmblems() {
  marks.clear();
}

function ownEmblemSvg() {
  try { return trustedEmblem(renderEmblem(readCustomization(globalThis.localStorage).emblem, [], 'boardself')); }
  catch { return ''; }
}

function hideOthers() {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(SOCIAL_KEY) || 'null');
    return raw?.hideOthersEmblems === true;
  } catch {
    return false;
  }
}

export function trustedEmblem(svg) {
  if (typeof svg !== 'string' || svg.length < 20 || svg.length > 80000) return '';
  if (!svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')) return '';
  const withoutArt = svg.replace(/href="data:image\/[a-z]+;base64,[a-z0-9+/=]+"/gi, '');
  if (/<script|javascript:|foreignObject/i.test(withoutArt) || /\son[a-z]+\s*=/i.test(withoutArt)) return '';
  return svg;
}

export function shouldRenderPlayerEmblem(player) {
  if (!player || typeof player !== 'object') return false;
  if (player.you === true) return true;
  if (hideOthers()) return false;
  try {
    if (hiddenBy(player) === true) return false;
  } catch {
    return false;
  }
  return true;
}

// Scoreboard rows keep their existing fields. Emblem art is attached only
// after the gate, and any emblem markup that arrived from the network is dropped.
export function scoreboardEmblems(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.players)) return snapshot;
  const players = snapshot.players.map(player => {
    if (!player || typeof player !== 'object') return player;
    const { emblemMark, ...rest } = player;
    const raw = player.you ? (ownMark() || ownEmblemSvg()) : marks.get(player.id);
    const mark = shouldRenderPlayerEmblem(player) ? trustedEmblem(raw) : '';
    return mark ? { ...rest, emblemMark: mark } : rest;
  });
  return { ...snapshot, players };
}

export function emblemArtIsSafe(value) {
  return !!acceptEmblemArt(value);
}
