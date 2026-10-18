import { onionOrigin } from './transport.mjs';
import { parseOriginList, parseServerKeys, privateServiceOrigin } from './match-origin.mjs';
import { parseMatchServers, serverNameOf } from './match-servers.mjs';
import { createPrivateKey } from 'node:crypto';

// Instance configuration. Every deployment-specific value is read here from the
// environment so another server admin can run their own cod.city instance by
// setting variables (Railway, Docker, a local .env) without editing code.
// Illicit and Omerta origins stay unset until the operator sets them.

const DEFAULTS = Object.freeze({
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
    // Unset keeps public match servers off. 1 waits for eligibility 200 or 403.
    publicMatch: env.CODCITY_PUBLIC_MATCH === '1',
    // Public Ed25519 keys, keyid=base64. Not a secret. Empty until set.
    ...parseSigningPubkeys(env.CODCITY_MATCH_SIGNING_PUBKEYS),
    assetCdnOrigin: env.CODCITY_ASSET_CDN_ORIGIN ? originOf(env.CODCITY_ASSET_CDN_ORIGIN, 'CODCITY_ASSET_CDN_ORIGIN') : null,
    assetRelease: String(env.CODCITY_ASSET_RELEASE || '').replace(/^\/+|\/+$/g, ''),
    bunnyTokenAuthKey: env.BUNNY_TOKEN_AUTH_KEY || null,
    voiceIceServers: voiceIceServers(env.CODCITY_VOICE_ICE_SERVERS),
    // Hostnames allowed to open the matchmaking WebSocket when hosted.
    publicHosts: list(env.PUBLIC_HOSTS ?? env.RAILWAY_PUBLIC_DOMAIN),
    // Optional Tor mirror address from the Illicit onion gateway.
    onionUrl: onionOrigin(env.ONION_URL),
    // Illicit API. Unset means standalone: no call to a hosted Illicit origin.
    illicitApiUrl: env.ILLICIT_API_URL ? originOf(env.ILLICIT_API_URL, 'ILLICIT_API_URL') : null,
    illicitApiConfigured: Boolean(env.ILLICIT_API_URL),
    mode: env.ILLICIT_API_URL ? 'illicit' : 'standalone',
    // Server-only key for read-only coin balances. Never sent to the browser.
    illicitApiKey: env.ILLICIT_API_KEY || null,
    // Omerta Chat only: X-CodCity-Key and the session cookie. A match worker
    // must not set this. Match tickets use CODCITY_MATCH_TICKET_KEY.
    codcityApiSecret: env.CODCITY_API_SECRET || null,
    sessionSecret: env.CODCITY_SESSION_SECRET || null,
    operatorKeyId: env.CODCITY_OPERATOR_KEY_ID || null,
    operatorKeySecret: env.CODCITY_OPERATOR_KEY_SECRET || null,
    authCookieDomain: env.CODCITY_AUTH_COOKIE_DOMAIN || '',
    illicitSiteUrl: env.ILLICIT_SITE_URL ? originOf(env.ILLICIT_SITE_URL, 'ILLICIT_SITE_URL') : null,
    omertaUrl: env.OMERTA_URL ? originOf(env.OMERTA_URL, 'OMERTA_URL') : null,
    publicOrigin: env.CODCITY_PUBLIC_ORIGIN ? originOf(env.CODCITY_PUBLIC_ORIGIN, 'CODCITY_PUBLIC_ORIGIN') : null,
    instanceName: (env.INSTANCE_NAME || 'cod.city').replace(/[<>&"']/g, '').slice(0, 40) || 'cod.city',
  });
}

// Hosted instances must name their Illicit API explicitly: sign-in, access and
// coins all depend on it. Local development falls back to the public default.
const KEY_ID = /^[a-z][a-z0-9-]{0,31}:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
function signingOff(warning) {
  return { matchSigningKey: null, matchSigningKeyId: null, matchSigningWarning: warning };
}

function parseSigningPubkeys(value) {
  const empty = warning => ({ matchSigningPubkeys: new Map(), matchPubkeyWarning: warning });
  if (typeof value !== 'string' || !value.trim()) return empty(null);
  const keys = new Map();
  const perServer = new Map();
  for (const part of value.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) return empty('CODCITY_MATCH_SIGNING_PUBKEYS entries are keyid=base64. Match reporting is off.');
    const id = trimmed.slice(0, eq);
    if (!KEY_ID.test(id)) return empty('CODCITY_MATCH_SIGNING_PUBKEYS key id must look like alpha:2026-10. Match reporting is off.');
    const bytes = Buffer.from(trimmed.slice(eq + 1), 'base64');
    if (bytes.length !== 32) return empty('CODCITY_MATCH_SIGNING_PUBKEYS value must be a raw 32-byte Ed25519 public key. Match reporting is off.');
    const server = id.slice(0, id.indexOf(':'));
    const count = (perServer.get(server) || 0) + 1;
    if (count > 2) return empty(`CODCITY_MATCH_SIGNING_PUBKEYS has more than two key ids for ${server}. Match reporting is off.`);
    perServer.set(server, count);
    if (keys.has(id)) return empty(`CODCITY_MATCH_SIGNING_PUBKEYS repeats ${id}. Match reporting is off.`);
    keys.set(id, bytes);
  }
  return { matchSigningPubkeys: keys, matchPubkeyWarning: null };
}

// A bad or incomplete signing key disables reporting. It does not throw:
// the rest of the process still boots.
function signingKeyOf(value, keyId, serverName) {
  if (!value && !keyId) return signingOff(null);
  if (!value || !keyId) return signingOff('Set both CODCITY_MATCH_SIGNING_KEY and CODCITY_MATCH_SIGNING_KEY_ID, or neither. Reporting is off.');
  const id = String(keyId);
  if (!KEY_ID.test(id)) return signingOff('CODCITY_MATCH_SIGNING_KEY_ID must look like alpha:2026-10. Reporting is off.');
  if (!serverName) return signingOff('CODCITY_SERVER_NAME is required when a match signing key is set. Reporting is off.');
  const server = id.slice(0, id.indexOf(':'));
  if (server !== serverName) return signingOff('CODCITY_MATCH_SIGNING_KEY_ID must start with CODCITY_SERVER_NAME. Reporting is off.');
  let key;
  try { key = createPrivateKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'pkcs8' }); }
  catch { return signingOff('CODCITY_MATCH_SIGNING_KEY must be a PKCS8 Ed25519 private key, base64. Reporting is off.'); }
  if (key.asymmetricKeyType !== 'ed25519') return signingOff('CODCITY_MATCH_SIGNING_KEY must be an Ed25519 private key. Reporting is off.');
  return { matchSigningKey: value, matchSigningKeyId: id, matchSigningWarning: null };
}

function optionalSecret(value, name) {
  if (!value) return null;
  if (typeof value !== 'string' || value.length < 24) throw Error(`${name} must be at least 24 characters.`);
  return value;
}

function secretOk(value) {
  return typeof value === 'string' && value.length >= 24;
}
function finishDeploy(config, warnings, { matchReady, matchReporting, disable }) {
  for (const warning of warnings) console.error(`MATCH SERVERS DISABLED: ${warning}`);
  return Object.freeze({
    ...config,
    matchReady: Boolean(matchReady),
    matchReporting: Boolean(matchReporting),
    matchWarnings: Object.freeze([...warnings]),
    ...(disable ? { matchServers: Object.freeze([]), matchServerUrl: null, matchInternalUrl: null } : {}),
  });
}

// Hosted web still requires ILLICIT_API_URL and CODCITY_API_SECRET, same as main.
// Missing match or signing settings do not throw. They turn match servers,
// tickets, and reporting off and leave the rest of the site up.
export function assertDeployable(config) {
  const blocking = [];
  const notes = [];
  if (config.matchSigningWarning) notes.push(config.matchSigningWarning);
  if (config.matchPubkeyWarning) notes.push(config.matchPubkeyWarning);
  if (config.matchService) {
    if (config.codcityApiSecret) blocking.push('A match worker must not set CODCITY_API_SECRET. Remove it. Match tickets use CODCITY_MATCH_TICKET_KEY.');
    if (!secretOk(config.matchTicketKey)) blocking.push('CODCITY_MATCH_TICKET_KEY is not set. Match tickets are off.');
    if (!config.serverName) blocking.push('CODCITY_SERVER_NAME is not set. Match servers are off.');
    if (!config.webUrl) blocking.push('CODCITY_WEB_URL is not set. Match servers are off.');
    if (!config.matchOrigins.length) blocking.push('CODCITY_MATCH_ORIGINS is not set. Match servers are off.');
    if (!config.matchProxyKey && !config.matchServerKey) blocking.push('Set CODCITY_MATCH_PROXY_KEY, or CODCITY_MATCH_SERVER_KEY for this server. Match servers are off.');
    if (config.matchProxyKey && config.matchTicketKey && config.matchProxyKey === config.matchTicketKey) blocking.push('CODCITY_MATCH_PROXY_KEY must differ from CODCITY_MATCH_TICKET_KEY. Match servers are off.');
    if (config.matchServerKey && config.matchTicketKey && config.matchServerKey === config.matchTicketKey) blocking.push('CODCITY_MATCH_SERVER_KEY must differ from CODCITY_MATCH_TICKET_KEY. Match servers are off.');
    if (config.matchSigningWarning) blocking.push(config.matchSigningWarning);
    else if (!config.matchSigningKey) blocking.push('CODCITY_MATCH_SIGNING_KEY is not set. Match reporting is off.');
    const ready = blocking.length === 0;
    return finishDeploy(config, [...blocking, ...notes.filter(note => !blocking.includes(note))], {
      matchReady: ready,
      matchReporting: ready && Boolean(config.matchSigningKey),
      disable: false,
    });
  }
  if (config.hosted && !config.matchService) {
    if (config.mode === 'standalone' && !secretOk(config.sessionSecret)) {
      throw Error('CODCITY_SESSION_SECRET is not set. A hosted standalone instance needs a random value of at least 24 characters. See docs/self-hosting.md.');
    }
    if (config.mode === 'illicit') {
      const legacy = secretOk(config.codcityApiSecret);
      const operator = Boolean(config.operatorKeyId) && secretOk(config.operatorKeySecret);
      if (!legacy && !operator) {
        throw Error('Set CODCITY_API_SECRET or both CODCITY_OPERATOR_KEY_ID and CODCITY_OPERATOR_KEY_SECRET. See docs/illicit-operator-keys.md.');
      }
    }
  }
  const match = Boolean(config.matchServers.length || config.matchServerUrl || config.matchInternalUrl);
  if (match) {
    if (!secretOk(config.matchTicketKey)) blocking.push('CODCITY_MATCH_TICKET_KEY is not set. Match servers and tickets are off.');
    if (!secretOk(config.matchProxyKey)) blocking.push('CODCITY_MATCH_PROXY_KEY is not set. Match servers and tickets are off.');
    if (config.matchServers.length > 1) {
      const missing = config.matchServers.filter(server => !config.matchServerKeys.has(server.name)).map(server => server.name);
      if (missing.length) blocking.push(`CODCITY_MATCH_SERVER_KEYS must include ${missing.join(', ')} when more than one match server is configured. Match servers are off.`);
    }
    if (secretOk(config.matchTicketKey) && config.matchTicketKey === config.codcityApiSecret) blocking.push('CODCITY_MATCH_TICKET_KEY must differ from CODCITY_API_SECRET. Match servers are off.');
    if (secretOk(config.matchProxyKey) && (config.matchProxyKey === config.codcityApiSecret || config.matchProxyKey === config.matchTicketKey)) blocking.push('CODCITY_MATCH_PROXY_KEY must differ from CODCITY_API_SECRET and CODCITY_MATCH_TICKET_KEY. Match servers are off.');
    for (const [server, secret] of config.matchServerKeys) {
      if (secret === config.codcityApiSecret || secret === config.matchTicketKey) blocking.push(`CODCITY_MATCH_SERVER_KEYS secret for ${server} must differ from the API secret and the ticket key. Match servers are off.`);
    }
    if (blocking.length === 0 && config.matchSigningPubkeys.size === 0 && !config.matchPubkeyWarning) notes.push('CODCITY_MATCH_SIGNING_PUBKEYS is unset. Match reporting is off.');
  }
  const blocked = match && blocking.length > 0;
  return finishDeploy(config, [...blocking, ...notes], {
    matchReady: match && !blocked,
    matchReporting: match && !blocked && config.matchSigningPubkeys.size > 0 && !config.matchPubkeyWarning,
    disable: blocked,
  });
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
