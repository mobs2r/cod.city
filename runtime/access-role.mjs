// Omerta role checks for match-server admin. Grant only when the integrations
// route returns allowed === true. The role string is ignored, so a staff
// role is not promoted. Never call /api/private/*.
// Only a 404 means the endpoint is not live yet. That uses the fallback
// steamid64 list, which always includes the owner id below. Any other error
// denies the role. A successful { allowed: false } is a denial and is not cached.

const STEAM64 = /^7656119[0-9]{10}$/;
export const OWNER_STEAM_ID = '76561199041513241';
const MAX_TTL = 60_000;

export function steamIdOf(value) {
  const text = String(value ?? '').trim();
  return STEAM64.test(text) ? text : '';
}

export function parseAdminAccountIds(value) {
  const ids = [];
  for (const part of String(value ?? '').split(',')) {
    const id = part.trim();
    if (!id) continue;
    if (!STEAM64.test(id)) throw Error(`CODCITY_ADMIN_ACCOUNT_IDS entry is not a steamid64: ${id}`);
    ids.push(id);
  }
  return Object.freeze([...new Set(ids)]);
}

export function steamIdFromPayload(data) {
  if (!data || typeof data !== 'object') return '';
  return steamIdOf(data.account_id) || steamIdOf(data.steam_id) || steamIdOf(data.steamid64) || steamIdOf(data.steamId);
}

export function roleAllowsAdmin(data) {
  if (!data || typeof data !== 'object' || typeof data.allowed !== 'boolean') return { allowed: false, role: null };
  return { allowed: data.allowed === true, role: typeof data.role === 'string' ? data.role : null };
}

// lookup(linkId) resolves GET /api/integrations/codcity/access-role/:link.
// A 404 uses the fallback steamid64 list. Allows cache for at most 60s.
// A denial drops any cached allow and is not stored.
export function createAccessRole({ lookup, fallbackIds = [], now = () => Date.now(), ttl = MAX_TTL } = {}) {
  const allowTtl = Math.min(MAX_TTL, Math.max(0, ttl));
  const cache = new Map();
  const fallback = new Set([OWNER_STEAM_ID, ...fallbackIds].map(steamIdOf).filter(Boolean));
  return {
    async decide(subject) {
      const linkId = subject && typeof subject === 'object' ? String(subject.linkId || '') : '';
      const steamId = steamIdOf(typeof subject === 'string' ? subject : subject?.steamId);
      const cacheKey = linkId || steamId;
      if (!cacheKey) return { allowed: false, role: null, source: 'invalid' };
      const hit = cache.get(cacheKey);
      if (hit && now() - hit.at < hit.ttl) return hit.value;
      try {
        const value = roleAllowsAdmin(await lookup(linkId || steamId));
        if (value.allowed !== true) {
          cache.delete(cacheKey);
          return { allowed: false, role: null, source: 'omerta' };
        }
        const decision = { allowed: true, role: value.role, source: 'omerta' };
        cache.set(cacheKey, { at: now(), ttl: allowTtl, value: decision });
        return decision;
      } catch (error) {
        cache.delete(cacheKey);
        if (error?.statusCode === 404) {
          const allowed = Boolean(steamId) && fallback.has(steamId);
          const decision = { allowed, role: allowed ? 'fallback' : null, source: 'fallback' };
          if (allowed) cache.set(cacheKey, { at: now(), ttl: allowTtl, value: decision });
          return decision;
        }
        return { allowed: false, role: null, source: 'error' };
      }
    },
  };
}
