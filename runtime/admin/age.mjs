// Fresh 18+ check. The owner does not skip it.
// A confirmed missing route ({ "error": "route_missing" }) may turn the
// feature off, and only from the startup probe. A request-time error, timeout,
// 404, or malformed body denies that request. It never turns the feature off.

const DEFAULT_MAX_AGE_SECONDS = 24 * 60 * 60;
const ADULT_CACHE_MS = 5 * 60 * 1000;
const DENIAL_CACHE_MS = 30 * 1000;

export function ageFresh(checkedAt, now, maxAgeSeconds) {
  const at = Date.parse(checkedAt || '');
  if (!Number.isFinite(at)) return false;
  const current = now();
  return at <= current + 60_000 && current - at <= maxAgeSeconds * 1000;
}

function routeMissing(result) {
  return result?.data?.error === 'route_missing' || result?.data?.result === 'route_missing';
}

function probeMissing(result) {
  return result?.status === 404 || routeMissing(result);
}

export function createAgeCheck({ client, mode, setting = 'auto', gates = false, maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS, now = Date.now, log = console } = {}) {
  // CODCITY_OMERTA_GATES is off until Omerta ships the route. The startup
  // probe is the only place a 404 or route_missing can turn the check off.
  const enabled = gates === true && (setting === 'on' || (setting !== 'off' && mode === 'illicit'));
  let featureOff = setting === 'off' || !enabled;
  let routesMissing = false;
  const cache = new Map();

  async function lookup(identity) {
    if (!client?.legacyReady || !identity?.accountId) return { unavailable: true };
    let result;
    try {
      result = await client.call({
        method: 'GET', auth: 'legacy',
        path: `/api/integrations/codcity/age/${encodeURIComponent(identity.accountId)}`,
      });
    } catch { return { unavailable: true }; }
    if (result.notShared) return { notShared: true };
    if (result.ok && typeof result.data?.adult === 'boolean' && result.data?.checked_at != null) return { data: result.data };
    return { unavailable: true };
  }

  return {
    // Boot probe only. A per-account 404 never reaches this and never flips featureOff.
    async probe() {
      if (!enabled || setting === 'off' || featureOff) return { featureOff, routesMissing };
      if (!client?.legacyReady) return { featureOff, routesMissing };
      let result;
      try {
        result = await client.call({
          method: 'GET', auth: 'legacy',
          path: '/api/integrations/codcity/age/probe',
        });
      } catch (error) {
        log.warn?.(`[cod.city] Age probe failed (${error?.message || 'unavailable'}). The 18+ check stays on and fails closed.`);
        return { featureOff, routesMissing };
      }
      if (probeMissing(result) && setting !== 'on') {
        featureOff = true;
        routesMissing = true;
        const line = '[cod.city] AGE ROUTE MISSING: startup probe of /api/integrations/codcity/age/probe returned 404 or route_missing. The 18+ check stays off until restart. This is not decided per request.';
        console.error(line);
        log.error?.(line);
      }
      return { featureOff, routesMissing };
    },
    async check(identity) {
      if (!enabled || featureOff) return { ok: true, enforced: false, source: 'off' };
      const key = String(identity?.accountId || '');
      const hit = key ? cache.get(key) : null;
      if (hit && now() - hit.at < hit.ttl) return hit.value;
      const result = await lookup(identity);
      let value;
      if (result.unavailable) value = { ok: false, enforced: true, reason: 'age', source: 'unavailable' };
      else if (result.notShared) value = { ok: false, enforced: true, reason: 'age', source: 'not-shared' };
      else {
        const adult = result.data?.adult === true;
        const fresh = ageFresh(result.data?.checked_at, now, maxAgeSeconds);
        if (!adult || !fresh) value = { ok: false, enforced: true, reason: 'age', source: fresh ? 'underage' : 'stale' };
        else value = { ok: true, enforced: true, source: 'fresh' };
      }
      if (key) cache.set(key, { at: now(), ttl: value.ok ? ADULT_CACHE_MS : DENIAL_CACHE_MS, value });
      return value;
    },
  };
}
