// Emote rules mirror omerta.chat (crabcoin-api server.js normalizeEmoteName,
// publicSteamEmotePayload, chatProviderImageUrl; index.html renderChatBody):
// names are lowercase snake case, tokens are :name: with up to 40 word
// characters, and each emote draws the image Omerta resolved for it. Steam
// emoticon URLs are case-sensitive, so rebuilding them from the normalized
// name loses most images (and B1 has its own icon).
export const EMOTE_TOKEN = /:([a-zA-Z0-9_]{1,40}):/g;
const EMOTE_CODE = /^:[a-zA-Z0-9_]{1,40}:$/;
const PROVIDERS = new Set(['steam', 'twitch', 'kick', 'discord', 'telegram']);
export const B1_EMOTE_ICON_URL = 'https://images.guns.lol/721920c5c16b94fbe460e95f201414f587469750/l0aryR.png';
export function normalizeEmoteName(value) {
  return String(value ?? '').trim().replace(/^:+|:+$/g, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase().slice(0, 40);
}
// Omerta's last-resort Steam image when a row has no economy icon.
export const emoteUrl = name => {
  const clean = /^:?[A-Za-z0-9_\- ]{1,80}:?$/.test(String(name ?? '')) ? normalizeEmoteName(name) : '';
  return clean ? `https://community.cloudflare.steamstatic.com/economy/emoticon/${encodeURIComponent(clean)}` : null;
};
const STEAM_CDN = /^(?:community\.steamstatic\.com|(?:community|cdn|shared)\.(?:cloudflare|fastly|akamai)\.steamstatic\.com|steamcommunity-a\.akamaihd\.net|steamcdn-a\.akamaihd\.net)$/i;
function steamEconomyImageUrl(value) {
  value = String(value ?? '').trim();
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && STEAM_CDN.test(url.hostname) && !url.username && !url.password && !/[\s"'<>\\]/.test(value)) return value.slice(0, 300);
  } catch { /* inventory rows sometimes store the economy hash alone */ }
  return /^[a-zA-Z0-9/_\-.]+$/.test(value) && !value.includes('..') ? `https://community.cloudflare.steamstatic.com/economy/image/${value}`.slice(0, 300) : '';
}
// apiOrigin is the Omerta API origin (Telegram stickers are proxied there);
// without it a Telegram image is accepted only on its proxy path.
export function emoteImageUrl(row, { apiOrigin = null } = {}) {
  const provider = String(row?.provider || 'steam').toLowerCase(), name = normalizeEmoteName(row?.name ?? row?.emote_name);
  if (!name || !PROVIDERS.has(provider)) return '';
  const icon = row?.iconUrl ?? row?.icon_url ?? row?.url;
  if (provider === 'steam') return name === 'b1' ? B1_EMOTE_ICON_URL : steamEconomyImageUrl(icon) || emoteUrl(name);
  try {
    const url = new URL(String(icon ?? '').trim()), host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    const twitchHost = host === 'static-cdn.jtvnw.net' || host.endsWith('.jtvnw.net') || host === 'cdn.betterttv.net' || host.endsWith('.betterttv.net') || host === 'cdn.7tv.app' || host.endsWith('.7tv.app');
    const ok = provider === 'twitch' ? twitchHost
      : provider === 'kick' ? host === 'kick.com' || host.endsWith('.kick.com') || host.endsWith('.kickcdn.com')
      : provider === 'discord' ? host === 'cdn.discordapp.com' && /^\/emojis\/\d{15,25}\.webp$/.test(url.pathname)
      : /^\/api\/emotes\/telegram\/[a-f0-9]{32}$/.test(url.pathname) && !url.search && (!apiOrigin || url.origin === new URL(apiOrigin).origin);
    return ok ? url.toString().slice(0, 500) : '';
  } catch { return ''; }
}
// One shape for Omerta's rows, the /api/account/emotes response and relayed
// chat: { name, code, url, provider }.
export function emoteEntry(row, options) {
  const name = normalizeEmoteName(row?.name ?? row?.emote_name), url = emoteImageUrl(row, options);
  if (!name || !url || (row?.count !== undefined && !(Number(row.count) > 0))) return null;
  const code = EMOTE_CODE.test(row?.code) && normalizeEmoteName(row.code) === name ? row.code : name === 'b1' ? ':B1:' : `:${name}:`;
  return { name, code, url, provider: String(row?.provider || 'steam').toLowerCase() };
}
export function chatText(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim().slice(0, 240) : '';
}
export function emoteLibrary(rows, options) {
  const owned = new Map();
  for (const row of Array.isArray(rows) ? rows : []) { const entry = emoteEntry(row, options); if (entry && !owned.has(entry.name)) owned.set(entry.name, entry); }
  return [...owned.values()];
}
// Owned emotes that appear in the text (Omerta caps a message at 20).
export function ownedTokens(text, library) {
  const owned = new Map(library.map(e => [e.name, e]));
  const names = [...new Set([...String(text ?? '').matchAll(EMOTE_TOKEN)].map(m => normalizeEmoteName(m[1])))];
  return names.map(n => owned.get(n)).filter(Boolean).slice(0, 20);
}
// Splits text into strings and emote entries, like Omerta's renderChatBody.
export function chatParts(text, emotes) {
  text = String(text ?? '');
  const map = new Map(emoteLibrary(emotes).map(e => [e.name, e])), parts = [];
  let at = 0;
  for (const m of text.matchAll(EMOTE_TOKEN)) {
    const emote = map.get(normalizeEmoteName(m[1]));
    if (!emote) continue;
    if (m.index > at) parts.push(text.slice(at, m.index));
    parts.push({ ...emote, token: m[0] }); at = m.index + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}
const NAME_FONT = /^[a-z][a-z0-9 -]{0,49}$/i;
const NAME_COLOR = /^#[0-9a-f]{6}$/i;
// Presentation only. Defaults stay off the wire so an untouched profile does not
// look like a synced Omerta account, and CSS/URL values never become a font or color.
export function relayNameStyle(value) {
  if (!value || typeof value !== 'object') return null;
  const color = typeof value.color === 'string' && NAME_COLOR.test(value.color) ? value.color.toLowerCase() : '';
  const font = typeof value.font === 'string' && NAME_FONT.test(value.font.trim()) ? value.font.trim() : '';
  const style = {};
  if (color && color !== '#e4ebdb') style.color = color;
  if (font && font.toLowerCase() !== 'arial') style.font = font;
  return style.color || style.font ? style : null;
}
const CHAT_COLOR_KEYS = ['color', 'profileNameColor', 'profile_name_color', 'nameColor', 'name_color', 'chatColor', 'chat_color'];
const CHAT_FONT_KEYS = ['font', 'profileNameFont', 'profile_name_font', 'nameFont', 'name_font', 'chatFont', 'chat_font'];
const pick = (node, keys) => keys.map(key => node?.[key]).find(value => value != null && value !== '');
// Omerta's existing cod.city payloads (ticket redeem identity/locker, and
// GET /api/integrations/codcity/loadout/:id) do not currently include a chat
// name color or font. This reads them when they show up on those same objects.
// Until a field is present, callers keep the local profile and then team
// color + Arial. #e4ebdb and Arial are the unset defaults and are not treated
// as a custom Omerta style.
//
// Omerta would need to add, on the loadout body and on ticket redeem
// `identity` or `locker`:
//   chat: { color: "#rrggbb", font: "Font Name" }
// Aliases accepted on chat, profile, settings, nameStyle, or the object itself:
//   color / profileNameColor / profile_name_color / nameColor / name_color / chatColor / chat_color
//   font / profileNameFont / profile_name_font / nameFont / name_font / chatFont / chat_font
// Fonts are one CSS family name (letters, digits, spaces, hyphens). Colors are
// #rrggbb. Bold, glow, gradient, and per-message colors are not applied; Omerta
// would need explicit fields for those before the feed can use them.
export function readOmertaChatStyle(source) {
  if (!source || typeof source !== 'object') return null;
  const nodes = [source.chat, source.profile, source.settings, source.nameStyle, source.name_style, source.identity, source.locker, source.customization, source].filter(node => node && typeof node === 'object');
  for (const node of nodes) {
    const style = relayNameStyle({ color: pick(node, CHAT_COLOR_KEYS), font: pick(node, CHAT_FONT_KEYS) });
    if (style) return style;
  }
  return null;
}
export function sameChatTeam(playlist, a, b) {
  if (playlist === 'director') return a.role === b.role;
  if (playlist === 'zombies' || playlist === 'survival_coop') return true;
  return a.id === b.id || !!a.team && a.team === b.team;
}
