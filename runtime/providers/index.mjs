import { REQUIRED_TITLES } from '../../web/access-policy.mjs';
import { createHttpLicenseProvider } from './platform-http.mjs';
import { createPastPortProvider, pastPortBaseUrl } from './pastport.mjs';
import { createSteamProvider } from './steam.mjs';

function flag(value) { return value === '1' || value === 'true'; }

export function createLicenseProviders(env = process.env, { fetchImpl = globalThis.fetch, log = console, now = Date.now } = {}) {
  const configuredUrl = String(env.CODCITY_PASTPORT_URL || '').trim();
  const parsedUrl = pastPortBaseUrl(configuredUrl);
  if (configuredUrl && !parsedUrl.ok) {
    log.error?.(`[cod.city] CODCITY_PASTPORT_URL is set but invalid (${parsedUrl.reason}). PastPort stays off and disc stays not-licensed.`);
  }
  const pastport = createPastPortProvider({
    enabled: flag(env.CODCITY_PROVIDER_PASTPORT),
    baseUrl: parsedUrl.ok ? parsedUrl.url : '',
    verifyKeys: env.CODCITY_PASTPORT_VERIFY_KEYS || '',
    keyId: env.CODCITY_PASTPORT_KEY_ID || '',
    privateKey: env.CODCITY_PASTPORT_KEY || '',
    clientId: env.CODCITY_PASTPORT_CLIENT_ID || '',
    webhookKeyId: env.CODCITY_PASTPORT_WEBHOOK_KEY_ID || '',
    webhookSecret: env.CODCITY_PASTPORT_WEBHOOK_SECRET || '',
    fetchImpl,
    now,
  });
  const providers = [
    createSteamProvider({ enabled: flag(env.CODCITY_PROVIDER_STEAM), webApiKey: env.STEAM_WEB_API_KEY || '', appIds: env.CODCITY_STEAM_APP_IDS || '', fetchImpl, log }),
    createHttpLicenseProvider({ id: 'xbox', provider: 'xbox', enabled: flag(env.CODCITY_PROVIDER_XBOX), endpoint: env.CODCITY_XBOX_LICENSE_URL || '', token: env.CODCITY_XBOX_LICENSE_TOKEN || '', idField: 'xuid', fetchImpl }),
    createHttpLicenseProvider({ id: 'psn', provider: 'psn', enabled: flag(env.CODCITY_PROVIDER_PSN), endpoint: env.CODCITY_PSN_LICENSE_URL || '', token: env.CODCITY_PSN_LICENSE_TOKEN || '', idField: 'psnId', fetchImpl }),
    pastport,
  ];
  return {
    providers,
    pastport,
    describe() { return providers.map(provider => ({ id: provider.id, provider: provider.provider, enabled: provider.enabled === true })); },
    async verify(account) {
      const titles = new Map();
      const reports = [];
      let optedOut = false;
      for (const provider of providers) {
        if (!provider.enabled) { reports.push({ id: provider.id, provider: provider.provider, status: 'disabled', titles: [] }); continue; }
        const result = await provider.verify(account);
        if (result.optedOut) optedOut = true;
        reports.push({ id: provider.id, provider: result.provider, status: result.status, titles: result.optedOut ? [] : result.titles, optedOut: result.optedOut === true });
        if (result.status === 'unavailable' || result.status === 'not-licensed' && provider.id === 'pastport' && !result.titles?.length) continue;
        for (const title of result.titles || []) {
          if (title.status === 'verified' && REQUIRED_TITLES.includes(title.id) && !titles.has(title.id)) {
            titles.set(title.id, { id: title.id, status: 'verified', provider: result.provider });
          }
        }
      }
      const list = REQUIRED_TITLES.map(id => titles.get(id) || { id, status: 'missing', provider: null });
      const licensed = REQUIRED_TITLES.every(id => titles.has(id));
      return { licensed, titles: list, reports, optedOut, unavailable: false };
    },
    webhook(headers, raw, path) { return pastport.webhook(headers, raw, path); },
  };
}
