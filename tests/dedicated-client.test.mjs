import test from 'node:test';
import assert from 'node:assert/strict';
import { createDedicatedClient, dedicatedCommand } from '../web/game/dedicated-client.mjs';
import { createDedicatedHost } from '../runtime/dedicated/host.mjs';
import { dedicatedInput } from '../runtime/dedicated/input.mjs';
import { fixture, stats } from './helpers/dedicated-fixture.mjs';
import { stubTransport } from '../web/matchmaking.mjs';

test('browser serializes controls including Wii aim, not position, damage, time or scores', () => {
  const input = dedicatedCommand({ yaw: 80, aimYaw: .25, aimPitch: -.1, jumpRequested: true, diveRequested: true, pressed: { use: true, throwLethal: true }, moveY: 4, position: [100, 0, 0], damage: 999, dt: 999, kills: 100 }, 0);
  assert.ok(dedicatedInput(input)); assert.equal(input.moveY, 1); assert.equal(input.aimYaw, .25);
  assert.equal(input.jump, true); assert.equal(input.dive, true); assert.equal(input.throwLethal, true);
  for (const key of ['position', 'damage', 'dt', 'kills']) assert.equal(key in input, false);
});

test('browser and host handshake, server movement, stale snapshots and disconnect rejection', async () => {
  const f = fixture(); f.arena.dispose = () => {};
  let time = 0;
  const a = { closed: false, messages: [], send(m) { this.messages.push(m); this.listener?.(m); } }, b = { ...a, messages: [] };
  const host = createDedicatedHost({ now: () => time, loadArena: async () => ({ arena: f.arena, stats, weapon: 'test_rifle' }), standings: { settle() { throw Error('Unexpected settlement'); } } });
  await host.start({ mode: 'tdm', mapId: 'test_map', roster: [a, b].map((connection, i) => ({ connection, account: { verified: true, linkId: `12345678-1234-1234-1234-12345678900${i}` } })) });
  const connect = connection => createDedicatedClient({ initial: connection.messages[0], now: () => time,
    send: m => host.message(connection, m), subscribe: fn => { connection.listener = fn; return () => { connection.listener = null; }; } });
  const ca = connect(a), cb = connect(b);
  try {
    assert.equal(ca.input({ moveY: 1 }), false); ca.ready(); cb.ready();
    assert.equal(ca.status, 'playing'); ca.input({ moveY: 1, yaw: 0 }); time += 50; await host.pump();
    assert.equal(ca.player.position[1], 9.5); assert.equal(cb.player.position[1], 0);
    const original = ca.snapshot; original.players[0].health = 999; assert.equal(ca.player.health, 100);
    a.listener({ type: 'dedicated_snapshot', snapshot: a.messages[0].snapshot }); assert.equal(ca.snapshot.tick, 3);
    time += 2001; assert.equal(ca.status, 'interrupted'); assert.equal(ca.input({ fire: true }), false);
    host.disconnect(b); await host.pump(); assert.equal(ca.result.recorded, false); assert.equal(ca.status, 'ended');
    assert.equal(ca.input({ fire: true }), false);
  } finally { ca.dispose(); cb.dispose(); await host.dispose(); }
});

test('offline test lobby refuses dedicated searches and treats ranked as casual', () => {
  const blocked = stubTransport({ setTimer: () => { throw Error('Must not start bots'); } }); let refused;
  blocked.connect(s => { refused = s; });
  blocked.send({ type: 'search', dedicated: true });
  assert.equal(refused.unavailable, true); assert.equal(refused.phase, 'idle');
  let timers = 0; const casual = stubTransport({ setTimer: () => { timers += 1; return 1; }, clearTimer: () => {} }); let result;
  casual.connect(s => { result = s; });
  casual.send({ type: 'search', ranked: true, playlist: { id: 'ranked_tdm' }, profile: { name: 'A' } });
  assert.equal(result.phase, 'searching'); assert.equal(result.playlist.id, 'tdm'); assert.equal(timers, 1);
});
