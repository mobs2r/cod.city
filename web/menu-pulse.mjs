// Live menu lines from endpoints the server already exposes.
// Counts are labeled as standings or the open lobby. Nothing here invents
// an online population, and player names from the boards are never repeated.
// Credit: Illicit / cod.city.

export const MENU_TIPS = Object.freeze([
  'Arrows browse the shelf. Enter opens the focused channel.',
  'Page Up and Page Down turn the channel pages.',
  'Space picks a channel up. Enter places it on an empty slot.',
  'A pointer click opens a channel. B steps back.',
  'On a gamepad, the D-pad moves and the face button confirms.',
  'Hold B in a match to open the emote wheel.',
  'The character screen turns your operative and plays an emote from the wheel.',
  'Back leaves a channel and returns to the shelf.',
  'Illicit / cod.city',
]);

const TIP_MS = 14000;

function count(value, max) {
  return Number.isInteger(value) && value >= 0 && value <= max ? value : null;
}

function zombieLine(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter(row => count(row?.partySize, 4) >= 1 && count(row?.completedRounds, 99999) !== null);
  if (!list.length) return '';
  const stamped = list.filter(row => Number.isSafeInteger(row.startedAt));
  const row = (stamped.length ? stamped : list).slice().sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
  const people = row.partySize === 1 ? '1 player' : row.partySize + ' players';
  const label = stamped.length ? 'Recent verified Kino run' : 'Best verified Kino run';
  return label + ': ' + people + ' · ' + row.completedRounds + ' rounds';
}

function tdmLine(rows) {
  if (!Array.isArray(rows)) return '';
  const rated = rows.filter(row => Number.isFinite(row?.rating) && row.rating >= 0 && row.rating < 100000);
  if (!rated.length) return rows.length ? '' : 'Verified TDM standings: none yet';
  const top = rated.slice().sort((a, b) => b.rating - a.rating)[0];
  return 'Verified TDM board: ' + rated.length + ' listed · top rating ' + Math.round(top.rating);
}

export function menuPulseLines({ competitive = null, boards = null, lobby = null, searching = null } = {}) {
  const lines = [];
  if (competitive && typeof competitive.available === 'boolean') lines.push(competitive.available ? 'Dedicated test server: ready' : 'Dedicated test server: offline');
  const tdm = tdmLine(boards?.tdm);
  if (tdm) lines.push(tdm);
  else if (boards?.error) lines.push('Verified standings: unavailable');
  const recent = zombieLine(boards?.zombies);
  if (recent) lines.push(recent);
  const lobbyCount = count(lobby, 18);
  if (lobbyCount !== null) lines.push('Lobby: ' + lobbyCount + (lobbyCount === 1 ? ' player' : ' players'));
  const need = count(searching, 18);
  if (need !== null) lines.push(need > 0 ? 'Searching: ' + need + ' more needed' : 'Searching for a match');
  return lines;
}

export function menuTickerExtras(lines, now = Date.now()) {
  const tip = MENU_TIPS[Math.floor(Math.max(0, Number(now) || 0) / TIP_MS) % MENU_TIPS.length];
  const extra = Array.isArray(lines) ? lines : [];
  return [tip, ...extra].filter(line => typeof line === 'string' && line.length > 0 && line.length <= 180).slice(0, 8);
}

let pulse = { competitive: null, boards: null };

export function rememberMenuPulse(value) {
  pulse = value && typeof value === 'object' ? { competitive: value.competitive ?? null, boards: value.boards ?? null } : { competitive: null, boards: null };
}

export function currentPulseLines(mm) {
  const phase = mm?.phase;
  return menuPulseLines({
    competitive: pulse.competitive, boards: pulse.boards,
    lobby: phase === 'lobby' && Array.isArray(mm.players) ? mm.players.length : null,
    searching: phase === 'searching' ? mm.need : null,
  });
}

async function readJson(fetcher, url) {
  try {
    const response = await fetcher(url, { cache: 'no-store', credentials: 'same-origin' });
    if (!response?.ok) return null;
    return await response.json();
  } catch { return null; }
}

export async function loadMenuPulse(fetcher = fetch) {
  const competitive = await readJson(fetcher, '/api/competitive');
  const tdmBody = await readJson(fetcher, '/api/leaderboards?' + new URLSearchParams({ mode: 'tdm', limit: '5' }));
  const zmBody = await readJson(fetcher, '/api/leaderboards?' + new URLSearchParams({ mode: 'zombies', map: 'zombie_theater', partySize: '1', limit: '3' }));
  const rows = body => body && body.authority === 'dedicated' && Array.isArray(body.rows) ? body.rows : null;
  const tdm = rows(tdmBody), zombies = rows(zmBody);
  return {
    competitive: competitive && competitive.authority === 'dedicated' && typeof competitive.available === 'boolean' ? competitive : null,
    boards: { tdm, zombies, error: tdm === null && zombies === null },
  };
}
