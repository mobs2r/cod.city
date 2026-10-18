import { onionOrigin } from './transport.mjs';
import { parseOriginList, privateServiceOrigin } from './match-origin.mjs';

// Instance configuration. Every deployment-specific value is read here from the
// environment so another server admin can run their own cod.city instance by
// setting variables (Railway, Docker, a local .env) without editing code.
// Defaults point at the public cod.city / omerta.chat setup.

const DEFAULTS = Object.freeze({
  ILLICIT_API_URL: 'https://illicit.up.railway.app',
  ILLICIT_SITE_URL: 'https://illicit.page',
  OMERTA_URL: 'https://omerta.chat',
  LOCAL_PORT: 4173,
});

// An https origin (http only for loopback), without path, query or credentials.
export function originOf(value, name) {
  let url;
  try { url = new URL(value); } catch { throw Error(`${name} must be an absolute URL, got "${value}"`); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) throw Error(`${name} must use https`);
  if (url.username || url.password) throw Error(`${name} must not contain credentials`);
  return url.origin;
}
const list = value => String(value ?? '').split(',').map(s => s.trim()).filter(Boolean);
export function voiceIceServers(value = '') {
  if (!value) return [];
  let servers; try { servers = JSON.parse(value); } catch { throw Error('CODCITY_VOICE_ICE_SERVERS must be a JSON array'); }
  if (!Array.isArray(servers) || servers.length > 8) throw Error('Invalid voice ICE configuration');
  return servers.map(s => {
    const urls = typeof s.urls === 'string' ? [s.urls] : s.urls;
    if (!Array.isArray(urls) || !urls.length || urls.length > 4 || urls.some(url => typeof url !== 'string' || !/^(stun|stuns|turn|turns):[^\s]{1,256}$/.test(url))) throw Error('Invalid voice ICE URL');
    return { urls, ...(typeof s.username === 'string' ? { username: s.username.slice(0, 256) } : {}), ...(typeof s.credential === 'string' ? { credential: s.credential.slice(0, 512) } : {}) };
  });
}

export function loadConfig(env = process.env, args = []) {
  const portIndex = args.indexOf('--port');
  const hosted = Boolean(env.PORT);
  const port = portIndex >= 0 ? Number(args[portIndex + 1]) : Number(env.PORT || DEFAULTS.LOCAL_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error(`PORT must be a port number, got "${env.PORT}"`);
  return Object.freeze({
    port,
    // Container hosts (Railway) inject PORT and need a non-loopback bind.
    host: env.HOST || (hosted ? '0.0.0.0' : '127.0.0.1'),
    hosted,
    matchServerUrl: env.CODCITY_MATCH_URL ? originOf(env.CODCITY_MATCH_URL, 'CODCITY_MATCH_URL') : null,
    matchInternalUrl: env.CODCITY_MATCH_INTERNAL_URL ? privateServiceOrigin(env.CODCITY_MATCH_INTERNAL_URL, 'CODCITY_MATCH_INTERNAL_URL') : null,
    matchOrigins: parseOriginList(env.CODCITY_MATCH_ORIGINS),
    matchService: env.CODCITY_MATCH_SERVICE === '1',
    assetCdnOrigin: env.CODCITY_ASSET_CDN_ORIGIN ? originOf(env.CODCITY_ASSET_CDN_ORIGIN, 'CODCITY_ASSET_CDN_ORIGIN') : null,
    assetRelease: String(env.CODCITY_ASSET_RELEASE || '').replace(/^\/+|\/+$/g, ''),
    bunnyTokenAuthKey: env.BUNNY_TOKEN_AUTH_KEY || null,
    voiceIceServers: voiceIceServers(env.CODCITY_VOICE_ICE_SERVERS),
    // Hostnames allowed to open the matchmaking WebSocket when hosted.
    publicHosts: list(env.PUBLIC_HOSTS ?? env.RAILWAY_PUBLIC_DOMAIN),
    // Optional Tor mirror address from the Illicit onion gateway.
    onionUrl: onionOrigin(env.ONION_URL),
    // Illicit API: identity (Steam/Xbox/PSN sign-in) and the omerta.chat coin ledger.
    illicitApiUrl: originOf(env.ILLICIT_API_URL || DEFAULTS.ILLICIT_API_URL, 'ILLICIT_API_URL'),
    illicitApiConfigured: Boolean(env.ILLICIT_API_URL),
    // Server-only key for read-only coin balances. Never sent to the browser.
    illicitApiKey: env.ILLICIT_API_KEY || null,
    // Dedicated shared key for the Omerta <-> Cod.City launch, locker and
    // match service. It also seals Cod.City's opaque local session cookie.
    codcityApiSecret: env.CODCITY_API_SECRET || null,
    authCookieDomain: env.CODCITY_AUTH_COOKIE_DOMAIN || '',
    illicitSiteUrl: originOf(env.ILLICIT_SITE_URL || DEFAULTS.ILLICIT_SITE_URL, 'ILLICIT_SITE_URL'),
    omertaUrl: originOf(env.OMERTA_URL || DEFAULTS.OMERTA_URL, 'OMERTA_URL'),
    instanceName: (env.INSTANCE_NAME || 'cod.city').replace(/[<>&"']/g, '').slice(0, 40) || 'cod.city',
  });
}

// Hosted instances must name their Illicit API explicitly: sign-in, access and
// coins all depend on it. Local development falls back to the public default.
export function assertDeployable(config) {
  if (config.hosted && !config.illicitApiConfigured) {
    throw Error('ILLICIT_API_URL is not set. cod.city needs the Illicit API for sign-in and access; set ILLICIT_API_URL (see .env.example).');
  }
  if (config.hosted && (!config.codcityApiSecret || config.codcityApiSecret.length < 24)) {
    throw Error('CODCITY_API_SECRET is not set. cod.city needs the same dedicated secret configured on Omerta Chat.');
  }
  return config;
}

// Values the browser may see. No keys.
export function publicConfig(config) {
  // When this process proxies to a match service, the browser stays on this origin.
  const matchProxied = !config.matchService && Boolean(config.matchInternalUrl || config.matchServerUrl);
  return { instanceName: config.instanceName, illicitApiUrl: config.illicitApiUrl, illicitSiteUrl: config.illicitSiteUrl, omertaUrl: config.omertaUrl, matchServerUrl: matchProxied ? null : config.matchServerUrl, matchProxied };
}
