// Omerta owner/admin lookup. Same route as match-server admin (#35):
// GET /api/integrations/codcity/access-role/:link → { allowed, role }.
// Grant only when allowed === true AND role is owner or admin. The role
// sets the rank (owner above admin). Missing fields, any other role, or a
// non-200 deny. A denial is not cached. An allow caches for at most 60s.
// CODCITY_ROOT_ADMIN_IDS is a separate env root grant and is not applied here.

const ROLE_TTL_MS = 60 * 1000;
const LINK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function roleAddition(data) {
  if (!data || typeof data !== 'object' || data.allowed !== true) return null;
  if (data.role === 'owner' || data.role === 'admin') return data.role;
  return null;
}

export function createRoleLookup({ omerta, serverName = '', gates = false, now = Date.now, log = console } = {}) {
  const cache = new Map();

  async function fetchRole(linkId) {
    if (typeof omerta?.accessRole !== 'function') return null;
    try { return roleAddition(await omerta.accessRole(linkId)); }
    catch (error) {
      log.warn?.(`[cod.city] Omerta role lookup failed closed for ${linkId}: ${error?.message || 'unavailable'}`);
      return null;
    }
  }

  // A grant also requires the account to be linked and not banned. With the
  // gates off, HTTP 404 means the eligibility route is not deployed yet, so
  // the role route still answers. With the gates on, a 404 is not eligible.
  // Any other eligibility error grants nothing.
  async function eligible(linkId) {
    if (typeof omerta?.eligibility !== 'function') return true;
    try {
      const standing = await omerta.eligibility({ verified: true, linkId, server: serverName || undefined });
      if (!standing || standing.banned === true || standing.linked === false) return false;
      return true;
    } catch (error) {
      if (!gates && error?.statusCode === 404) return true;
      log.warn?.(`[cod.city] Eligibility refused a role grant for ${linkId}: ${error?.message || 'unavailable'}`);
      return false;
    }
  }

  return {
    ttl: ROLE_TTL_MS,
    // The rank to add, or null. Never a removal. The argument is an Omerta link id.
    async addition(linkId) {
      const id = String(linkId || '').trim();
      if (!LINK_ID.test(id)) return null;
      if (!(await eligible(id))) {
        cache.delete(id);
        return null;
      }
      const hit = cache.get(id);
      if (hit && now() - hit.at < ROLE_TTL_MS) return hit.add;
      try {
        const add = await fetchRole(id);
        if (add !== 'owner' && add !== 'admin') {
          cache.delete(id);
          return null;
        }
        cache.set(id, { at: now(), add });
        return add;
      } catch (error) {
        log.warn?.(`[cod.city] Role lookup failed closed: ${error?.message || 'unavailable'}`);
        cache.delete(id);
        return null;
      }
    },
    // Punitive actions need to know whether the lookup itself failed.
    // A missing method is not an error. A thrown lookup is.
    async inspect(linkId) {
      const id = String(linkId || '').trim();
      if (!LINK_ID.test(id)) return { ok: true, role: null, skipped: true };
      if (typeof omerta?.accessRole !== 'function') return { ok: true, role: null, skipped: true };
      try {
        const data = await omerta.accessRole(id);
        const role = roleAddition(data);
        return { ok: true, role };
      } catch (error) {
        log.warn?.(`[cod.city] Role lookup failed. Punitive action refused: ${error?.message || 'unavailable'}`);
        return { ok: false, error: true };
      }
    },
  };
}
