import { REQUIRED_TITLES } from '../../web/access-policy.mjs';

// Xbox and PSN verifiers are operator-supplied HTTPS endpoints. cod.city posts
// the platform id and accepts only explicit verified titles. A missing URL
// leaves the provider off. It never grants from a local disc header.

export function createHttpLicenseProvider({ id, provider, enabled = false, endpoint = '', token = '', idField, fetchImpl = globalThis.fetch } = {}) {
  let url;
  try { if (endpoint) url = new URL(endpoint); } catch { url = null; }
  const ready = enabled === true && url?.protocol === 'https:' && !url.username && !url.password;
  return {
    id,
    provider,
    enabled: ready,
    async verify(account) {
      const empty = { titles: [], provider };
      if (!ready) return { ...empty, status: enabled ? 'not-configured' : 'disabled' };
      const platformId = String(account?.[idField] || '').trim();
      if (!platformId) return { ...empty, status: 'no-account' };
      try {
        const response = await fetchImpl(url, {
          method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(7000),
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ accountId: account.accountId || null, [idField]: platformId }),
        });
        if (!response.ok || response.redirected) return { ...empty, status: 'unavailable' };
        const data = await response.json();
        const titles = [];
        for (const row of Array.isArray(data?.titles) ? data.titles : []) {
          if (REQUIRED_TITLES.includes(row?.id) && row.status === 'verified') titles.push({ id: row.id, status: 'verified' });
        }
        return { titles, provider, status: 'checked' };
      } catch {
        return { ...empty, status: 'unavailable' };
      }
    },
  };
}
