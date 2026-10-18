// SteamID64 values shared with the named-servers access-role check.
// 7656119 followed by 10 digits. The same test the other branch uses.

import { steamIdOf } from '../providers/steam-id.mjs';

const STEAM64 = /^7656119[0-9]{10}$/;

export { steamIdOf };

export function parseSteamIdList(value, name) {
  const ids = [];
  for (const part of String(value ?? '').split(',')) {
    const id = part.trim();
    if (!id) continue;
    if (!STEAM64.test(id)) throw Error(`${name} entry is not a steamid64: ${id}`);
    ids.push(id);
  }
  return Object.freeze([...new Set(ids)]);
}

export function steamIdFromPayload(data) {
  if (!data || typeof data !== 'object') return '';
  return steamIdOf(data.account_id) || steamIdOf(data.steam_id) || steamIdOf(data.steamid64) || steamIdOf(data.steamId);
}
