import test from 'node:test';
import assert from 'node:assert/strict';
import { createBunnyAssetGateway } from '../runtime/bunny-cdn.mjs';

test('Bunny pack gateway signs only bounded release files', () => {
  const gateway = createBunnyAssetGateway({ origin: 'https://codc.b-cdn.net', release: 'Cod-City/ver0.1.0', tokenKey: 'a'.repeat(32), now: () => 1_700_000_000_000 });
  assert.equal(gateway.configured, true);
  const url = new URL(gateway.manifest());
  assert.equal(url.pathname, '/Cod-City/ver0.1.0/cod-city-pack.json');
  assert.equal(url.searchParams.get('expires'), '1700000300');
  assert.match(url.searchParams.get('token'), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(gateway.url('../secret'), null);
});
