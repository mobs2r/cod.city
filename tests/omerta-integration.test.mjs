import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { createOmertaIntegration, normalizeLocker } from '../runtime/omerta-integration.mjs';

const secret = 'correct horse battery staple cod city';
const linkId = '123e4567-e89b-42d3-a456-426614174000';
const response = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, redirected: false, json: async () => data });

test('launch tickets redeem server-side and session cookies reveal no Omerta secret or account id', async () => {
  let call;
  const api = createOmertaIntegration({ origin: 'https://illicit.example', apiKey: secret, now: () => 1_800_000_000_000, fetchImpl: async (url, options) => {
    call = { url, options };
    return response({ success: true, link_id: linkId, identity: { name: '<b>Alyx</b>', avatar: 'https://cdn.example/avatar.png' }, locker: { progress: { level: 3, xp: 2400 }, customization: { model: 'c_usa_cia_mp_body_standard', weaponSkins: { m1911: 'city-fade', '../../bad': 'x' } } }, shares: { identity: true } });
  } });
  const linked = await api.redeem('a'.repeat(43));
  assert.equal(call.url, 'https://illicit.example/api/integrations/codcity/ticket/redeem');
  assert.equal(call.options.headers['X-CodCity-Key'], secret);
  assert.equal(linked.account.name, 'Alyx');
  assert.deepEqual(linked.locker.customization.weaponSkins, { m1911: 'city-fade' });
  const token = api.seal(linked.account);
  assert.doesNotMatch(token, /correct|battery|Alyx|123e4567/);
  assert.equal(api.open(token).linkId, linkId);
  assert.equal(api.fromRequest({ headers: { cookie: `other=1; codcity_session=${token}` } }).name, 'Alyx');
});

test('sessions expire and tampering fails closed', () => {
  let clock = 1_800_000_000_000;
  const api = createOmertaIntegration({ origin: 'https://illicit.example', apiKey: secret, now: () => clock, fetchImpl: async () => response({}) });
  const token = api.seal({ linkId, name: 'Player' });
  assert.ok(api.open(token));
  assert.equal(api.open(token.slice(0, -1) + (token.endsWith('a') ? 'b' : 'a')), null);
  clock += 31 * 24 * 60 * 60 * 1000;
  assert.equal(api.open(token), null);
});

test('disc calls sign method path body timestamp and key id and keep the secret and link id off the wire', async () => {
  let call;
  const keyId = 'disc-key-1';
  const api = createOmertaIntegration({ origin: 'https://illicit.example', apiKey: secret, apiKeyId: keyId, now: () => 1_800_000_000_000, fetchImpl: async (url, options) => {
    call = { url, options };
    return response({ standing: 'clear', discs: [], trust: { score: 9, band: 'review', review_status: 'open', overridden: false } });
  } });
  await api.discStatus({ verified: true, linkId });
  const path = '/api/integrations/codcity/discs/status';
  assert.equal(call.url, 'https://illicit.example' + path);
  assert.equal(call.options.method, 'POST');
  assert.doesNotMatch(call.url, /123e4567/);
  const raw = call.options.body;
  assert.equal(JSON.parse(raw).link_id, linkId);
  const canonical = `POST\n${path}\n1800000000\n${keyId}\n${createHash('sha256').update(raw).digest('hex')}`;
  assert.equal(call.options.headers['X-CodCity-Timestamp'], '1800000000');
  assert.equal(call.options.headers['X-CodCity-Key-Id'], keyId);
  assert.equal(call.options.headers['X-CodCity-Key'], undefined);
  assert.equal(call.options.headers['X-CodCity-Signature'], createHmac('sha256', secret).update(canonical).digest('base64url'));
  assert.equal(Object.values(call.options.headers).includes(secret), false);
  await api.bindDisc({ verified: true, linkId }, { discCode: 'RVYE52', titleId: 'waw', internalId: 'ab'.repeat(32), recipe: 'codcity-disc-id/v1', container: 'folder' }, 'retry-key-1');
  assert.equal(call.url, 'https://illicit.example/api/integrations/codcity/discs/bind');
  assert.equal(JSON.parse(call.options.body).idempotency_key, 'retry-key-1');
  assert.equal(call.options.headers['X-CodCity-Key'], undefined);
  assert.equal(call.options.headers['X-CodCity-Key-Id'], keyId);
  assert.doesNotMatch(call.url, /link|123e4567/);
  await api.unlinkDisc({ verified: true, linkId }, 'ab'.repeat(32));
  assert.equal(call.options.headers['X-CodCity-Key'], undefined);
  assert.equal(call.options.headers['X-CodCity-Key-Id'], keyId);
  let fetched = false;
  const unsigned = createOmertaIntegration({ origin: 'https://illicit.example', apiKey: secret, now: () => 1_800_000_000_000, fetchImpl: async () => { fetched = true; return response({}); } });
  await assert.rejects(() => unsigned.discStatus({ verified: true, linkId }), /key id/);
  assert.equal(fetched, false);
  const same = createOmertaIntegration({ origin: 'https://illicit.example', apiKey: secret, apiKeyId: secret, fetchImpl: async () => { fetched = true; return response({}); } });
  await assert.rejects(() => same.discStatus({ verified: true, linkId }), /key id/);
  assert.equal(fetched, false);
});

test('service signatures drop the query string before signing', async () => {
  let call;
  const api = createOmertaIntegration({ origin: 'https://illicit.example', apiKey: secret, now: () => 1_800_000_000_000, fetchImpl: async (url, options) => {
    call = { url, options };
    return response({ schema: 1, configured: false, status: 'unavailable', titles: {} });
  } });
  await api.licenses({ verified: true, linkId }, { includeCatalog: true }).catch(() => {});
  const path = `/api/integrations/codcity/licenses/${linkId}`;
  assert.equal(call.url, `https://illicit.example${path}?catalog=1`);
  const canonical = `GET\n${path}\n1800000000\n${createHash('sha256').update('').digest('hex')}`;
  assert.equal(call.options.headers['X-CodCity-Signature'], createHmac('sha256', secret).update(canonical).digest('base64url'));
});

test('locker payload keeps only renderable identifiers and bounded progress', () => {
  assert.deepEqual(normalizeLocker({ progress: { level: -1, xp: Infinity }, customization: { model: 'bad/path', gloves: 'outfit', cape: { style: 'crimson', emblem: true }, weaponSkins: { m1911: 'city-night-ops' } } }).customization, {
    model: 'c_usa_cia_mp_body_camo', gloves: 'outfit', cape: { style: 'crimson', emblem: true }, weaponSkins: { m1911: 'city-night-ops' }
  });
});
