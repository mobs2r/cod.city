import { REQUIRED_TITLES } from '../../web/access-policy.mjs';
import { steamIdOf } from './steam-id.mjs';

// Public Steam store app ids. CoD 3 has no Steam release; PastPort covers that
// disc. Override with CODCITY_STEAM_APP_IDS=cod4:7940,waw:10090,...
const DEFAULT_APP_IDS = Object.freeze({
  cod4: 7940,
  waw: 10090,
  'black-ops': 42700,
  mw3: 42680,
});

export function parseSteamAppIds(value) {
  const ids = { ...DEFAULT_APP_IDS };
  if (!value) return ids;
  for (const part of String(value).split(',')) {
    const [title, raw] = part.split(':').map(item => item.trim());
    const appId = Number(raw);
    if (REQUIRED_TITLES.includes(title) && Number.isInteger(appId) && appId > 0) ids[title] = appId;
  }
  return ids;
}

export function createSteamProvider({ enabled = false, webApiKey = '', appIds = '', fetchImpl = globalThis.fetch, log = console } = {}) {
  const ready = enabled === true && typeof webApiKey === 'string' && webApiKey.length >= 8;
  const map = parseSteamAppIds(appIds);
  let privateLogged = false;
  return {
    id: 'steam',
    provider: 'steam',
    enabled: ready,
    async verify(account) {
      const empty = { titles: [], provider: 'steam' };
      const steamId = steamIdOf(account?.steamId);
      if (!ready) return { ...empty, status: enabled ? 'not-configured' : 'disabled' };
      if (!steamId) return { ...empty, status: 'no-account' };
      const url = new URL('https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/');
      url.searchParams.set('key', webApiKey);
      url.searchParams.set('steamid', steamId);
      url.searchParams.set('format', 'json');
      url.searchParams.set('include_played_free_games', '1');
      try {
        const response = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(7000), headers: { Accept: 'application/json' } });
        if (!response.ok || response.redirected) return { ...empty, status: 'unavailable' };
        const data = await response.json();
        const games = data?.response?.games;
        if (!Array.isArray(games)) {
          if (!privateLogged) { privateLogged = true; log.warn?.('[cod.city] Steam ownership returned no game list. Private profiles are not treated as owners.'); }
          return { ...empty, status: 'unavailable' };
        }
        const owned = new Set(games.map(game => game?.appid));
        const titles = [];
        for (const title of REQUIRED_TITLES) {
          if (map[title] && owned.has(map[title])) titles.push({ id: title, status: 'verified' });
        }
        return { titles, provider: 'steam', status: 'checked' };
      } catch {
        return { ...empty, status: 'unavailable' };
      }
    },
  };
}
