// Public text for profiles, recent players, and comments.
// Platform account ids are never accepted as fields.

export const PUBLIC_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PLATFORM_KEY = /steam|discord|xbox|psn|playstation|nintendo|platform|openid|link[_-]?id|steam[_-]?id/i;
const OWN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

export function cleanText(value, max = 80) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

export function cleanClan(value) {
  return typeof value === 'string' ? value.replace(/[^a-z0-9]/gi, '').slice(0, 4) : '';
}

export function cleanName(value) {
  const name = cleanText(value, 24);
  return name || 'Player';
}

export function hasPlatformId(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 5) return false;
  for (const [key, child] of Object.entries(value)) {
    if (OWN_KEYS.has(key) || PLATFORM_KEY.test(key)) return true;
    if (child && typeof child === 'object' && hasPlatformId(child, depth + 1)) return true;
  }
  return false;
}

export function createPublicId() {
  const cryptoRef = globalThis.crypto;
  if (typeof cryptoRef?.randomUUID === 'function') return cryptoRef.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof cryptoRef?.getRandomValues === 'function') cryptoRef.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function whenLabel(at, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - Number(at || 0)) / 1000));
  if (!Number.isFinite(seconds)) return '';
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

export function sideLabel(side) {
  if (side === 'with') return 'With';
  if (side === 'against') return 'Against';
  return 'Alongside';
}

const MODES = {
  tdm: 'Team Deathmatch',
  ffa: 'Free-for-All',
  dom: 'Domination',
  sd: 'Search and Destroy',
  hq: 'Headquarters',
  multiplayer: 'Multiplayer',
  zombies: 'Zombies',
  survival: 'Survival',
  coop: 'Campaign',
  director: 'DiRECTOR',
};

export function modeLabel(mode) {
  const key = cleanText(mode, 24).toLowerCase();
  return MODES[key] || cleanText(mode, 24) || 'Match';
}
