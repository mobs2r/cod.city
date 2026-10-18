import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { loadConfig, assertDeployable, publicConfig, originOf } from '../runtime/config.mjs';
import { trustedIllicitSignIn } from '../web/illicit-access.mjs';

test('local development runs on the public defaults without any variables', () => {
  const config = assertDeployable(loadConfig({}));
  assert.equal(config.port, 4173); assert.equal(config.host, '127.0.0.1'); assert.equal(config.hosted, false);
  assert.equal(config.illicitApiUrl, 'https://illicit.up.railway.app'); assert.equal(config.omertaUrl, 'https://omerta.chat');
  assert.equal(loadConfig({}, ['--port', '4190']).port, 4190);
});

test('a hosted instance refuses to start without ILLICIT_API_URL', () => {
  const api = 'a-secure-test-key-that-is-long';
  const ticket = 'c-secure-test-key-that-is-long';
  const proxy = 'd-secure-test-key-that-is-long';
  assert.throws(() => assertDeployable(loadConfig({ PORT: '8080' })), /ILLICIT_API_URL/);
  assert.throws(() => assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/' })), /CODCITY_API_SECRET/);
  const config = assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: api, RAILWAY_PUBLIC_DOMAIN: 'a.up.railway.app,b.example.test' }));
  assert.equal(config.host, '0.0.0.0'); assert.equal(config.illicitApiUrl, 'https://api.example.test');
  assert.deepEqual(config.publicHosts, ['a.up.railway.app', 'b.example.test']);
  assert.throws(() => assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: api, CODCITY_MATCH_SERVERS: 'alpha=https://alpha.cod.city' })), /CODCITY_MATCH_TICKET_KEY/);
  assert.throws(() => assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: api, CODCITY_MATCH_TICKET_KEY: ticket, CODCITY_MATCH_SERVERS: 'alpha=https://alpha.cod.city' })), /CODCITY_MATCH_PROXY_KEY/);
  const named = assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: api, CODCITY_MATCH_TICKET_KEY: ticket, CODCITY_MATCH_PROXY_KEY: proxy, CODCITY_MATCH_SERVERS: 'alpha=https://alpha.cod.city' }));
  assert.throws(() => assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: api, CODCITY_MATCH_TICKET_KEY: ticket, CODCITY_MATCH_PROXY_KEY: proxy, CODCITY_MATCH_SERVERS: 'alpha=https://alpha.cod.city,bravo=https://bravo.cod.city' })), /CODCITY_MATCH_SERVER_KEYS must include/);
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
  assert.throws(() => assertDeployable(loadConfig({ ...worker, CODCITY_MATCH_SIGNING_KEY: '' })), /CODCITY_MATCH_SIGNING_KEY/);
  assert.throws(() => assertDeployable(loadConfig({ ...worker, CODCITY_MATCH_PROXY_KEY: '' })), /CODCITY_MATCH_PROXY_KEY/);
  assert.throws(() => assertDeployable(loadConfig({ ...worker, CODCITY_API_SECRET: 'a-secure-test-key-that-is-long' })), /must not set CODCITY_API_SECRET/);
  assert.throws(() => assertDeployable(loadConfig({ ...worker, CODCITY_SERVER_NAME: '' })), /CODCITY_SERVER_NAME/);
  const started = assertDeployable(loadConfig(worker));
  assert.equal(started.serverName, 'alpha');
  assert.doesNotMatch(JSON.stringify(publicConfig(started)), new RegExp(signing.slice(0, 24)));
  assert.deepEqual(assertDeployable(loadConfig(worker)).matchOrigins, ['https://cod.city', 'https://www.cod.city', 'https://alpha.cod.city']);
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
