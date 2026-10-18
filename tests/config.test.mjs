import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { loadConfig, assertDeployable, publicConfig, originOf } from '../runtime/config.mjs';
import { trustedIllicitSignIn } from '../web/illicit-access.mjs';

test('local development runs on the public defaults without any variables', () => {
  const config = assertDeployable(loadConfig({}));
  assert.equal(config.port, 4173); assert.equal(config.host, '127.0.0.1'); assert.equal(config.hosted, false);
  assert.equal(config.mode, 'standalone'); assert.equal(config.illicitApiUrl, null); assert.equal(config.omertaUrl, null);
  assert.equal(loadConfig({}, ['--port', '4190']).port, 4190);
});

test('a hosted instance requires a session secret when standalone and an Omerta key when Illicit', () => {
  const api = 'a-secure-test-key-that-is-long';
  const ticket = 'c-secure-test-key-that-is-long';
  const proxy = 'd-secure-test-key-that-is-long';
  assert.throws(() => assertDeployable(loadConfig({ PORT: '8080' })), /CODCITY_SESSION_SECRET/);
  assert.equal(assertDeployable(loadConfig({ PORT: '8080', CODCITY_SESSION_SECRET: api })).mode, 'standalone');
  assert.throws(() => assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/' })), /CODCITY_API_SECRET/);
  const config = assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: api, RAILWAY_PUBLIC_DOMAIN: 'a.up.railway.app,b.example.test' }));
  assert.equal(config.host, '0.0.0.0'); assert.equal(config.illicitApiUrl, 'https://api.example.test');
  assert.deepEqual(config.publicHosts, ['a.up.railway.app', 'b.example.test']);
  const bareUrl = assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: api, CODCITY_MATCH_URL: 'https://match.example.test' }));
  assert.equal(bareUrl.matchReady, false);
  assert.equal(bareUrl.matchServerUrl, null);
  assert.match(bareUrl.matchWarnings.join('\n'), /CODCITY_MATCH_TICKET_KEY/);
  assert.match(bareUrl.matchWarnings.join('\n'), /CODCITY_MATCH_PROXY_KEY/);
  const missingProxy = assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: api, CODCITY_MATCH_TICKET_KEY: ticket, CODCITY_MATCH_SERVERS: 'alpha=https://alpha.cod.city' }));
  assert.equal(missingProxy.matchReady, false);
  assert.equal(missingProxy.matchServers.length, 0);
  assert.match(missingProxy.matchWarnings.join('\n'), /CODCITY_MATCH_PROXY_KEY/);
  const named = assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: api, CODCITY_MATCH_TICKET_KEY: ticket, CODCITY_MATCH_PROXY_KEY: proxy, CODCITY_MATCH_SERVERS: 'alpha=https://alpha.cod.city' }));
  assert.equal(named.matchReady, true);
  assert.equal(named.matchReporting, false);
  assert.match(named.matchWarnings.join('\n'), /CODCITY_MATCH_SIGNING_PUBKEYS/);
  const two = assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: api, CODCITY_MATCH_TICKET_KEY: ticket, CODCITY_MATCH_PROXY_KEY: proxy, CODCITY_MATCH_SERVERS: 'alpha=https://alpha.cod.city,bravo=https://bravo.cod.city' }));
  assert.equal(two.matchReady, false);
  assert.match(two.matchWarnings.join('\n'), /CODCITY_MATCH_SERVER_KEYS must include/);
  assert.equal(named.matchServers[0].host, 'alpha.cod.city');
  assert.equal(publicConfig(named).matchServers[0].origin, 'https://alpha.cod.city');
  assert.doesNotMatch(JSON.stringify(publicConfig(named)), new RegExp(ticket));
  assert.doesNotMatch(JSON.stringify(publicConfig(named)), new RegExp(proxy));
});

test('a hosted match worker keeps the Omerta secret off the process', () => {
  const ticket = 'c-secure-test-key-that-is-long';
  const proxy = 'd-secure-test-key-that-is-long';
  const signing = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  const worker = { PORT: '8080', CODCITY_MATCH_SERVICE: '1', CODCITY_MATCH_TICKET_KEY: ticket, CODCITY_MATCH_PROXY_KEY: proxy, CODCITY_SERVER_NAME: 'alpha', CODCITY_WEB_URL: 'https://cod.city', CODCITY_MATCH_ORIGINS: 'https://cod.city,https://www.cod.city,https://alpha.cod.city', CODCITY_MATCH_SIGNING_KEY: signing, CODCITY_MATCH_SIGNING_KEY_ID: 'alpha:2026-10' };
  const railwayWorker = assertDeployable(loadConfig({ PORT: '8080', CODCITY_MATCH_SERVICE: '1', CODCITY_API_SECRET: 'a-secure-test-key-that-is-long' }));
  assert.equal(railwayWorker.matchReady, false);
  assert.equal(railwayWorker.matchReporting, false);
  assert.match(railwayWorker.matchWarnings.join('\n'), /CODCITY_API_SECRET/);
  assert.match(railwayWorker.matchWarnings.join('\n'), /CODCITY_MATCH_TICKET_KEY/);
  const missingSign = assertDeployable(loadConfig({ ...worker, CODCITY_MATCH_SIGNING_KEY: '' }));
  assert.equal(missingSign.matchReady, false);
  assert.match(missingSign.matchWarnings.join('\n'), /CODCITY_MATCH_SIGNING_KEY/);
  const missingProxy = assertDeployable(loadConfig({ ...worker, CODCITY_MATCH_PROXY_KEY: '' }));
  assert.equal(missingProxy.matchReady, false);
  assert.match(missingProxy.matchWarnings.join('\n'), /CODCITY_MATCH_PROXY_KEY/);
  const withSecret = assertDeployable(loadConfig({ ...worker, CODCITY_API_SECRET: 'a-secure-test-key-that-is-long' }));
  assert.equal(withSecret.matchReady, false);
  assert.match(withSecret.matchWarnings.join('\n'), /must not set CODCITY_API_SECRET/);
  const missingName = assertDeployable(loadConfig({ ...worker, CODCITY_SERVER_NAME: '' }));
  assert.equal(missingName.matchReady, false);
  assert.equal(missingName.matchReporting, false);
  assert.match(missingName.matchWarnings.join('\n'), /CODCITY_SERVER_NAME/);
  const started = assertDeployable(loadConfig(worker));
  assert.equal(started.matchReady, true);
  assert.equal(started.matchReporting, true);
  assert.equal(started.serverName, 'alpha');
  assert.doesNotMatch(JSON.stringify(publicConfig(started)), new RegExp(signing.slice(0, 24)));
  assert.deepEqual(assertDeployable(loadConfig(worker)).matchOrigins, ['https://cod.city', 'https://www.cod.city', 'https://alpha.cod.city']);
});

test('signing keys must be Ed25519 and public keys stay off the browser config', () => {
  const { publicKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
  const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  const unnamed = loadConfig({ CODCITY_MATCH_SIGNING_KEY: ec, CODCITY_MATCH_SIGNING_KEY_ID: 'alpha:2026-10' });
  assert.equal(unnamed.matchSigningKey, null);
  assert.match(unnamed.matchSigningWarning, /CODCITY_SERVER_NAME/);
  const wrongType = loadConfig({ CODCITY_SERVER_NAME: 'alpha', CODCITY_MATCH_SIGNING_KEY: ec, CODCITY_MATCH_SIGNING_KEY_ID: 'alpha:2026-10' });
  assert.equal(wrongType.matchSigningKey, null);
  assert.match(wrongType.matchSigningWarning, /Ed25519/);
  const keys = loadConfig({ CODCITY_MATCH_SIGNING_PUBKEYS: `alpha:2026-10=${raw},alpha:2026-11=${raw}` });
  assert.equal(keys.matchSigningPubkeys.size, 2);
  assert.equal(keys.publicMatch, false);
  assert.equal(loadConfig({ CODCITY_PUBLIC_MATCH: '1' }).publicMatch, true);
  const third = loadConfig({ CODCITY_MATCH_SIGNING_PUBKEYS: `alpha:2026-10=${raw},alpha:2026-11=${raw},alpha:2026-12=${raw}` });
  assert.equal(third.matchSigningPubkeys.size, 0);
  assert.match(third.matchPubkeyWarning, /two key ids/);
  assert.doesNotMatch(JSON.stringify(publicConfig(keys)), new RegExp(raw.slice(0, 16)));
});

test('URLs must be https origins and keys never reach the browser', () => {
  assert.throws(() => originOf('http://api.example.test', 'X'), /https/);
  assert.throws(() => originOf('https://user:pw@api.example.test', 'X'), /credentials/);
  assert.equal(originOf('http://127.0.0.1:9000/path', 'X'), 'http://127.0.0.1:9000');
  const shown = publicConfig(loadConfig({ ILLICIT_API_KEY: 'server-only', INSTANCE_NAME: '<b>my city</b>' }));
  assert.doesNotMatch(JSON.stringify(shown), /server-only|<b>/);
});

test('sign-in follows the instance Illicit origin and rejects unsafe ones', () => {
  const status = origin => ({ identity: { origin, status: 'available' }, providers: { steam: { signInAvailable: true, signInUrl: origin + '/auth/steam' } } });
  assert.equal(trustedIllicitSignIn(status('https://api.example.test'), 'steam'), 'https://api.example.test/auth/steam');
  for (const origin of ['http://api.example.test', 'javascript:alert(1)', 'https://api.example.test/path', null]) assert.equal(trustedIllicitSignIn(status(origin), 'steam'), null);
});
