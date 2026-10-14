import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKinoCoop, TEAM_POWERUP_REASONS } from '../web/game/kino-coop.mjs';

// In-memory relay between peers (what the matchmaking socket does for one match).
function relayNet(ids) {
  const listeners = new Map(ids.map(id => [id, new Set()]));
  const players = ids.map((id, i) => ({ id, name: 'P' + i, team: null, role: 'player', host: i === 0 }));
  const net = you => ({ matchId: 'm1', you, playlist: 'zombies', players, relay(kind, data) { const msg = JSON.parse(JSON.stringify({ from: you, kind, data })); for (const [id, set] of listeners) if (id !== you && (kind !== 'zhit' || players.find(p => p.id === id).host)) for (const fn of set) fn(msg); }, onRelay(fn) { listeners.get(you).add(fn); return () => listeners.get(you).delete(fn); } });
  return { net };
}
const game = log => ({ interactables: [], ai: () => null, economy: () => ({ add: (p, r) => log.push(['points', p, r]) }), box: () => null, barriers: () => null, inventory: () => ({ state: {} }), perks: () => null, ctx: () => ({}),
  onPowerup: name => log.push(['powerup', name]), onGrenadeResult: r => log.push(['grenade', r.hits, r.kills]), roundStart() {}, gameOver() {}, restart() {} });

test('co-op pickup attribution survives the relay without crediting every teammate', () => {
  const { net } = relayNet(['h', 'c1', 'c2']);
  const credited = [], seen = [];
  const host = createKinoCoop({ net: net('h'), game: game([]) });
  const peers = ['c1', 'c2'].map(id => createKinoCoop({ net: net(id), game: { ...game([]), onPowerup(name, collector) {
    seen.push([id, name]); if (collector === id) credited.push(id);
  } } }));
  host.powerup('full_ammo', 'c2');
  assert.deepEqual(credited, ['c2']);
  assert.equal(seen.length, 2);
  host.dispose(); peers.forEach(peer => peer.dispose());
});

test('co-op powerups: the host replays every grab on clients and pays nuke / carpenter to everyone', () => {
  const { net } = relayNet(['h', 'c1', 'c2']), hl = [], c1 = [], c2 = [];
  const host = createKinoCoop({ net: net('h'), game: game(hl) }), a = createKinoCoop({ net: net('c1'), game: game(c1) }), b = createKinoCoop({ net: net('c2'), game: game(c2) });
  // teammates are known from their state messages
  a.session.step(1, { pos: [0, 0, 0] }); b.session.step(1, { pos: [9, 9, 9] });
  host.powerup('full_ammo'); host.powerup('not_a_powerup');
  assert.deepEqual(c1, [['powerup', 'full_ammo']]); assert.deepEqual(c2, [['powerup', 'full_ammo']]); assert.deepEqual(hl, [], 'the host applies its own grab locally');
  a.powerup('nuke'); assert.equal(c2.length, 1, 'only the host announces grabs');
  host.awardAll(400, 'nuke_powerup');
  assert.deepEqual(c1.at(-1), ['points', 400, 'nuke_powerup']); assert.deepEqual(c2.at(-1), ['points', 400, 'nuke_powerup']);
  assert.deepEqual(TEAM_POWERUP_REASONS, ['nuke_powerup', 'carpenter_powerup']);
  host.dispose(); a.dispose(); b.dispose();
});

test('co-op grenades: the host sends a client its grenade hits and kills, nobody else', () => {
  const { net } = relayNet(['h', 'c1', 'c2']), c1 = [], c2 = [];
  const host = createKinoCoop({ net: net('h'), game: game([]) }), a = createKinoCoop({ net: net('c1'), game: game(c1) }), b = createKinoCoop({ net: net('c2'), game: game(c2) });
  host.grenadeResult('c1', { hits: 3, kills: 2 }); host.grenadeResult('c1', { hits: 0, kills: 0 });
  assert.deepEqual(c1, [['grenade', 3, 2]]); assert.deepEqual(c2, []);
  b.session.event('grenade_result', { to: 'c1', hits: 9, kills: 9 }); assert.equal(c1.length, 1, 'only the host can report a grenade result');
  host.dispose(); a.dispose(); b.dispose();
});
