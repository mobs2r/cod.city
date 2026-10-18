import { REQUIRED_DISCS } from '../web/disc-identity.mjs';
import { REQUIRED_TITLES } from '../web/access-policy.mjs';

const CODES = new Set(REQUIRED_DISCS.map(disc => disc.discCode));
const EMPTY = Object.freeze({ schema: 1, complete: false, standing: 'unavailable', trustBand: null, discs: [], failOpen: false, expiresAt: 0 });

// Omerta is the source of truth. This cache only avoids a round-trip on every
// asset byte. A review-band account is refreshed sooner (soft friction).
export function createDiscEntitlementCache({ load, now = Date.now, ttlMs = 60000, reviewTtlMs = 15000, failOpenMs = 600000 } = {}) {
  const fresh = new Map(), lastGood = new Map();
  const cache = {
    async get(linkId) {
      const hit = fresh.get(linkId);
      if (hit && hit.until > now()) return hit.value;
      try {
        const value = normalizeDiscEntitlement(await load(linkId), now());
        if (value.standing === 'banned') {
          // Drop any fail-open grant. A later Omerta outage must not serve bytes.
          cache.invalidate(linkId);
          fresh.set(linkId, { value, until: now() + ttlMs });
          return value;
        }
        fresh.set(linkId, { value, until: now() + (value.trustBand === 'review' ? reviewTtlMs : ttlMs) });
        if (value.complete && value.standing === 'clear') lastGood.set(linkId, { value, until: now() + failOpenMs });
        return value;
      } catch {
        const kept = lastGood.get(linkId);
        if (kept && kept.until > now()) return { ...kept.value, standing: 'unavailable', failOpen: true, expiresAt: now() + 120000 };
        return { ...EMPTY };
      }
    },
    invalidate(linkId) { fresh.delete(linkId); lastGood.delete(linkId); },
  };
  return cache;
}

export function normalizeDiscEntitlement(value, now = Date.now()) {
  const discs = [], seen = new Set();
  for (const row of Array.isArray(value?.discs) ? value.discs.slice(0, 8) : []) {
    const spec = REQUIRED_DISCS.find(disc => disc.discCode === row?.disc_code);
    if (!spec || seen.has(spec.discCode) || row.title_id !== spec.titleId || !/^[0-9a-f]{64}$/.test(row.internal_id || '')) continue;
    seen.add(spec.discCode);
    discs.push({ discCode: spec.discCode, titleId: spec.titleId, title: spec.title, internalId: row.internal_id, boundAt: typeof row.bound_at === 'string' ? row.bound_at.slice(0, 40) : null });
  }
  const standing = value?.standing === 'banned' || value?.banned === true ? 'banned' : value?.standing === 'clear' ? 'clear' : 'unavailable';
  const trustBand = ['trusted', 'neutral', 'review', 'low'].includes(value?.trust?.band) ? value.trust.band : null;
  const complete = REQUIRED_DISCS.every(disc => seen.has(disc.discCode));
  return { schema: 1, complete, standing, trustBand, discs, failOpen: false, expiresAt: complete ? now + 120000 : 0 };
}

// Disc ownership is another way through hasGameAccess. It is also what
// establishes hosted delivery. A ban leaves the rows in place but does not
// grant play or delivery. Xbox-only grants stay delivery-not-established.
export function applyDiscEntitlement(status, entitlement, now = Date.now()) {
  if (!entitlement || entitlement.schema !== 1) return status;
  status.discs = {
    status: entitlement.complete ? 'verified' : 'incomplete',
    standing: entitlement.standing,
    failOpen: entitlement.failOpen === true,
    expiresAt: entitlement.expiresAt,
    bound: entitlement.discs.map(disc => ({ discCode: disc.discCode, titleId: disc.titleId, internalId: disc.internalId })),
  };
  if (status.accountVerified !== true || status.identity?.sessionShared !== true) return status;
  if (!entitlement.complete || entitlement.standing === 'banned' || !(entitlement.expiresAt > now)) return status;
  const titles = { ...(status.access?.titles ?? {}) };
  for (const spec of REQUIRED_DISCS) {
    if (titles[spec.titleId]?.status === 'verified') continue;
    titles[spec.titleId] = { provider: 'disc', status: 'verified', expiresAt: entitlement.expiresAt };
  }
  const verified = REQUIRED_TITLES.every(title => titles[title]?.status === 'verified');
  status.access = {
    status: verified ? 'verified' : (status.access?.status === 'developer' ? 'developer' : 'locked'),
    requiredTitles: [...REQUIRED_TITLES],
    expiresAt: verified ? Math.min(...REQUIRED_TITLES.map(title => titles[title].expiresAt)) : 0,
    titles,
  };
  status.assetDeliveryPermission = 'established';
  status.automaticHostedAssets = true;
  return status;
}

// Browser payloads. Trust score, band, and review status stay on the server.
export function browserDiscEntitlement(entitlement) {
  const standing = entitlement?.standing === 'banned' || entitlement?.standing === 'clear' ? entitlement.standing : 'unavailable';
  return {
    schema: 1,
    complete: entitlement?.complete === true,
    standing,
    failOpen: entitlement?.failOpen === true,
    expiresAt: entitlement?.expiresAt || 0,
    discs: Array.isArray(entitlement?.discs) ? entitlement.discs.map(disc => ({
      discCode: disc.discCode, titleId: disc.titleId, title: disc.title, internalId: disc.internalId, boundAt: disc.boundAt ?? null,
    })) : [],
  };
}

export function discDeliveryOpen(entitlement) {
  // Banned accounts keep their rows but do not receive new asset bytes.
  // standing "unavailable" is the fail-open path for discs they already own.
  return entitlement?.complete === true && entitlement.standing !== 'banned';
}

export function discBindAllowed(entitlement) {
  if (entitlement?.standing === 'banned') return { ok: false, statusCode: 403, error: 'A global ban blocks new disc verification. Unlink still works if you are selling a disc.' };
  if (entitlement?.standing !== 'clear' || entitlement?.failOpen === true) return { ok: false, statusCode: 503, error: 'Account standing could not be confirmed. New disc verification is closed until it is.' };
  return { ok: true, review: entitlement.trustBand === 'review' };
}

export function createRateLimit(now = Date.now) {
  const hits = new Map();
  return function allow(key, limit, windowMs) {
    const time = now();
    const recent = (hits.get(key) ?? []).filter(at => time - at < windowMs);
    if (recent.length >= limit) { hits.set(key, recent); return false; }
    recent.push(time);
    if (hits.size > 5000) hits.delete(hits.keys().next().value);
    hits.set(key, recent);
    return true;
  };
}

export { CODES as DISC_CODES };
