// GET /api/integrations/codcity/access-role/:link returns {allowed, role}.
// Grant only when allowed === true and role is owner or admin. The role is
// the rank: owner outranks admin. A 404, an error, a timeout, or any other
// non-200 denies everyone, including the owner. Never call /api/private/*.
// A denial is not cached.

const STEAM64 = /^7656119[0-9]{10}$/;
const MAX_TTL = 60_000;
const RANK_IMMUNITY = Object.freeze({ admin: 80, owner: 100 });

export function steamIdOf(value) {
  const text = String(value ?? '').trim();
  return STEAM64.test(text) ? text : '';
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

// Cache for omerta.adminRole only. That method is the Illicit match-admin
// authorizer. This factory is not a second adminRole.
// lookup(linkId) resolves GET /api/integrations/codcity/access-role/:link.
// Only a 200 with allowed === true and role owner or admin grants. Anything
// else, including a 404, denies and is not cached. Allows cache for at most 60s.
export function createAccessRole({ lookup, now = () => Date.now(), ttl = MAX_TTL } = {}) {
  const allowTtl = Math.min(MAX_TTL, Math.max(0, ttl));
  const cache = new Map();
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
      } catch {
        cache.delete(cacheKey);
        return { allowed: false, role: null, rank: null, immunity: 0, source: 'error' };
      }
    },
  };
}
