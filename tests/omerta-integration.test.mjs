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

test('locker payload keeps only renderable identifiers and bounded progress', () => {
  assert.deepEqual(normalizeLocker({ progress: { level: -1, xp: Infinity }, customization: { model: 'bad/path', gloves: 'outfit', cape: { style: 'crimson', emblem: true }, weaponSkins: { m1911: 'city-night-ops' } } }).customization, {
    model: 'c_usa_cia_mp_body_standard', gloves: 'outfit', cape: { style: 'crimson', emblem: true }, weaponSkins: { m1911: 'city-night-ops' }
  });
});
