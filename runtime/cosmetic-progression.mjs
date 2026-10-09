import { DEFAULT_COSMETIC_UNLOCK_POLICY, normalizeVerifiedProgress } from '../web/cosmetic-unlocks.mjs';
import { ILLICIT_API_ORIGIN } from './access-status.mjs';

const accountId = account => account?.verified === true && typeof account.account_id === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(account.account_id) ? account.account_id : null;

// Optional, read-only server adapter. No ledger writes, purchases or coin rewards.
// Never return or accept this API key in browser code or request bodies.
export function createOmertaCoinReader({ apiKey = null, origin = ILLICIT_API_ORIGIN, fetchImpl = globalThis.fetch, timeoutMs = 3000 } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15000) throw Error('Invalid balance timeout.');
  return async account => {
    const id = accountId(account);
    if (!id || typeof apiKey !== 'string' || !apiKey || typeof fetchImpl !== 'function') return null;
    const controller = new AbortController();
    let timer;
    try {
      const timeout = new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve(null); }, timeoutMs); });
      const load = (async () => {
        const response = await fetchImpl(`${origin}/api/private/balance/${encodeURIComponent(id)}`, {
          method: 'GET', redirect: 'manual', signal: controller.signal, headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
        });
        if (!response || response.redirected || !response.ok || response.status >= 300 && response.status < 400) return null;
        const data = await response.json();
        if (data?.success !== true || data.exists !== true || data.account_id !== id || typeof data.balance !== 'number' || !Number.isFinite(data.balance) || data.balance < 0) return null;
        return data.balance;
      })().catch(() => null);
      return await Promise.race([load, timeout]);
    } finally { clearTimeout(timer); }
  };
}

// Authentication and gameplay totals MUST come from trusted server integrations.
// Default callbacks fail closed. This service never reads request.body, XP or coins.
export function createCosmeticProgressionService({ authenticateRequest = async () => null, readVerifiedProgress = async () => null,
  readCoinBalance = async () => null, policy = DEFAULT_COSMETIC_UNLOCK_POLICY } = {}) {
  if (![authenticateRequest, readVerifiedProgress, readCoinBalance].every(callback => typeof callback === 'function')) throw Error('Invalid trusted progression adapter.');
  return {
    async status(request) {
      let account = null;
      try { account = await authenticateRequest(request); } catch { /* Unavailable identity is unverified, never a grant. */ }
      const id = accountId(account);
      let progress = null, coinBalance = null;
      if (id) {
        const results = await Promise.allSettled([
          Promise.resolve().then(() => readVerifiedProgress(account)),
          Promise.resolve().then(() => readCoinBalance(account)),
        ]);
        if (results[0].status === 'fulfilled') progress = normalizeVerifiedProgress(results[0].value, id);
        if (results[1].status === 'fulfilled' && typeof results[1].value === 'number' && Number.isFinite(results[1].value) && results[1].value >= 0) coinBalance = results[1].value;
      }
      return { schema: 1, previewUnlocked: true, verified: id !== null, accountId: id, progress, coinBalance, policy,
        economy: 'read-only-no-rewards-or-spending', progression: progress ? 'verified-server-gameplay' : 'unverified' };
    },
  };
}
