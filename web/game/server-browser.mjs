// Community server list for the multiplayer menu. Favourites stay on this
// device. Ping is measured in the browser. Nothing here talks to a database.

const FAV_KEY = 'cod.city.server-favs.v1';
const PAGE = 4;

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

export function casualRegion() {
  const offset = -new Date().getTimezoneOffset() / 60;
  if (offset <= -4 && offset >= -10) return 'na';
  if (offset <= 3 && offset >= -3) return 'eu';
  if (offset >= 4 && offset <= 12) return 'apac';
  return '';
}

export function readFavourites(storage) {
  try {
    const saved = JSON.parse(storage?.getItem(FAV_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.map(name => text(name, 32).toLowerCase()).filter(name => /^[a-z][a-z0-9-]{0,31}$/.test(name)).slice(0, 40);
  } catch { return []; }
}

export function writeFavourite(storage, name, on) {
  const id = text(name, 32).toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) return readFavourites(storage);
  const next = readFavourites(storage).filter(entry => entry !== id);
  if (on) next.unshift(id);
  try { storage?.setItem(FAV_KEY, JSON.stringify(next.slice(0, 40))); } catch { /* private mode */ }
  return next;
}

export function sanitizeServer(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = text(raw.name, 32).toLowerCase();
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(name)) return null;
  let origin = '';
  if (typeof raw.origin === 'string' && raw.origin) {
    try {
      const url = new URL(raw.origin);
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) origin = url.origin;
    } catch { origin = ''; }
  }
  const tags = [];
  for (const tag of Array.isArray(raw.tags) ? raw.tags : []) {
    const clean = text(tag, 16);
    if (clean && !tags.includes(clean)) tags.push(clean);
  }
  const players = Number(raw.players);
  const maxPlayers = Number(raw.maxPlayers);
  return {
    id: name,
    name,
    title: text(raw.title, 40) || name,
    map: text(raw.mapName || raw.map, 40) || '—',
    mapId: text(raw.map, 32),
    mode: text(raw.mode, 24) || 'tdm',
    players: Number.isInteger(players) && players >= 0 && players <= 64 ? players : 0,
    maxPlayers: Number.isInteger(maxPlayers) && maxPlayers >= 1 && maxPlayers <= 64 ? maxPlayers : 18,
    tags,
    region: text(raw.region, 12),
    origin,
    host: text(raw.host, 80),
    password: raw.password === true,
    official: raw.official === true,
    ping: null,
  };
}

export async function loadCommunityServers(fetcher = fetch) {
  const response = await fetcher('/api/community/servers', { cache: 'no-store', credentials: 'same-origin' });
  if (!response?.ok) return [];
  const data = await response.json();
  return (Array.isArray(data?.servers) ? data.servers : []).map(sanitizeServer).filter(Boolean);
}

export async function measurePing(server, fetcher = fetch) {
  const origin = server?.origin;
  if (!origin && !server?.official) return null;
  const url = origin ? origin + '/api/community/ping' : '/api/community/ping';
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const timer = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(2500) : undefined;
  try {
    const response = await fetcher(url, { cache: 'no-store', mode: origin ? 'cors' : 'same-origin', signal: timer });
    if (!response?.ok) return null;
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
    return Math.max(1, Math.round(elapsed));
  } catch { return null; }
}

export function filterServers(servers, { filter = 'all', favourites = [], page = 0 } = {}) {
  const favs = new Set(favourites);
  const rows = (servers || []).filter(server => {
    if (filter === 'favourites') return favs.has(server.name);
    if (filter === '24/7') return server.tags.includes('24/7');
    if (filter === 'chaos') return server.tags.includes('chaos');
    if (filter === 'community') return server.tags.includes('community') && !server.official;
    return true;
  });
  const size = PAGE;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const safe = Math.max(0, Math.min(page, pages - 1));
  return { rows: rows.slice(safe * size, safe * size + size), page: safe, pages, total: rows.length };
}

export const SERVER_FILTERS = Object.freeze([
  { id: 'all', name: 'All servers' },
  { id: 'chaos', name: 'Chaos' },
  { id: '24/7', name: '24/7' },
  { id: 'community', name: 'Community' },
  { id: 'favourites', name: 'Favourites' },
]);
