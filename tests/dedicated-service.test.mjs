import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createDedicatedService } from '../runtime/dedicated/service.mjs';
import { loadCompetitiveBoards } from '../web/competitive.mjs';
import { verifiedBoards } from '../web/cod-menu.mjs';

function setup(development = true, options = {}) {
  const worker = new EventEmitter(); worker.sent = []; worker.postMessage = m => worker.sent.push(m);
  const service = createDedicatedService({ root: 'D:/private-qa', development, workerFactory: () => worker, ...options });
  worker.emit('message', { type: 'online' });
  const connection = () => ({ closed: false, sent: [], send(m) { this.sent.push(m); } });
  const account = i => ({ verified: true, linkId: `12345678-1234-4234-8234-12345678900${i}`, name: 'Verified ' + i });
  return { service, worker, connection, account };
}
const request = mode => ({ type: 'search', dedicated: true, partySize: 1, playlist: { id: mode }, profile: { name: 'Fake' } });
test('dedicated queue uses verified identities, fixed maps and unique accounts; ranked stays locked', () => {
  const f = setup(), a = f.connection(), b = f.connection();
  f.service.message(a, request('tdm'), { name: 'mobs2r' }); assert.equal(f.worker.sent.length, 0);
  f.service.message(a, { ...request('tdm'), ranked: true }, f.account(0)); assert.equal(f.worker.sent.length, 0);
  f.service.message(a, request('tdm'), f.account(0));
  f.service.message(b, request('tdm'), f.account(0)); assert.equal(f.worker.sent.length, 0);
  f.service.message(b, { ...request('tdm'), mapId: '../../other' }, f.account(1));
  const start = f.worker.sent[0]; assert.equal(start.mode, 'tdm'); assert.equal(start.mapId, 'mp_nuked');
  assert.deepEqual(start.roster.map(p => p.account.name), ['Verified 0', 'Verified 1']);
  f.service.message(a, { type: 'relay', kind: 'kill', data: { kills: 99 } }, f.account(0)); assert.equal(f.worker.sent.length, 1);
  f.service.message(a, { type: 'input', matchId: 'wrong', input: { seq: 0 } }, f.account(0));
  assert.equal(f.worker.sent.at(-1).id, start.roster[0].id, 'connection selects the player, never packet identity');
});

test('no dedicated worker is started on an unconfigured hosted deployment', () => {
  const service = createDedicatedService({ root: 'D:/private-qa', workerFactory: () => { throw Error('Unexpected worker'); } });
  assert.equal(service.status.available, false); assert.equal(service.status.ranked, false);
});

test('worker completion releases capacity and worker failure invalidates the browser session', () => {
  const f = setup(), c = f.connection(); f.service.message(c, request('zombies'), f.account(0));
  f.worker.emit('message', { type: 'finished' }); f.service.message(c, request('zombies'), f.account(0));
  assert.equal(f.worker.sent.filter(m => m.type === 'start').length, 2);
  f.worker.emit('error', Error('private detail'));
  assert.ok(c.sent.some(m => m.type === 'dedicated_disconnected'));
  assert.equal(f.service.status.available, false);
  assert.equal(JSON.stringify(c.sent).includes('private detail'), false);
});

test('leaderboard UI never falls back to local scores; names remain text', async () => {
  const offline = await loadCompetitiveBoards(async () => ({ ok: false })); assert.match(offline.error, /unavailable/);
  assert.match(verifiedBoards(offline, true), /unavailable/);
  const invalid = await loadCompetitiveBoards(async () => ({ ok: true, json: async () => ({ authority: 'client', rows: [] }) })); assert.match(invalid.error, /verified/);
  const markup = verifiedBoards({ tdm: [{ name: '<img src=x onerror=alert(1)>', rating: 1000, wins: 1 }], ffa: [] }, false);
  assert.ok(!markup.includes('<img')); assert.ok(markup.includes('&lt;img')); assert.match(markup, /No verified results/);
});

test('completion preserves players queued for a different mode', () => {
  const f = setup(), a = f.connection(), b = f.connection(), c = f.connection();
  f.service.message(a, request('tdm'), f.account(0));
  f.service.message(b, request('zombies'), f.account(1));
  f.worker.emit('message', { type: 'finished' });
  f.service.message(c, request('tdm'), f.account(2));
  const start = f.worker.sent.at(-1);
  assert.equal(start.mode, 'tdm');
  assert.deepEqual(start.roster.map(p => p.account.name), ['Verified 0', 'Verified 2']);
});

test('service shutdown waits for the worker to flush and release its journal', async () => {
  const f = setup(); let closed = false;
  const done = f.service.close().then(() => { closed = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, false); assert.equal(f.worker.sent.at(-1).type, 'close');
  f.worker.emit('exit', 0); await done; assert.equal(closed, true);
});

test('dedicated chat uses authenticated identity and owned emotes, with server-selected teams', async () => {
  let lookup;
  const owned = { name: 'b1', code: ':B1:', provider: 'steam', url: 'https://community.steamstatic.com/economy/emoticon/B1' };
  const f = setup(true, { chatEmotes: async account => { lookup = account; return [owned]; } });
  const a = f.connection(), b = f.connection();
  f.service.message(a, request('tdm'), f.account(0)); f.service.message(b, request('tdm'), f.account(1));
  const start = f.worker.sent[0], players = [{ id: 'p1', team: 'allies' }, { id: 'p2', team: 'axis' }];
  for (let i = 0; i < 2; i++) f.worker.emit('message', { type: 'send', id: start.roster[i].id, data: { type: 'dedicated_ready', you: players[i].id, matchId: 'match', snapshot: { players } } });
  const send = channel => f.service.message(a, { type: 'relay', kind: 'chat', data: { text: ':B1: :unowned:', channel, name: 'Spoof', team: 'axis', emotes: [{ name: 'unowned' }] } }, f.account(0));
  send('team'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(lookup.linkId, f.account(0).linkId);
  const chat = a.sent.filter(m => m.kind === 'chat'); assert.equal(chat.length, 1);
  assert.equal(chat[0].from, 'p1'); assert.equal(chat[0].data.name, 'Verified 0'); assert.deepEqual(chat[0].data.emotes, [owned]);
  assert.equal(b.sent.filter(m => m.kind === 'chat').length, 0, 'opponent cannot receive team chat');
  send('all'); await new Promise(resolve => setImmediate(resolve));
  assert.equal(a.sent.filter(m => m.kind === 'chat').length, 1, 'burst is rate limited');
});
