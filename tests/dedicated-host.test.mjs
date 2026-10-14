import test from 'node:test';
import assert from 'node:assert/strict';
import { createDedicatedHost } from '../runtime/dedicated/host.mjs';
import { fixture, stats } from './helpers/dedicated-fixture.mjs';

function setup({ eligible = true, development = false } = {}) {
  const f = fixture({ eligible }); let time = 0, loads = 0, disposed = 0, settled = 0;
  f.arena.dispose = () => disposed++;
  const connection = () => ({ closed: false, sent: [], send(value) { this.sent.push(structuredClone(value)); } });
  const a = connection(), b = connection();
  const roster = [a, b].map((connection, i) => ({ connection, account: { verified: true, linkId: `12345678-1234-1234-1234-12345678900${i}`, name: `Player ${i}` } }));
  const host = createDedicatedHost({ now: () => time, allowDevelopment: development,
    loadArena: async () => { loads++; return { arena: f.arena, stats, weapon: 'test_rifle' }; },
    standings: { settle: async () => { settled++; return { accepted: true }; } },
  });
  return { host, a, b, roster, advance: async n => { time += n; await host.pump(); }, get loads() { return loads; }, get disposed() { return disposed; }, get settled() { return settled; } };
}
const start = f => f.host.start({ mode: 'tdm', mapId: 'test_map', roster: f.roster });

test('dedicated host requires verified unique accounts before loading private map data', async () => {
  const f = setup(); f.roster[0].account.verified = false;
  await assert.rejects(start(f), /verified/); assert.equal(f.loads, 0);
  f.roster[0].account.verified = true; f.roster[1].account.linkId = f.roster[0].account.linkId.toUpperCase();
  await assert.rejects(start(f), /verified/); assert.equal(f.loads, 0);
});

test('partial native coverage cannot start a ranked host even with a valid account', async () => {
  const f = setup({ eligible: false }); await assert.rejects(start(f), /coverage is incomplete/); assert.equal(f.disposed, 1);
});

test('dedicated transport binds inputs to authenticated sockets and waits for every player', async () => {
  const f = setup(), id = await start(f);
  try {
    const input = { type: 'input', matchId: id, input: { seq: 0, moveY: 1 } };
    assert.equal(f.host.message(f.a, input), false);
    f.host.message(f.a, { type: 'ready', matchId: id }); await f.advance(1000);
    assert.equal(f.a.sent.some(m => m.type === 'dedicated_start'), false);
    f.host.message(f.b, { type: 'ready', matchId: id });
    assert.equal(f.host.message({}, input), false);
    assert.equal(f.host.message(f.a, { ...input, playerId: f.b.sent[0].you }), false);
    assert.equal(f.host.message(f.a, { ...input, matchId: 'other-match' }), false);
    assert.equal(f.host.message(f.a, { ...input, input: { seq: 0, kills: 100 } }), false);
    assert.equal(f.host.message(f.a, input), true);
    await f.advance(50);
    const state = f.a.sent.filter(m => m.type === 'dedicated_snapshot').at(-1).snapshot;
    assert.equal(state.players.find(p => p.id === f.a.sent[0].you).position[1], 190 / 20);
    assert.equal(state.players.find(p => p.id === f.b.sent[0].you).position[1], 0);
    assert.equal(f.host.message(f.a, { type: 'result', matchId: id, round: 99 }), false);
  } finally { await f.host.dispose(); }
});

test('a disconnected or timed-out loading member cannot produce standings', async () => {
  const f = setup(); await start(f); f.host.disconnect(f.a); await f.host.pump();
  assert.equal(f.a.sent.at(-1).type, 'dedicated_end'); assert.equal(f.a.sent.at(-1).recorded, false); assert.equal(f.settled, 0);
  const timeout = setup(); await start(timeout); await timeout.advance(120001);
  assert.equal(timeout.a.sent.at(-1).reason, 'loading_timeout'); assert.equal(timeout.disposed, 1);
});
