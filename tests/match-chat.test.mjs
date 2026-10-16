import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMatchmaking } from '../runtime/matchmaking.mjs';
import { emoteLibrary, ownedTokens, emoteUrl, chatParts, B1_EMOTE_ICON_URL } from '../web/game/chat-protocol.mjs';
import { createOmertaIntegration } from '../runtime/omerta-integration.mjs';
const settle = () => new Promise(r => setImmediate(r));
const conn = () => ({ sent: [], send(m) { this.sent.push(m); }, closed: false });

test('library follows Omerta: normalized names, Omerta icon URLs, B1 icon, allowlisted providers', () => {
  const rows = Array.from({ length: 3600 }, (_, i) => ({ name: `icon_${i}`, count: 1, iconUrl: `https://community.cloudflare.steamstatic.com/economy/image/hash${i}` }));
  rows.push({ name: 'b1', code: ':B1:', count: 3 }, { name: 'unowned', count: 0 }, { name: 'SadKirk', count: 1, iconUrl: 'abcDEF_123' },
    { name: 'kappa', provider: 'twitch', iconUrl: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0' },
    { name: 'evil', provider: 'twitch', iconUrl: 'https://evil.example/x.png' }, { name: 'bad', iconUrl: 'javascript:alert(1)' },
    { name: 'sticker', provider: 'telegram', iconUrl: 'https://omerta.example/api/emotes/telegram/' + 'a'.repeat(32) });
  const library = emoteLibrary(rows, { apiOrigin: 'https://omerta.example' }), by = Object.fromEntries(library.map(e => [e.name, e]));
  assert.equal(library.length, 3605);
  assert.equal(by.b1.url, B1_EMOTE_ICON_URL); assert.equal(by.b1.code, ':B1:');
  assert.equal(by.icon_7.url, 'https://community.cloudflare.steamstatic.com/economy/image/hash7');
  assert.equal(by.sadkirk.url, 'https://community.cloudflare.steamstatic.com/economy/image/abcDEF_123');
  assert.equal(by.bad.url, emoteUrl('bad')); assert.equal(by.evil, undefined); assert.equal(by.unowned, undefined);
  assert.match(by.kappa.url, /jtvnw/); assert.ok(by.sticker);
  assert.equal(emoteLibrary([rows.at(-1)], { apiOrigin: 'https://other.example' }).length, 0);
  assert.deepEqual(ownedTokens(':B1: :unowned: :icon_3599: :SadKirk: :b1:', library).map(e => e.name), ['b1', 'icon_3599', 'sadkirk']);
  assert.equal(emoteUrl('../x'), null);
});

test('rendering parts match Omerta renderChatBody and ignore forged relay URLs', () => {
  const parts = chatParts('hi :B1: :fake: :Kappa:!', [{ name: 'b1', code: ':B1:' }, { name: 'kappa', provider: 'twitch', url: 'https://evil.example/k.png' }]);
  assert.deepEqual(parts.map(p => typeof p === 'string' ? p : p.url), ['hi ', B1_EMOTE_ICON_URL, ' :fake: :Kappa:!']);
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
  assert.equal(chat(clients[2])[0].data.name, 'P0'); assert.deepEqual(chat(clients[2])[0].data.emotes.map(e => e.name), ['owned']);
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

test('after a minute the last good library answers at once while Omerta is asked again in the background', async () => {
  let time = 0, fail = false, calls = 0, release = null;
  const fetchImpl = async () => { calls++; if (fail) throw Error('offline'); if (release) await new Promise(r => { release = r; }); return { ok: true, json: async () => ({ emotes: [{ name: 'owned', count: 1 }] }) }; };
  const omerta = createOmertaIntegration({ origin: 'https://example.test', apiKey: 'x'.repeat(32), now: () => time, fetchImpl });
  const account = { verified: true, linkId: '11111111-1111-4111-8111-111111111111' };
  assert.equal((await omerta.emotes(account)).length, 1);
  fail = true; time = 61000;
  assert.equal((await omerta.emotes(account)).length, 1, 'the stale library answers while Omerta is down'); assert.equal(calls, 2);
  await new Promise(r => setTimeout(r, 0)); fail = false; release = () => {};
  const t0 = Date.now(); assert.equal((await omerta.emotes(account)).length, 1, 'a hanging Omerta does not hold the reply'); assert.ok(Date.now() - t0 < 100); assert.equal(calls, 3);
  await omerta.emotes(account); assert.equal(calls, 3, 'one background refresh at a time'); release(); await new Promise(r => setTimeout(r, 0));
  time = 61000 + 3600000; fail = true; await assert.rejects(omerta.emotes(account), /offline/, 'a library older than an hour waits for Omerta and reports its failure');
  const cold = createOmertaIntegration({ origin: 'https://example.test', apiKey: 'x'.repeat(32), now: () => 0, fetchImpl: async () => { throw Error('offline'); } });
  await assert.rejects(cold.emotes(account), /offline/, 'with no library at all the failure still surfaces');
});
