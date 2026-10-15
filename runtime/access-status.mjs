// Server-owned status, not a client-side licence assertion. Steam/Xbox identity
// alone does not supply title entitlement or permission to redistribute assets.
// No provider credentials, account identities or fabricated grants are exposed.
import { REQUIRED_TITLES } from '../web/access-policy.mjs';
import { loadConfig } from './config.mjs';
export function accessStatus() {
  return {
    schema: 1,
    environment: 'local-development',
    accountVerified: false,
    automaticHostedAssets: false,
    assetDeliveryPermission: 'not-established',
    access: { status: 'locked', requiredTitles: [...REQUIRED_TITLES], expiresAt: 0, titles: {} },
    providers: {
      steam: { configured: false, status: 'publisher-ownership-access-required' },
      xbox: { configured: false, status: 'approved-entitlement-integration-required' },
      psn: { configured: false, status: 'approved-entitlement-integration-required' },
    },
  };
}

// ILLICIT_API_URL (runtime/config.mjs); the public Illicit API by default.
export const ILLICIT_API_ORIGIN = loadConfig().illicitApiUrl;
// Public provider availability only. No browser cookies or credentials are
// forwarded; signing in at Illicit does not prove a cod.city session or licence.
export function createIllicitStatusLoader({ fetchImpl = fetch, now = Date.now, origin = ILLICIT_API_ORIGIN } = {}) {
  let cached, expires = 0, pending;
  return async function load() {
    if (cached && now() < expires) return structuredClone(cached);
    if (!pending) pending = (async () => {
      const status = accessStatus();
      status.identity = { origin, status: 'unavailable', sessionShared: false };
      try {
        const response = await fetchImpl(origin + '/api/auth/config', {
          redirect: 'error', signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error('Illicit provider configuration unavailable.');
        const config = await response.json();
        if (!config.providers || typeof config.providers !== 'object') throw new Error('Invalid provider configuration.');
        status.identity.status = 'available';
        // Illicit's /auth/codcity runs Steam sign-in and returns here with a launch
        // ticket. Plain /auth/steam ends on the Omerta frontend instead.
        const codcitySignIn = config.codcity?.signIn === true && config.codcity.signInUrl === origin + '/auth/codcity';
        const xboxSignIn = config.codcity?.xboxSignIn === true && config.codcity.xboxSignInUrl === origin + '/auth/codcity?provider=xbox';
        for (const provider of ['steam', 'xbox', 'psn']) {
          const enabled = config.providers[provider]?.enabled === true;
          Object.assign(status.providers[provider], {
            signInAvailable: enabled,
            identityMethod: provider === 'steam' ? 'steam-openid' : provider === 'xbox' ? 'microsoft-account' : 'playstation-network',
            signInUrl: !enabled ? null : provider === 'steam' && codcitySignIn ? origin + '/auth/codcity' : provider === 'xbox' && xboxSignIn ? origin + '/auth/codcity?provider=xbox' : origin + '/auth/' + provider,
          });
        }
      } catch {
        for (const provider of ['steam', 'xbox', 'psn']) Object.assign(status.providers[provider], { signInAvailable: false, signInUrl: null });
      }
      cached = status; expires = now() + (status.identity.status === 'available' ? 60000 : 10000);
      return status;
    })().finally(() => { pending = null; });
    return structuredClone(await pending);
  };
}
