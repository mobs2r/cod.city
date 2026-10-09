import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatchmaking, stubTransport, IDLE } from '../web/matchmaking.mjs';
import { clockText } from '../web/cod-menu.mjs';

function fakeClock() {
  let fn = null;
  return { setTimer: f => { fn = f; return 1; }, clearTimer: () => { fn = null; }, tick: (n = 1) => { for (let i = 0; i < n && fn; i++) fn(); } };
}

test('the stub fills a labelled test lobby with bots, counts down, then asks to start', () => {
  const clock = fakeClock();
  const mm = createMatchmaking({ transport: stubTransport({ ...clock, joinEvery: 1, lobbySeconds: 3 }) });
  const phases = [];
  mm.subscribe(state => phases.push(state.phase));
  mm.search({ playlist: { id: 'tdm', teams: true }, profile: { name: '2iLL', clan: 'iLL', level: 4 } });
  assert.equal(mm.state.phase, 'searching');
  assert.equal(mm.state.test, true);
  assert.deepEqual(mm.state.players.map(p => p.name), ['2iLL']);
  clock.tick(5);
  assert.equal(mm.state.phase, 'lobby');
  assert.equal(mm.state.players.length, 6);
  assert.equal(mm.state.need, 0);
  assert.ok(mm.state.players.every(p => p.you || p.name.startsWith('Bot ')));
  assert.deepEqual([...new Set(mm.state.players.map(p => p.team))].sort(), ['a', 'b']);
  clock.tick(3);
  assert.equal(mm.state.phase, 'starting');
  mm.hold('Not yet');
  assert.equal(mm.state.phase, 'lobby');
  assert.equal(mm.state.countdown, null);
  assert.equal(mm.state.note, 'Not yet');
  mm.leave();
  assert.deepEqual(mm.state, IDLE);
  assert.ok(phases.includes('searching') && phases.includes('starting'));
});

test('free-for-all lobbies have no teams and cancelling stops the search', () => {
  const clock = fakeClock();
  const mm = createMatchmaking({ transport: stubTransport({ ...clock, joinEvery: 1 }) });
  mm.search({ playlist: { id: 'ffa', teams: false } });
  clock.tick(5);
  assert.ok(mm.state.players.every(p => p.team === null));
  mm.cancel();
  clock.tick(3);
  assert.equal(mm.state.phase, 'idle');
});

test('menu clock text', () => {
  assert.equal(clockText(0), '0:00');
  assert.equal(clockText(75), '1:15');
  assert.equal(clockText(-4), '0:00');
});

class FakeSocket {
  static instances = [];
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.handlers = {}; FakeSocket.instances.push(this); }
  addEventListener(type, fn) { (this.handlers[type] ??= []).push(fn); }
  fire(type, event = {}) { (this.handlers[type] ?? []).forEach(fn => fn(event)); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; this.fire('close'); }
}

test('the server transport queues intents until open and reads state snapshots', async () => {
  const { autoTransport } = await import('../web/matchmaking.mjs');
  FakeSocket.instances = [];
  const mm = createMatchmaking({ transport: autoTransport({ location: { protocol: 'http:', host: '127.0.0.1:4173' }, WebSocketImpl: FakeSocket }) });
  mm.search({ playlist: { id: 'tdm', teams: true } });
  const socket = FakeSocket.instances[0];
  assert.equal(socket.url, 'ws://127.0.0.1:4173/api/matchmaking');
  socket.readyState = 1; socket.fire('open');
  assert.equal(socket.sent[0].type, 'search');
  socket.fire('message', { data: JSON.stringify({ type: 'state', phase: 'starting', players: [{ id: 'a', name: 'X', role: 'director', team: null }], matchId: 'm1', test: false }) });
  assert.equal(mm.state.phase, 'starting');
  assert.equal(mm.state.matchId, 'm1');
  mm.hold('Not in this build');
  assert.equal(mm.state.phase, 'lobby');
  assert.equal(socket.sent.length, 1);
});

test('a loopback build without a lobby server falls back to the labelled bot stub', async () => {
  const { autoTransport } = await import('../web/matchmaking.mjs');
  FakeSocket.instances = [];
  const mm = createMatchmaking({ transport: autoTransport({ location: { protocol: 'http:', host: 'localhost:4173', hostname: 'localhost' }, WebSocketImpl: FakeSocket }) });
  mm.search({ playlist: { id: 'tdm', teams: true }, profile: { name: 'P' } });
  assert.equal(FakeSocket.instances[0].url, 'ws://localhost:4173/api/matchmaking');
  FakeSocket.instances[0].fire('close');
  assert.equal(mm.state.phase, 'searching');
  assert.equal(mm.state.test, true);
  mm.leave();
});

test('a hosted build without a lobby server says matchmaking is offline instead of faking bots', async () => {
  const { autoTransport } = await import('../web/matchmaking.mjs');
  FakeSocket.instances = [];
  const mm = createMatchmaking({ transport: autoTransport({ location: { protocol: 'https:', host: 'cod.city', hostname: 'cod.city' }, WebSocketImpl: FakeSocket }) });
  mm.search({ playlist: { id: 'tdm', teams: true } });
  assert.equal(FakeSocket.instances[0].url, 'wss://cod.city/api/matchmaking');
  FakeSocket.instances[0].fire('close');
  assert.equal(mm.state.unavailable, true);
  assert.equal(mm.state.test, false);
  mm.search({ playlist: { id: 'tdm', teams: true } });
  assert.equal(FakeSocket.instances.length, 2);
});
