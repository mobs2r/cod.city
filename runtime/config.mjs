import { onionOrigin } from './transport.mjs';
import { parseOriginList, parseServerKeys, privateServiceOrigin } from './match-origin.mjs';
import { parseMatchServers, serverNameOf } from './match-servers.mjs';
import { createPrivateKey } from 'node:crypto';
import { parseAdminAccountIds } from './access-role.mjs';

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
    matchTicketKey: env.CODCITY_MATCH_TICKET_KEY || null,
    // Bearer for the web-to-worker proxy and the HMAC on internal
    // admin, presence, and ticket consume. Never the ticket key and never
    // the match-report signing key.
    matchProxyKey: optionalSecret(env.CODCITY_MATCH_PROXY_KEY, 'CODCITY_MATCH_PROXY_KEY'),
    matchServerKey: optionalSecret(env.CODCITY_MATCH_SERVER_KEY, 'CODCITY_MATCH_SERVER_KEY'),
    matchServerKeys: parseServerKeys(env.CODCITY_MATCH_SERVER_KEYS),
    // Ed25519 PKCS8 (base64) for v1 match reports. Not a request header.
    ...signingKeyOf(env.CODCITY_MATCH_SIGNING_KEY, env.CODCITY_MATCH_SIGNING_KEY_ID, serverNameOf(env.CODCITY_SERVER_NAME)),
    progressionSecret: env.CODCITY_PROGRESSION_SECRET || null,
    serverName: serverNameOf(env.CODCITY_SERVER_NAME),
    matchServers: parseMatchServers(env.CODCITY_MATCH_SERVERS),
    webUrl: env.CODCITY_WEB_URL ? originOf(env.CODCITY_WEB_URL, 'CODCITY_WEB_URL') : null,
    // Used only when Omerta's access-role endpoint is not live yet. Empty by default.
    adminAccountIds: parseAdminAccountIds(env.CODCITY_ADMIN_ACCOUNT_IDS),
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
    // Omerta Chat only: X-CodCity-Key and the session cookie. A match worker
    // must not set this. Match tickets use CODCITY_MATCH_TICKET_KEY.
    codcityApiSecret: env.CODCITY_API_SECRET || null,
    authCookieDomain: env.CODCITY_AUTH_COOKIE_DOMAIN || '',
    illicitSiteUrl: originOf(env.ILLICIT_SITE_URL || DEFAULTS.ILLICIT_SITE_URL, 'ILLICIT_SITE_URL'),
    omertaUrl: originOf(env.OMERTA_URL || DEFAULTS.OMERTA_URL, 'OMERTA_URL'),
    instanceName: (env.INSTANCE_NAME || 'cod.city').replace(/[<>&"']/g, '').slice(0, 40) || 'cod.city',
  });
}

// Hosted instances must name their Illicit API explicitly: sign-in, access and
// coins all depend on it. Local development falls back to the public default.
function signingKeyOf(value, keyId, serverName) {
  if (!value && !keyId) return { matchSigningKey: null, matchSigningKeyId: null };
  if (!value || !keyId) throw Error('Set both CODCITY_MATCH_SIGNING_KEY and CODCITY_MATCH_SIGNING_KEY_ID.');
  const id = String(keyId);
  if (!/^[a-z][a-z0-9-]{0,31}:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) throw Error('CODCITY_MATCH_SIGNING_KEY_ID must look like alpha:2026-10.');
  const server = id.slice(0, id.indexOf(':'));
  if (serverName && server !== serverName) throw Error('CODCITY_MATCH_SIGNING_KEY_ID must start with CODCITY_SERVER_NAME.');
  try { createPrivateKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'pkcs8' }); }
  catch { throw Error('CODCITY_MATCH_SIGNING_KEY must be a PKCS8 Ed25519 private key, base64.'); }
  return { matchSigningKey: value, matchSigningKeyId: id };
}

function requireSecret(value, name) {
  if (typeof value !== 'string' || value.length < 24) throw Error(`${name} is not set. Use a distinct random value of at least 24 characters.`);
}
function optionalSecret(value, name) {
  if (!value) return null;
  if (typeof value !== 'string' || value.length < 24) throw Error(`${name} must be at least 24 characters.`);
  return value;
}

export function assertDeployable(config) {
  if (!config.hosted) return config;
  if (config.matchService) {
    if (config.codcityApiSecret) throw Error('A match worker must not set CODCITY_API_SECRET. Set CODCITY_MATCH_TICKET_KEY instead.');
    requireSecret(config.matchTicketKey, 'CODCITY_MATCH_TICKET_KEY');
    if (!config.serverName) throw Error('CODCITY_SERVER_NAME is not set. Use the server name, such as alpha.');
    if (!config.webUrl) throw Error('CODCITY_WEB_URL is not set. Point it at the cod.city web service.');
    if (!config.matchOrigins.length) throw Error('CODCITY_MATCH_ORIGINS is not set. Include https://cod.city, https://www.cod.city, and each match hostname.');
    if (!config.matchProxyKey && !config.matchServerKey) throw Error('Set CODCITY_MATCH_PROXY_KEY, or CODCITY_MATCH_SERVER_KEY for this server. Do not send CODCITY_MATCH_TICKET_KEY as the proxy bearer.');
    if (config.matchProxyKey && config.matchProxyKey === config.matchTicketKey) throw Error('CODCITY_MATCH_PROXY_KEY must differ from CODCITY_MATCH_TICKET_KEY.');
    if (config.matchServerKey && config.matchServerKey === config.matchTicketKey) throw Error('CODCITY_MATCH_SERVER_KEY must differ from CODCITY_MATCH_TICKET_KEY.');
    if (!config.matchSigningKey) throw Error('CODCITY_MATCH_SIGNING_KEY is not set. Each match server signs its reports with its own Ed25519 key.');
    return config;
  }
  if (!config.illicitApiConfigured) {
    throw Error('ILLICIT_API_URL is not set. cod.city needs the Illicit API for sign-in and access; set ILLICIT_API_URL (see .env.example).');
  }
  requireSecret(config.codcityApiSecret, 'CODCITY_API_SECRET');
  if (config.matchServers.length || config.matchServerUrl || config.matchInternalUrl) {
    requireSecret(config.matchTicketKey, 'CODCITY_MATCH_TICKET_KEY');
    requireSecret(config.matchProxyKey, 'CODCITY_MATCH_PROXY_KEY');
  }
  if (config.matchServers.length > 1) {
    const missing = config.matchServers.filter(server => !config.matchServerKeys.has(server.name)).map(server => server.name);
    if (missing.length) throw Error(`CODCITY_MATCH_SERVER_KEYS must include ${missing.join(', ')} when more than one match server is configured.`);
  }
  const seen = new Map();
  for (const [name, value] of [['CODCITY_API_SECRET', config.codcityApiSecret], ['CODCITY_MATCH_TICKET_KEY', config.matchTicketKey], ['CODCITY_MATCH_PROXY_KEY', config.matchProxyKey]]) {
    if (!value) continue;
    if (seen.has(value)) throw Error(`${name} must differ from ${seen.get(value)}.`);
    seen.set(value, name);
  }
  for (const [server, secret] of config.matchServerKeys) {
    if (seen.has(secret) && seen.get(secret) !== 'CODCITY_MATCH_PROXY_KEY') throw Error(`CODCITY_MATCH_SERVER_KEYS secret for ${server} must differ from ${seen.get(secret)}.`);
  }
  return config;
}

// Values the browser may see. No keys.
export function publicConfig(config) {
  // When this process proxies to a match service, the browser stays on this origin.
  const matchProxied = !config.matchService && Boolean(config.matchInternalUrl || config.matchServerUrl);
  return {
    instanceName: config.instanceName, illicitApiUrl: config.illicitApiUrl, illicitSiteUrl: config.illicitSiteUrl, omertaUrl: config.omertaUrl,
    matchServerUrl: matchProxied ? null : config.matchServerUrl, matchProxied, serverName: config.serverName,
    matchServers: config.matchServers.map(server => ({ name: server.name, host: server.host, origin: server.origin })),
  };
}
