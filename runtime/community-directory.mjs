// In-memory community server list. Heartbeats expire. Nothing here is written
// to a table. Official names cannot be overwritten by a heartbeat.

const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const MAP_ID = /^[a-z0-9_]{1,32}$/;
const MODE = /^[a-z0-9_]{1,24}$/;
const REGION = /^[a-z0-9-]{0,12}$/;
const TAGS = new Set(['24/7', 'community', 'chaos', 'casual', 'custom', 'password', 'official']);

const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

export function createCommunityDirectory({ now = () => Date.now(), ttl = 45000, max = 400 } = {}) {
  const rows = new Map();
  const beats = new Map();

  function normalize(raw, { official = false } = {}) {
    const name = text(raw?.name, 32).toLowerCase();
    if (!NAME.test(name)) return { error: 'Server name is invalid.' };
    let origin = '';
    if (raw?.origin) {
      let url;
      try { url = new URL(String(raw.origin)); } catch { return { error: 'Origin is invalid.' }; }
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || (url.protocol === 'http:' && !local)) return { error: 'Origin must be https.' };
      origin = url.origin;
    }
    const tags = [];
    const source = Array.isArray(raw?.tags) ? raw.tags : String(raw?.tags ?? '').split(',');
    for (const tag of source) {
      const clean = text(tag, 16).toLowerCase();
      const canonical = clean === '247' || clean === '24/7' ? '24/7' : clean;
      if (TAGS.has(canonical) && !tags.includes(canonical)) tags.push(canonical);
    }
    if (official && !tags.includes('official')) tags.unshift('official');
    if (!tags.includes('casual')) tags.push('casual');
    const players = Number(raw?.players);
    const maxPlayers = Number(raw?.maxPlayers);
    const mode = text(raw?.mode, 24).toLowerCase();
    const map = text(raw?.map, 32).toLowerCase();
    return {
      row: {
        id: name,
        name,
        title: text(raw?.title, 40) || name,
        map: MAP_ID.test(map) ? map : '',
        mapName: text(raw?.mapName, 40),
        mode: MODE.test(mode) ? mode : 'tdm',
        players: Number.isInteger(players) && players >= 0 && players <= 64 ? players : 0,
        maxPlayers: Number.isInteger(maxPlayers) && maxPlayers >= 1 && maxPlayers <= 64 ? maxPlayers : 18,
        tags,
        region: REGION.test(text(raw?.region, 12).toLowerCase()) ? text(raw?.region, 12).toLowerCase() : '',
        origin,
        host: origin ? new URL(origin).host : '',
        password: raw?.password === true,
        official: official === true,
        at: now(),
      },
    };
  }

  return {
    upsert(raw, options = {}) {
      const made = normalize(raw, options);
      if (made.error) return made;
      const current = rows.get(made.row.name);
      if (current?.official && !options.official) return { error: 'That name is an official server.' };
      if (!current && rows.size >= max) return { error: 'The server list is full.' };
      rows.set(made.row.name, made.row);
      return { ok: true, server: { ...made.row } };
    },
    // One heartbeat per address per few seconds. Returns false when the caller should wait.
    allow(address, every = 4000) {
      const key = String(address || 'unknown').slice(0, 80);
      const previous = beats.get(key) ?? 0;
      if (now() - previous < every) return false;
      beats.set(key, now());
      if (beats.size > 2000) {
        for (const [id, at] of beats) if (now() - at > 60000) beats.delete(id);
      }
      return true;
    },
    list() {
      const fresh = [];
      for (const [id, row] of rows) {
        if (!row.official && now() - row.at > ttl) { rows.delete(id); continue; }
        fresh.push({ ...row, tags: row.tags.slice() });
      }
      fresh.sort((a, b) => Number(b.official) - Number(a.official) || b.players - a.players || a.name.localeCompare(b.name));
      return fresh;
    },
    get(name) {
      const row = rows.get(text(name, 32).toLowerCase());
      if (!row) return null;
      if (!row.official && now() - row.at > ttl) { rows.delete(row.name); return null; }
      return { ...row, tags: row.tags.slice() };
    },
  };
}
