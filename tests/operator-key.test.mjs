import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { canonicalQuery, canonicalString, createOperatorClient, missingScopeBody, operatorHeaders, parseOperatorPrivateKey, signOperatorRequest } from '../runtime/admin/operator-key.mjs';

const { privateKey } = generateKeyPairSync('ed25519');
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });

test('the canonical query is sorted and signed into the Ed25519 string', () => {
  assert.equal(canonicalQuery('b=2&a=1&a=0'), 'a=0&a=1&b=2');
  const message = canonicalString({ method: 'get', path: '/api/private/trust/1?b=2&a=1', timestamp: '1700000000', nonce: 'n', body: '' });
  assert.equal(message, ['GET', '/api/private/trust/1', 'a=1&b=2', '1700000000', 'n', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', ''].join('\n'));
  const signature = signOperatorRequest({ secret: pem, method: 'GET', path: '/api/private/trust/1', query: 'b=2&a=1', timestamp: '1700000000', nonce: 'n', body: '' });
  const again = signOperatorRequest({ secret: pem, method: 'GET', path: '/api/private/trust/1?a=1&b=2', timestamp: '1700000000', nonce: 'n', body: '' });
  assert.equal(signature, again);
  assert.equal(verify(null, Buffer.from(message), privateKey, Buffer.from(signature, 'base64url')), true);
  const signed = operatorHeaders({ keyId: 'k1', secret: pem, method: 'GET', path: '/v1/x?b=2&a=1', body: '', now: () => 1700000000000 });
  assert.equal(signed.urlPath, '/v1/x?a=1&b=2');
  assert.equal(signed.headers['X-Illicit-Key-Id'], 'k1');
  assert.equal(signed.headers['X-Illicit-Content-SHA256'], undefined);
  assert.equal(parseOperatorPrivateKey('not-a-key'), null);
});

test('403 is feature-off only for a missing_scope body', async () => {
  assert.equal(missingScopeBody({ error: 'missing_scope' }), true);
  assert.equal(missingScopeBody({ result: 'missing_scope' }), true);
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const missing = url.endsWith('/missing');
    return { status: 403, ok: false, redirected: false, json: async () => (missing ? { error: 'missing_scope' } : { error: 'forbidden' }) };
  };
  const client = createOperatorClient({ origin: 'https://illicit.example', keyId: 'k1', secret: pem, fetchImpl, log: { warn() {} } });
  const off = await client.call({ path: '/missing', scope: 'trust:read' });
  const denied = await client.call({ path: '/other', scope: 'id:read' });
  assert.equal(off.featureOff, true);
  assert.equal(denied.featureOff, undefined);
  assert.equal(denied.error, true);
  assert.deepEqual(client.disabled(), { 'trust:read': 403 });
  const skipped = await client.call({ path: '/missing', scope: 'trust:read' });
  assert.equal(skipped.featureOff, true);
  assert.equal(calls.length, 2);
});
