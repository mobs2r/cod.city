// Omerta role checks for match-server admin. The owner satisfies any role inside
// core.has_role, so cod.city asks only for the admin role on product cod.city.
// Only a 404 means the endpoint is not live yet. That uses the fallback
// steamid64 list. Any other error denies the role. A successful answer is
// authoritative.

const STEAM64 = /^7656119[0-9]{10}$/;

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
  if (!data || typeof data !== 'object') return { allowed: false, role: null };
  const roles = Array.isArray(data.roles) ? data.roles.filter(role => typeof role === 'string') : [];
  const role = typeof data.role === 'string' ? data.role
    : data.owner === true ? 'owner'
    : data.admin === true ? 'admin'
    : roles.includes('owner') ? 'owner'
    : roles.includes('admin') ? 'admin'
    : '';
  const allowed = data.allowed === true || role === 'owner' || role === 'admin';
  return { allowed, role: role || null };
}

// lookup(steamId) resolves the Omerta response. A 404 means the route is not
// deployed yet, and only then is the fallback steamid64 list used. Any other
// error denies the role. A successful { allowed: false } is also a denial.
export function createAccessRole({ lookup, fallbackIds = [], now = () => Date.now(), ttl = 60_000, errorTtl = 15_000 } = {}) {
  const cache = new Map();
  const fallback = new Set(fallbackIds);
  return {
    async decide(steamId) {
      const id = steamIdOf(steamId);
      if (!id) return { allowed: false, role: null, source: 'invalid' };
      const hit = cache.get(id);
      if (hit && now() - hit.at < hit.ttl) return hit.value;
      try {
        const value = roleAllowsAdmin(await lookup(id));
        const decision = { allowed: value.allowed, role: value.role, source: 'omerta' };
        cache.set(id, { at: now(), ttl, value: decision });
        return decision;
      } catch (error) {
        if (error?.statusCode === 404) {
          const allowed = fallback.has(id);
          const decision = { allowed, role: allowed ? 'fallback' : null, source: 'fallback' };
          cache.set(id, { at: now(), ttl: errorTtl, value: decision });
          return decision;
        }
        const decision = { allowed: false, role: null, source: 'error' };
        cache.set(id, { at: now(), ttl: errorTtl, value: decision });
        return decision;
      }
    },
  };
}
