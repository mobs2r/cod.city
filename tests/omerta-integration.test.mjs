import test from 'node:test';
import assert from 'node:assert/strict';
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

test('illicit id lookup uses the codcity key and fails closed', async () => {
  const core = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
  const none = '123e4567-e89b-42d3-a456-426614174001';
  const missing = '123e4567-e89b-42d3-a456-426614174002';
  const bad = '123e4567-e89b-42d3-a456-426614174003';
  const boom = '123e4567-e89b-42d3-a456-426614174004';
  const calls = [];
  const api = createOmertaIntegration({
    origin: 'https://illicit.example',
    apiKey: secret,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), key: options.headers['X-CodCity-Key'] });
      const path = String(url);
      if (path.endsWith(none)) return response({ illicit_id: null });
      if (path.endsWith(missing)) return response({ error: 'Not found' }, 404);
      if (path.endsWith(bad)) return response({ illicit_id: 'A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D' });
      if (path.endsWith(boom)) throw Error('timeout');
      return response({ illicit_id: core });
    },
  });
  assert.deepEqual(await api.illicitId(linkId), { illicitId: core, unavailable: false });
  assert.equal(calls[0].url, `https://illicit.example/api/integrations/codcity/illicit-id/${linkId}`);
  assert.equal(calls[0].key, secret);
  assert.deepEqual(await api.illicitId(none), { illicitId: null, unavailable: true });
  assert.deepEqual(await api.illicitId(missing), { illicitId: null, unavailable: true });
  assert.deepEqual(await api.illicitId(bad), { illicitId: null, unavailable: true });
  assert.deepEqual(await api.illicitId(boom), { illicitId: null, unavailable: true });
  assert.equal(calls.length, 5);
  assert.deepEqual(await api.illicitId('not-a-link'), { illicitId: null, unavailable: true });
  assert.equal(calls.length, 5);
});

test('locker payload keeps only renderable identifiers and bounded progress', () => {
  assert.deepEqual(normalizeLocker({ progress: { level: -1, xp: Infinity }, customization: { model: 'bad/path', gloves: 'outfit', cape: { style: 'crimson', emblem: true }, weaponSkins: { m1911: 'city-night-ops' } } }).customization, {
    model: 'c_usa_cia_mp_body_camo', gloves: 'outfit', cape: { style: 'crimson', emblem: true }, weaponSkins: { m1911: 'city-night-ops' }
  });
});
