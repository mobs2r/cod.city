import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, assertDeployable, publicConfig, originOf } from '../runtime/config.mjs';
import { trustedIllicitSignIn } from '../web/illicit-access.mjs';

test('local development runs on the public defaults without any variables', () => {
  const config = assertDeployable(loadConfig({}));
  assert.equal(config.port, 4173); assert.equal(config.host, '127.0.0.1'); assert.equal(config.hosted, false);
  assert.equal(config.illicitApiUrl, 'https://illicit.up.railway.app'); assert.equal(config.omertaUrl, 'https://omerta.chat');
  assert.equal(loadConfig({}, ['--port', '4190']).port, 4190);
});

test('a hosted instance refuses to start without ILLICIT_API_URL', () => {
  assert.throws(() => assertDeployable(loadConfig({ PORT: '8080' })), /ILLICIT_API_URL/);
  assert.throws(() => assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/' })), /CODCITY_API_SECRET/);
  const config = assertDeployable(loadConfig({ PORT: '8080', ILLICIT_API_URL: 'https://api.example.test/', CODCITY_API_SECRET: 'a-secure-test-key-that-is-long', RAILWAY_PUBLIC_DOMAIN: 'a.up.railway.app,b.example.test' }));
  assert.equal(config.host, '0.0.0.0'); assert.equal(config.illicitApiUrl, 'https://api.example.test');
  assert.deepEqual(config.publicHosts, ['a.up.railway.app', 'b.example.test']);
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
