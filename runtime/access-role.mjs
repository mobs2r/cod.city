// GET /api/integrations/codcity/access-role/:link returns {allowed, role}.
// Grant only when allowed === true and role is owner or admin. The role is
// the rank: owner outranks admin. Anything else denies. Never call
// /api/private/*. Only a 404 uses the temporary owner steamid64 plus
// CODCITY_ADMIN_ACCOUNT_IDS. No other status uses that list. A denial is
// not cached.

const STEAM64 = /^7656119[0-9]{10}$/;
// TODO: remove OWNER_STEAM_ID from the 404 fallback once Omerta's access-role route is live.
export const OWNER_STEAM_ID = '76561199041513241';
const MAX_TTL = 60_000;
const RANK_IMMUNITY = Object.freeze({ admin: 80, owner: 100 });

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
  const denied = { allowed: false, role: null, rank: null, immunity: 0 };
  if (!data || typeof data !== 'object' || data.allowed !== true) return denied;
  if (data.role !== 'owner' && data.role !== 'admin') return denied;
  return { allowed: true, role: data.role, rank: data.role, immunity: RANK_IMMUNITY[data.role] };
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
          return { allowed: false, role: null, rank: null, immunity: 0, source: 'omerta' };
        }
        const decision = { allowed: true, role: value.role, rank: value.rank, immunity: value.immunity, source: 'omerta' };
        cache.set(cacheKey, { at: now(), ttl: allowTtl, value: decision });
        return decision;
      } catch (error) {
        cache.delete(cacheKey);
        if (error?.statusCode === 404) {
          const allowed = Boolean(steamId) && fallback.has(steamId);
          const decision = allowed
            ? { allowed: true, role: 'admin', rank: 'admin', immunity: RANK_IMMUNITY.admin, source: 'fallback' }
            : { allowed: false, role: null, rank: null, immunity: 0, source: 'fallback' };
          if (allowed) cache.set(cacheKey, { at: now(), ttl: allowTtl, value: decision });
          return decision;
        }
        return { allowed: false, role: null, rank: null, immunity: 0, source: 'error' };
      }
    },
  };
}
