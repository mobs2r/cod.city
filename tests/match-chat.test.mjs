import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMatchmaking } from '../runtime/matchmaking.mjs';
import { steamLibrary, ownedTokens, emoteUrl } from '../web/game/chat-protocol.mjs';
import { createOmertaIntegration } from '../runtime/omerta-integration.mjs';
const settle = () => new Promise(r => setImmediate(r));
const conn = () => ({ sent: [], send(m) { this.sent.push(m); }, closed: false });

test('library includes all owned Steam emotes, preserves B1 casing, rejects forged URLs and other providers', () => {
  const rows = Array.from({ length: 3600 }, (_, i) => ({ name: `icon_${i}`, count: 1 }));
  rows.push({ name: 'b1', code: ':B1:', count: 3 }, { name: 'unowned', count: 0 }, { name: 'other', count: 1, provider: 'twitch' }, { name: '<img>', count: 1 });
  const library = steamLibrary(rows);
  assert.equal(library.length, 3601); assert.deepEqual(ownedTokens(':B1: :unowned: :icon_3599:', library), ['B1', 'icon_3599']);
  assert.equal(emoteUrl('../x'), null);
});

test('team chat is routed by actual teams; server echoes, strips claimed entitlement, rate limits and ignores outsiders', async () => {
  let time = 0;
  const mm = createMatchmaking({ now: () => time, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }], chatEmotes: async account => account ? [{ name: 'owned' }] : [] });
  const clients = Array.from({ length: 4 }, conn), outside = conn();
  for (const [i, c] of clients.entries()) { mm.connect(c, { account: { verified: true, linkId: '11111111-1111-4111-8111-111111111111', name: `P${i}` } }); mm.message(c, { type: 'search', playlist: { id: 'tdm' } }); }
  mm.connect(outside); time = 16000; mm.tick();
  const send = (c, channel) => mm.message(c, { type: 'relay', kind: 'chat', data: { channel, text: 'Hello :owned: :fake:', name: 'Spoof', team: 'b', emotes: ['fake'] } });
  send(clients[0], 'team'); await settle();
  const chat = c => c.sent.filter(m => m.kind === 'chat');
  assert.equal(chat(clients[0]).length, 1); assert.equal(chat(clients[2]).length, 1); assert.equal(chat(clients[1]).length, 0); assert.equal(chat(clients[3]).length, 0);
  assert.equal(chat(clients[2])[0].data.name, 'P0'); assert.deepEqual(chat(clients[2])[0].data.emotes, ['owned']);
  send(clients[0], 'all'); await settle(); assert.equal(chat(clients[0]).length, 1);
  time += 800; send(clients[0], 'all'); send(outside, 'all'); await settle();
  for (const c of clients) assert.equal(chat(c).at(-1).data.channel, 'all');
  assert.equal(chat(outside).length, 0);
});

test('Director cannot hear survivor team chat and pending messages do not escape a left match', async () => {
  let time = 0, resolve;
  const mm = createMatchmaking({ now: () => time, readyMaps: () => [{ id: 'mp_nuked' }], chatEmotes: () => new Promise(r => { resolve = r; }) });
  const d = conn(), a = conn(), b = conn();
  for (const c of [d, a, b]) { mm.connect(c); mm.message(c, { type: 'search', playlist: { id: 'director' } }); }
  time = 16000; mm.tick();
  mm.message(a, { type: 'relay', kind: 'chat', data: { channel: 'team', text: 'sector two' } }); await settle(); resolve([]); await settle();
  assert.equal(d.sent.filter(m => m.kind === 'chat').length, 0); assert.equal(b.sent.filter(m => m.kind === 'chat').length, 1);
  time += 800; mm.message(a, { type: 'relay', kind: 'chat', data: { channel: 'all', text: 'late' } }); await settle();
  mm.message(a, { type: 'leave' }); resolve([]); await settle();
  assert.equal(d.sent.filter(m => m.kind === 'chat').length, 0);
});

test('Omerta emotes are resolved using verified link only, cached briefly and expire', async () => {
  let time = 0, calls = 0;
  const omerta = createOmertaIntegration({ origin: 'https://example.test', apiKey: 'x'.repeat(32), now: () => time, fetchImpl: async (url, options) => { calls++; assert.match(url, /emotes\/11111111/); assert.equal(options.headers['X-CodCity-Key'], 'x'.repeat(32)); return { ok: true, json: async () => ({ emotes: [{ name: 'owned', count: 1 }] }) }; } });
  const account = { verified: true, linkId: '11111111-1111-4111-8111-111111111111' };
  assert.deepEqual(await omerta.emotes(null), []); await omerta.emotes(account); await omerta.emotes(account); assert.equal(calls, 1);
  time = 61000; await omerta.emotes(account); assert.equal(calls, 2);
});
