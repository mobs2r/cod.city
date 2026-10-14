import test from 'node:test';
import assert from 'node:assert/strict';
import { onionOrigin, transportFor } from '../runtime/transport.mjs';
import { loadConfig } from '../runtime/config.mjs';

const onion = `http://${'a'.repeat(56)}.onion`;
const req = (headers, method = 'GET', url = '/play?x=1') => ({ method, url, headers });

test('plain-HTTP page visits on a public host go to HTTPS', () => {
  const config = { publicHosts: ['cod.city', 'www.cod.city'], onionUrl: null };
  assert.deepEqual(transportFor(req({ host: 'www.cod.city', 'x-forwarded-proto': 'http' }), config), { redirect: 'https://www.cod.city/play?x=1' });
  assert.deepEqual(transportFor(req({ host: 'evil.example', 'x-forwarded-proto': 'http' }), config), { headers: {} }, 'never redirects to a host it does not serve');
  assert.deepEqual(transportFor(req({ host: 'cod.city', 'x-forwarded-proto': 'http' }, 'POST'), config), { headers: {} }, 'API posts are not redirected');
  assert.deepEqual(transportFor(req({ host: 'cod.city' }), config), { headers: {} }, 'health checks carry no header');
  assert.match(transportFor(req({ host: 'cod.city', 'x-forwarded-proto': 'https' }), config).headers['Strict-Transport-Security'], /max-age=31536000/);
});

test('the Tor mirror is advertised on HTTPS and served without redirects', () => {
  const config = { publicHosts: ['cod.city'], onionUrl: onion };
  assert.equal(transportFor(req({ host: 'cod.city', 'x-forwarded-proto': 'https' }), config).headers['Onion-Location'], `${onion}/play?x=1`);
  assert.deepEqual(transportFor(req({ host: `${'a'.repeat(56)}.onion`, 'x-forwarded-proto': 'https' }), config), { headers: {} });
});

test('ONION_URL must be a v3 onion origin', () => {
  assert.equal(onionOrigin(''), null);
  assert.equal(onionOrigin(onion.toUpperCase() + '/'), onion);
  for (const bad of ['http://short.onion', 'https://cod.city', `${onion}/path`, `http://evil.example/${'a'.repeat(56)}.onion`]) assert.throws(() => onionOrigin(bad), /ONION_URL/);
  assert.equal(loadConfig({ ONION_URL: onion }).onionUrl, onion);
  assert.equal(loadConfig({}).onionUrl, null);
});
