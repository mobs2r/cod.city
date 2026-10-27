// Shared player colour. Browsers and the dedicated server both import this
// module. The wire value is a hex colour or its packed 24-bit form. Names,
// css functions and other strings are refused.

export const CUSTOMIZATION_KEY = 'cod.city.customization.v1';
export const CVAR_KEY = 'cod.city.cvars.v1';
// Allies blue and axis red, deep enough that a 32% player mix still reads as the team.
export const TEAM_COLORS = Object.freeze({ 0: '#3d6ea5', 1: '#a84b3a' });
const ACCENT_PARTS = ['gloves', 'boots', 'bandana'];
const BODY_PARTS = ['pants', 'gear', 'helmet'];

export function normalizePlayerHex(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > 7) return null;
  const hex = raw.replace(/^#/, '');
  if (!/^[\da-f]{3}$/i.test(hex) && !/^[\da-f]{6}$/i.test(hex)) return null;
  const full = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex;
  return '#' + full.toLowerCase();
}

export function packPlayerColor(value) {
  if (Number.isInteger(value) && value >= 0 && value <= 0xffffff) return value;
  const hex = normalizePlayerHex(value);
  return hex ? parseInt(hex.slice(1), 16) : null;
}

export function unpackPlayerColor(packed) {
  if (!Number.isInteger(packed) || packed < 0 || packed > 0xffffff) return null;
  return '#' + packed.toString(16).padStart(6, '0');
}

// Relay payload is the packed integer only. A string never gets forwarded.
export function relayPlayerColor(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (Object.keys(data).some(key => key !== 'pc')) return null;
  return packPlayerColor(data.pc);
}

// Console: #rgb, #rrggbb, or three 0–1 channels like GMod's cl_playercolor.
// Empty and "default" clear it. Anything else is refused (undefined).
export function parsePlayerColorCvar(value) {
  if (value == null) return '';
  const raw = String(value).trim();
  if (!raw || raw.toLowerCase() === 'default') return '';
  const hex = normalizePlayerHex(raw);
  if (hex) return hex;
  const parts = raw.split(/[\s,]+/);
  if (parts.length !== 3) return undefined;
  const channels = parts.map(part => Number(part));
  if (!channels.every(n => Number.isFinite(n))) return undefined;
  const rgb = channels.map(n => Math.round(Math.min(1, Math.max(0, n)) * 255));
  return '#' + rgb.map(n => n.toString(16).padStart(2, '0')).join('');
}

export function mixHex(a, b, t) {
  const amount = Math.min(1, Math.max(0, Number(t) || 0));
  const parse = hex => {
    const n = parseInt(String(hex).replace(/^#/, ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const from = parse(a), to = parse(b);
  return '#' + from.map((channel, i) => Math.round(channel * (1 - amount) + to[i] * amount).toString(16).padStart(2, '0')).join('');
}

// FFA paints the body. Team modes keep a team-coloured jacket and put the
// player's colour on the gloves, boots and scarf.
export function paintPlayerColor(appearance, color, { teams = false, team = 0 } = {}) {
  const hex = typeof color === 'number' ? unpackPlayerColor(color) : normalizePlayerHex(color);
  if (!hex) return appearance ?? {};
  const base = { ...(appearance ?? {}) };
  const accessoryColors = { ...(base.accessoryColors ?? {}) };
  const side = team === 1 || team === 'b' || team === 'axis' ? 1 : 0;
  const body = teams ? mixHex(TEAM_COLORS[side], hex, 0.32) : hex;
  const paint = tint => ({ hue: 110, saturation: 0, lightness: 50, tint });
  base.tint = body;
  base.hue = 110;
  base.saturation = 0;
  base.lightness = 50;
  for (const id of BODY_PARTS) accessoryColors[id] = { ...(accessoryColors[id] ?? {}), ...paint(body) };
  for (const id of ACCENT_PARTS) accessoryColors[id] = { ...(accessoryColors[id] ?? {}), ...paint(hex) };
  base.accessoryColors = accessoryColors;
  return base;
}

export function wornAppearance(base, color, options) {
  const packed = packPlayerColor(color);
  if (packed == null) return base ?? null;
  return paintPlayerColor(base ?? {}, packed, options);
}

export function customizationColor(storage) {
  try {
    const data = JSON.parse(storage?.getItem?.(CUSTOMIZATION_KEY) ?? 'null');
    return normalizePlayerHex(data?.playerColor);
  } catch { return null; }
}

export function readStoredPlayerColor(storage) {
  if (!storage?.getItem) return null;
  try {
    const saved = JSON.parse(storage.getItem(CVAR_KEY) ?? 'null');
    const bag = saved?.cvars && typeof saved.cvars === 'object' ? saved.cvars : saved;
    const fromCvar = normalizePlayerHex(bag?.cl_playercolor) || normalizePlayerHex(bag?.cl_color);
    if (fromCvar) return fromCvar;
  } catch { /* fall through to the customize profile */ }
  return customizationColor(storage);
}

export function mirrorPlayerColor(storage, hex) {
  if (!storage?.getItem || !storage?.setItem) return;
  const color = hex ? normalizePlayerHex(hex) : null;
  if (hex && !color) return;
  try {
    const raw = storage.getItem(CUSTOMIZATION_KEY);
    const data = raw ? JSON.parse(raw) : {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    data.playerColor = color;
    storage.setItem(CUSTOMIZATION_KEY, JSON.stringify(data));
  } catch { /* keep the cvar even if the customize blob is unreadable */ }
}

export function writeStoredPlayerColor(storage, hex) {
  if (!storage?.getItem || !storage?.setItem) return null;
  const color = hex == null || hex === '' ? '' : normalizePlayerHex(hex);
  if (hex && !color) return null;
  mirrorPlayerColor(storage, color);
  try {
    const raw = storage.getItem(CVAR_KEY);
    let saved = {};
    try { saved = raw ? JSON.parse(raw) : {}; } catch { saved = {}; }
    const bag = saved?.cvars && typeof saved.cvars === 'object' ? { ...saved.cvars } : {};
    bag.cl_playercolor = color || '';
    bag.cl_color = color || '';
    const aliases = saved?.aliases && typeof saved.aliases === 'object' ? saved.aliases : {};
    const next = { cvars: bag, aliases };
    if (saved?.crosshairProfiles && typeof saved.crosshairProfiles === 'object') next.crosshairProfiles = saved.crosshairProfiles;
    if (typeof saved?.crosshairUndo === 'string') next.crosshairUndo = saved.crosshairUndo;
    storage.setItem(CVAR_KEY, JSON.stringify(next));
  } catch { /* customization still holds the colour */ }
  return color || null;
}

// Sends `{ pc }` when announce() or set() sees a new packed colour. An empty
// value updates the local colour and does not broadcast a clear.
export function createPlayerColorSender(relay, initial = null) {
  let pc = packPlayerColor(initial);
  let sent;
  function publish() {
    if (pc == null || pc === sent || typeof relay !== 'function') return pc;
    sent = pc;
    relay({ pc });
    return pc;
  }
  return {
    get pc() { return pc; },
    set(next) {
      pc = next == null || next === '' ? null : packPlayerColor(next);
      return publish();
    },
    announce() { return publish(); },
  };
}
