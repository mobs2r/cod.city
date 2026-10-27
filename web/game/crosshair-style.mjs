// Crosshair look: CS-style cvars, a compact share code, and cosmetic-only motion.
// Hip fire stays accurate and ADS stays marginal. Nothing here reads spread.
import { KENNEY_CROSSHAIRS } from '../ui/crosshairs/catalog.mjs';

export const CROSSHAIR_STORE_KEY = 'cod.city.cvars.v1';
export const CROSSHAIR_INFO_KEY = 'crosshair';
export const CROSSHAIR_CODE_MAX = 164;
export const CROSSHAIR_CODE_RE = /^CX1-[A-Z2-7]{8,160}$/;
export const WEAPON_CLASSES = Object.freeze(['rifle', 'smg', 'sniper', 'shotgun', 'pistol']);
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// Fixed cosmetic gap added per class when cl_crosshairgap_useweaponvalue is 1.
// These numbers are not cones, bloom, or accuracy.
export const COSMETIC_WEAPON_GAP = Object.freeze({ rifle: 0, smg: 0.5, sniper: -1, shotgun: 1.5, pistol: 0.5 });
export const CROSSHAIR_PALETTE = Object.freeze([[255, 0, 0], [0, 255, 0], [255, 255, 0], [0, 0, 255], [0, 255, 255]]);

// Bit order is the share-code layout. Do not reorder fields.
const FIELDS = [
  { key: 'style', cvar: 'cl_crosshairstyle', type: 'u8', min: 0, max: 4, fallback: 0 },
  { key: 'size', cvar: 'cl_crosshairsize', type: 'u8', scale: 10, min: 0, max: 20, fallback: 5 },
  { key: 'gap', cvar: 'cl_crosshairgap', type: 'i16', scale: 10, min: -10, max: 20, fallback: 1 },
  { key: 'thickness', cvar: 'cl_crosshairthickness', type: 'u8', scale: 10, min: 0.5, max: 6, fallback: 1 },
  { key: 'dot', cvar: 'cl_crosshairdot', type: 'u8', min: 0, max: 1, fallback: 0 },
  { key: 't', cvar: 'cl_crosshair_t', type: 'u8', min: 0, max: 1, fallback: 0 },
  { key: 'outline', cvar: 'cl_crosshair_drawoutline', type: 'u8', min: 0, max: 1, fallback: 0 },
  { key: 'outlineThickness', cvar: 'cl_crosshair_outlinethickness', type: 'u8', scale: 10, min: 0.5, max: 3, fallback: 1 },
  { key: 'color', cvar: 'cl_crosshaircolor', type: 'u8', min: 0, max: 5, fallback: 5 },
  { key: 'r', cvar: 'cl_crosshaircolor_r', type: 'u8', min: 0, max: 255, fallback: 245 },
  { key: 'g', cvar: 'cl_crosshaircolor_g', type: 'u8', min: 0, max: 255, fallback: 240 },
  { key: 'b', cvar: 'cl_crosshaircolor_b', type: 'u8', min: 0, max: 255, fallback: 228 },
  { key: 'alpha', cvar: 'cl_crosshairalpha', type: 'u8', scale: 100, min: 0, max: 1, fallback: 0.9 },
  { key: 'useAlpha', cvar: 'cl_crosshairusealpha', type: 'u8', min: 0, max: 1, fallback: 1 },
  { key: 'gapWeapon', cvar: 'cl_crosshairgap_useweaponvalue', type: 'u8', min: 0, max: 1, fallback: 0 },
  { key: 'recoil', cvar: 'cl_crosshair_recoil', type: 'u8', min: 0, max: 1, fallback: 0 },
  { key: 'sniperWidth', cvar: 'cl_crosshair_sniper_width', type: 'u8', scale: 10, min: 0, max: 5, fallback: 0 },
  { key: 'friendly', cvar: 'cl_crosshair_friendly_warning', type: 'u8', min: 0, max: 1, fallback: 0 },
  { key: 'hideAds', cvar: 'cl_crosshair_hideads', type: 'u8', min: 0, max: 1, fallback: 1 },
  { key: 'split', cvar: 'cl_crosshair_split', type: 'u8', min: 0, max: 1, fallback: 0 },
  { key: 'lenTop', cvar: 'cl_crosshair_length_top', type: 'u16', scale: 10, min: 0, max: 30, fallback: 5 },
  { key: 'lenBottom', cvar: 'cl_crosshair_length_bottom', type: 'u16', scale: 10, min: 0, max: 30, fallback: 5 },
  { key: 'lenLeft', cvar: 'cl_crosshair_length_left', type: 'u16', scale: 10, min: 0, max: 30, fallback: 5 },
  { key: 'lenRight', cvar: 'cl_crosshair_length_right', type: 'u16', scale: 10, min: 0, max: 30, fallback: 5 },
  { key: 'offTop', cvar: 'cl_crosshair_offset_top', type: 'i16', scale: 10, min: -20, max: 30, fallback: 1 },
  { key: 'offBottom', cvar: 'cl_crosshair_offset_bottom', type: 'i16', scale: 10, min: -20, max: 30, fallback: 1 },
  { key: 'offLeft', cvar: 'cl_crosshair_offset_left', type: 'i16', scale: 10, min: -20, max: 30, fallback: 1 },
  { key: 'offRight', cvar: 'cl_crosshair_offset_right', type: 'i16', scale: 10, min: -20, max: 30, fallback: 1 },
  { key: 'dotSize', cvar: 'cl_crosshair_dotsize', type: 'u8', scale: 10, min: 0.5, max: 8, fallback: 2 },
  { key: 'dotShape', cvar: 'cl_crosshair_dotshape', type: 'u8', min: 0, max: 3, fallback: 0 },
  { key: 'circle', cvar: 'cl_crosshair_circle', type: 'u8', min: 0, max: 1, fallback: 0 },
  { key: 'circleRadius', cvar: 'cl_crosshair_circleradius', type: 'u8', min: 0, max: 40, fallback: 12 },
  { key: 'circleThickness', cvar: 'cl_crosshair_circlethickness', type: 'u8', scale: 10, min: 0.5, max: 8, fallback: 1 },
  { key: 'rotation', cvar: 'cl_crosshair_rotation', type: 'u16', min: 0, max: 359, fallback: 0 },
  { key: 'shape', cvar: 'cl_crosshair_shape', type: 'u8', min: 0, max: KENNEY_CROSSHAIRS.length, fallback: 0 },
  { key: 'hit', cvar: 'cl_crosshair_hit', type: 'u8', min: 0, max: 2, fallback: 0 },
  { key: 'hitR', cvar: 'cl_crosshair_hit_r', type: 'u8', min: 0, max: 255, fallback: 255 },
  { key: 'hitG', cvar: 'cl_crosshair_hit_g', type: 'u8', min: 0, max: 255, fallback: 64 },
  { key: 'hitB', cvar: 'cl_crosshair_hit_b', type: 'u8', min: 0, max: 255, fallback: 64 },
  { key: 'kill', cvar: 'cl_crosshair_kill', type: 'u8', min: 0, max: 2, fallback: 0 },
  { key: 'rainbow', cvar: 'cl_crosshair_rainbow', type: 'u8', min: 0, max: 1, fallback: 0 },
  { key: 'pulse', cvar: 'cl_crosshair_pulse', type: 'u8', min: 0, max: 1, fallback: 0 },
];
const BY_CVAR = new Map(FIELDS.map(field => [field.cvar, field]));
const WIDTH = { u8: 1, u16: 2, i16: 2 };

export const CROSSHAIR_FIELDS = Object.freeze(FIELDS.map(field => Object.freeze({ ...field })));

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function quantize(field, value) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return null;
  const snapped = Math.round(clamp(n, field.min, field.max) * (field.scale || 1));
  if (field.type === 'u8' && (snapped < 0 || snapped > 255)) return null;
  if (field.type === 'u16' && (snapped < 0 || snapped > 65535)) return null;
  if (field.type === 'i16' && (snapped < -32768 || snapped > 32767)) return null;
  return snapped;
}

function dequantize(field, raw) {
  const value = raw / (field.scale || 1);
  if (value < field.min - 1e-9 || value > field.max + 1e-9) return null;
  return Math.round(value * (field.scale || 1)) / (field.scale || 1);
}

export function crosshairDefaults() {
  return Object.fromEntries(FIELDS.map(field => [field.key, field.fallback]));
}

export function normalizeStyle(value) {
  const style = crosshairDefaults();
  for (const field of FIELDS) {
    if (value && field.key in value) {
      const q = quantize(field, value[field.key]);
      if (q !== null) style[field.key] = dequantize(field, q);
    }
  }
  return style;
}

export function emptyProfiles() {
  return { rifle: null, smg: null, sniper: null, shotgun: null, pistol: null };
}

export function normalizeProfiles(value) {
  const profiles = emptyProfiles();
  if (!value || typeof value !== 'object') return profiles;
  for (const name of WEAPON_CLASSES) if (value[name] && typeof value[name] === 'object') profiles[name] = normalizeStyle(value[name]);
  return profiles;
}

export function styleFromCvarBag(bag) {
  const raw = {};
  for (const field of FIELDS) if (bag && field.cvar in bag) raw[field.key] = bag[field.cvar];
  return normalizeStyle({ ...crosshairDefaults(), ...raw });
}

export function cvarBagFromStyle(style) {
  const normalized = normalizeStyle(style);
  return Object.fromEntries(FIELDS.map(field => [field.cvar, normalized[field.key]]));
}

export function builtinShape(index) {
  const i = Number(index) || 0;
  if (i <= 0 || i > KENNEY_CROSSHAIRS.length) return { id: 'classic', name: 'Classic bars', route: '' };
  return KENNEY_CROSSHAIRS[i - 1];
}

export function builtinShapeIndex(id) {
  if (!id || id === 'classic') return 0;
  const found = KENNEY_CROSSHAIRS.findIndex(item => item.id === id);
  return found < 0 ? 0 : found + 1;
}

const PRESET_LIST = [
  { id: 'default', name: 'Default', style: {} },
  { id: 'classic-cs', name: 'Classic CS', style: { style: 2, color: 1, size: 3, gap: 1, thickness: 0.5, outline: 1, outlineThickness: 1, alpha: 1, useAlpha: 1, hideAds: 0 } },
  { id: 'dot', name: 'Dot', style: { style: 1, size: 0, dot: 1, dotSize: 3, dotShape: 1 } },
  { id: 'cross-dot', name: 'Cross + dot', style: { style: 1, size: 3, gap: 2, thickness: 1, dot: 1, dotSize: 2, dotShape: 0 } },
  { id: 'circle', name: 'Circle', style: { style: 1, size: 0, dot: 0, circle: 1, circleRadius: 14, circleThickness: 1.5 } },
  { id: 'tight-green', name: 'Tight green', style: { style: 2, color: 1, size: 2, gap: -1, thickness: 0.5, outline: 1, outlineThickness: 1 } },
  { id: 'cyan-gap', name: 'Cyan gap', style: { style: 2, color: 4, size: 2.5, gap: 3, thickness: 1, outline: 1, alpha: 1 } },
  { id: 't-shape', name: 'T-shape', style: { style: 2, t: 1, size: 4, gap: 1, thickness: 1.5, color: 5, r: 255, g: 255, b: 255, outline: 1 } },
];

export const CROSSHAIR_PRESETS = Object.freeze(PRESET_LIST.map(preset => Object.freeze({
  id: preset.id, name: preset.name, style: Object.freeze(normalizeStyle(preset.style)),
})));

export function presetById(id) {
  return CROSSHAIR_PRESETS.find(preset => preset.id === id) || CROSSHAIR_PRESETS[0];
}

// Pixel sizes. Defaults (size 5, gap 1, thickness 1) match the stock 9×2 bars with an 8px gap.
export function crosshairPixels(size, gap, thickness) {
  return {
    length: Math.max(0, (size - 5) * 2 + 9),
    inner: (gap - 1) * 4 + 8,
    thick: Math.max(1, (thickness - 1) * 2 + 2),
  };
}

export function crosshairWeaponClass(weapon) {
  const w = String(weapon ?? '').toLowerCase();
  if (!w) return '';
  if (/sniper|dragunov|barrett|l96|m40|intervention/.test(w)) return 'sniper';
  if (/shotgun|olympia|spas|hs10|stakeout|ithaca|rottweil/.test(w)) return 'shotgun';
  if (/mp5|mp40|ak74|pm63|mpl|uzi|mac11|smg|p90|ump/.test(w)) return 'smg';
  if (/m1911|cz75|python|pistol|usp|deagle|makarov/.test(w)) return 'pistol';
  if (/hk21|rpd|m60|lmg|mg42|rifle|m16|m14|ak47|galil|famas|g3|m4|commando|aug/.test(w)) return 'rifle';
  return '';
}

export function styleForWeapon(style, profiles, weapon) {
  const base = normalizeStyle(style);
  const name = crosshairWeaponClass(weapon);
  const over = name ? normalizeProfiles(profiles)[name] : null;
  return over ? normalizeStyle({ ...base, ...over }) : base;
}

// Gap after cosmetic options. Firing does nothing unless dynamic style or recoil is on.
export function cosmeticGap(style, { weaponClass = '', firing = false, side = '' } = {}) {
  const s = normalizeStyle(style);
  const key = side === 'top' ? 'offTop' : side === 'bottom' ? 'offBottom' : side === 'left' ? 'offLeft' : side === 'right' ? 'offRight' : '';
  let gap = s.split && key ? s[key] : s.gap;
  if (s.gapWeapon === 1 && Object.prototype.hasOwnProperty.call(COSMETIC_WEAPON_GAP, weaponClass)) gap += COSMETIC_WEAPON_GAP[weaponClass];
  if ((s.style === 3 || s.recoil === 1) && firing) gap += 2;
  return gap;
}

export function crosshairRgb(style, { friendly = false, flash = null, hue = 0 } = {}) {
  const s = normalizeStyle(style);
  if (flash) return flash;
  if (friendly && s.friendly === 1) return [255, 72, 72];
  if (s.rainbow === 1) return hslRgb(hue, 0.85, 0.56);
  if (s.color >= 0 && s.color <= 4) return CROSSHAIR_PALETTE[s.color].slice();
  return [s.r, s.g, s.b];
}

function hslRgb(h, sat, light) {
  const a = sat * Math.min(light, 1 - light);
  const f = n => {
    const k = (n + h / 30) % 12;
    return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

export function friendUnderCrosshair(camera, players) {
  const forward = camera?.forward, origin = camera?.position;
  if (!forward || !origin) return false;
  for (const player of players || []) {
    if (!player?.friendly || player.you || player.alive === false || !player.position) continue;
    const dx = player.position[0] - origin[0], dy = player.position[1] - origin[1], dz = (player.position[2] + 36) - origin[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 16 || len > 6000) continue;
    if ((dx * forward[0] + dy * forward[1] + dz * forward[2]) / len > 0.998) return true;
  }
  return false;
}

function writeRaw(field, q) {
  if (field.type === 'u8') return [q & 255];
  const v = field.type === 'i16' && q < 0 ? (q + 65536) & 65535 : q & 65535;
  return [v & 255, (v >> 8) & 255];
}

function readRaw(field, bytes, offset) {
  if (field.type === 'u8') return bytes[offset];
  const v = bytes[offset] | (bytes[offset + 1] << 8);
  return field.type === 'i16' && v & 0x8000 ? v - 65536 : v;
}

function packStyle(style) {
  const normalized = normalizeStyle(style);
  let maskLo = 0, maskHi = 0;
  const payload = [];
  FIELDS.forEach((field, index) => {
    const q = quantize(field, normalized[field.key]);
    const fallback = quantize(field, field.fallback);
    if (q === fallback) return;
    if (index < 32) maskLo = (maskLo | (1 << index)) >>> 0;
    else maskHi |= 1 << (index - 32);
    payload.push(...writeRaw(field, q));
  });
  return [1, maskLo & 255, (maskLo >>> 8) & 255, (maskLo >>> 16) & 255, (maskLo >>> 24) & 255, maskHi & 255, (maskHi >>> 8) & 255, ...payload];
}

function unpackStyle(bytes, offset, end) {
  if (offset >= end || bytes[offset] !== 1 || offset + 7 > end) return null;
  const maskLo = (bytes[offset + 1] | (bytes[offset + 2] << 8) | (bytes[offset + 3] << 16) | (bytes[offset + 4] << 24)) >>> 0;
  const maskHi = bytes[offset + 5] | (bytes[offset + 6] << 8);
  let cursor = offset + 7;
  const raw = {};
  for (let index = 0; index < 48; index++) {
    const on = index < 32 ? (maskLo >>> index) & 1 : (maskHi >>> (index - 32)) & 1;
    if (!on) continue;
    const field = FIELDS[index];
    if (!field) return null;
    const width = WIDTH[field.type];
    if (cursor + width > end) return null;
    const value = dequantize(field, readRaw(field, bytes, cursor));
    if (value === null) return null;
    raw[field.key] = value;
    cursor += width;
  }
  return { style: normalizeStyle(raw), cursor };
}

function packProfiles(profiles) {
  const normalized = normalizeProfiles(profiles);
  const body = [];
  let count = 0;
  WEAPON_CLASSES.forEach((name, classId) => {
    if (!normalized[name]) return;
    const packed = packStyle(normalized[name]);
    if (packed.length > 255) return;
    body.push(classId, packed.length, ...packed);
    count++;
  });
  if (!count) return [];
  return [count, ...body];
}

function encodeBytes(bytes) {
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += ALPHABET[(value >> bits) & 31]; }
  }
  if (bits) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function decodeBytes(text) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of text) {
    const index = ALPHABET.indexOf(ch);
    if (index < 0) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 255);
      value &= (1 << bits) - 1;
    }
  }
  if (value !== 0) return null;
  return Uint8Array.from(out);
}

export function encodeCrosshair(style, profiles = null) {
  const bytes = [...packStyle(style), ...packProfiles(profiles)];
  const text = `CX1-${encodeBytes(bytes)}`;
  if (!CROSSHAIR_CODE_RE.test(text) || text.length > CROSSHAIR_CODE_MAX) return null;
  return text;
}

export function decodeCrosshair(code) {
  const text = typeof code === 'string' ? code.trim() : '';
  if (!CROSSHAIR_CODE_RE.test(text) || text.length > CROSSHAIR_CODE_MAX) return null;
  const bytes = decodeBytes(text.slice(4));
  if (!bytes) return null;
  const base = unpackStyle(bytes, 0, bytes.length);
  if (!base) return null;
  const profiles = emptyProfiles();
  if (base.cursor === bytes.length) return { style: base.style, profiles, code: text };
  if (base.cursor >= bytes.length) return null;
  const count = bytes[base.cursor];
  if (count < 1 || count > WEAPON_CLASSES.length) return null;
  let cursor = base.cursor + 1;
  const seen = new Set();
  for (let n = 0; n < count; n++) {
    if (cursor + 2 > bytes.length) return null;
    const classId = bytes[cursor++], len = bytes[cursor++];
    if (classId >= WEAPON_CLASSES.length || seen.has(classId) || len < 7 || cursor + len > bytes.length) return null;
    seen.add(classId);
    const nested = unpackStyle(bytes, cursor, cursor + len);
    if (!nested || nested.cursor !== cursor + len) return null;
    profiles[WEAPON_CLASSES[classId]] = nested.style;
    cursor += len;
  }
  if (cursor !== bytes.length) return null;
  return { style: base.style, profiles, code: text };
}

// Length, charset, then a real parse. Anything else is refused.
export function acceptCrosshairCode(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length > CROSSHAIR_CODE_MAX || !CROSSHAIR_CODE_RE.test(text)) return null;
  const decoded = decodeCrosshair(text);
  if (!decoded) return null;
  if (encodeCrosshair(decoded.style, decoded.profiles) !== text) return null;
  return text;
}

export function crosshairPlayerInfo(code) {
  const accepted = acceptCrosshairCode(code);
  return accepted ? { [CROSSHAIR_INFO_KEY]: accepted } : {};
}

function commandStyle(text) {
  const style = crosshairDefaults();
  let hit = 0;
  let shown = null;
  for (const part of String(text ?? '').split(/[\n;]+/)) {
    const match = /^\s*(cl_crosshair[a-z0-9_]*)\s+(-?\d+(?:\.\d+)?)\s*$/i.exec(part.trim());
    if (!match) continue;
    const name = match[1].toLowerCase();
    if (name === 'cl_crosshair') { shown = Number(match[2]) ? 1 : 0; hit++; continue; }
    const field = BY_CVAR.get(name);
    if (!field) continue;
    const q = quantize(field, match[2]);
    if (q === null) return null;
    style[field.key] = dequantize(field, q);
    hit++;
  }
  if (!hit) return null;
  return { style: normalizeStyle(style), profiles: emptyProfiles(), shown };
}

export function readCrosshairText(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const first = raw.split(/\s+/)[0];
  if (first.startsWith('CX1-')) {
    const decoded = decodeCrosshair(acceptCrosshairCode(first) || '');
    return decoded ? { ...decoded, shown: null } : null;
  }
  return commandStyle(raw);
}

function storedBag(storage) {
  try {
    const saved = JSON.parse(storage?.getItem(CROSSHAIR_STORE_KEY) ?? 'null');
    return saved && typeof saved === 'object' ? saved : {};
  } catch { return {}; }
}

function cvarBag(saved) {
  if (saved?.cvars && typeof saved.cvars === 'object') return { ...saved.cvars };
  const bag = {};
  for (const [key, value] of Object.entries(saved || {})) {
    if (key === 'cvars' || key === 'aliases' || key === 'crosshairProfiles' || key === 'crosshairUndo') continue;
    bag[key] = value;
  }
  return bag;
}

let revision = 0;
export function crosshairRevision() { return revision; }

export function loadCrosshairState(storage) {
  const saved = storedBag(storage);
  return {
    style: styleFromCvarBag(cvarBag(saved)),
    profiles: normalizeProfiles(saved.crosshairProfiles),
    undo: acceptCrosshairCode(saved.crosshairUndo) || '',
  };
}

export function writeCrosshairExtras(storage, { profiles, undo } = {}) {
  const saved = storedBag(storage);
  const next = { ...saved };
  if (profiles) next.crosshairProfiles = normalizeProfiles(profiles);
  if (undo !== undefined) next.crosshairUndo = acceptCrosshairCode(undo) || '';
  try { storage?.setItem(CROSSHAIR_STORE_KEY, JSON.stringify(next)); revision++; } catch { /* private mode */ }
}

export function saveCrosshairState(storage, style, profiles, undo) {
  const saved = storedBag(storage);
  const cvars = cvarBag(saved);
  Object.assign(cvars, cvarBagFromStyle(style));
  const next = { ...saved, cvars, aliases: saved.aliases && typeof saved.aliases === 'object' ? saved.aliases : {} };
  next.crosshairProfiles = normalizeProfiles(profiles);
  if (undo !== undefined) next.crosshairUndo = acceptCrosshairCode(undo) || '';
  else if (typeof saved.crosshairUndo === 'string') next.crosshairUndo = saved.crosshairUndo;
  try { storage?.setItem(CROSSHAIR_STORE_KEY, JSON.stringify(next)); revision++; } catch { /* private mode */ }
  return loadCrosshairState(storage);
}

export function planCrosshairImport(currentStyle, currentProfiles, text) {
  const parsed = readCrosshairText(text);
  if (!parsed) return null;
  return {
    style: parsed.style,
    profiles: parsed.profiles,
    shown: parsed.shown,
    undo: encodeCrosshair(currentStyle, currentProfiles) || '',
    code: encodeCrosshair(parsed.style, parsed.profiles) || '',
  };
}

export function findCrosshairPlayer(players, query) {
  const text = String(query ?? '').trim();
  if (!text) return null;
  const list = players || [];
  if (text.startsWith('#')) {
    const id = text.slice(1);
    return list.find(player => player?.id === id || String(player?.userid ?? '') === id) || null;
  }
  const lower = text.toLowerCase();
  return list.find(player => String(player?.name ?? '').toLowerCase() === lower)
    || list.find(player => String(player?.name ?? '').toLowerCase().includes(lower))
    || null;
}

const hitListeners = new Set();
export function noteCrosshairHit(killed = false) {
  for (const fn of hitListeners) fn(!!killed);
}
export function onCrosshairHit(fn) {
  hitListeners.add(fn);
  return () => hitListeners.delete(fn);
}
