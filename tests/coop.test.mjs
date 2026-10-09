import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMatchmaking, PLAYLISTS } from '../runtime/matchmaking.mjs';
import { createCoopSession, snapshotParts, createSnapshotAssembler, coopStateMessage } from '../web/game/coop-session.mjs';
import { createCoopLastStand, REVIVE_TRIGGER_RADIUS, BLEEDOUT_SECONDS, reviveSeconds } from '../web/game/coop-laststand.mjs';
import { createInventory, LASTSTAND_PISTOL_VALUES } from '../web/game/kino-weapon.mjs';
import { createMysteryBox } from '../web/game/kino-box.mjs';
import { createKinoCoop, isKinoCoopNet, KINO_SHARED_KINDS } from '../web/game/kino-coop.mjs';
import { kinoCoopBody, kinoCoopModel } from '../web/game/kino-coop-view.mjs';
import { createMenuNav } from '../web/game/kino-end-screen.mjs';
import { createSurvivalCoop } from '../web/game/survival-coop.mjs';
import { createMatchRecorder } from '../web/game/match-results.mjs';

const conn = () => { const sent = []; return { sent, closed: false, send(m) { sent.push(m); }, last() { return sent[sent.length - 1]; } }; };
const profile = name => ({ name, clan: 'CC', level: 4 });

test('co-op hit receipts require the host, match a pending shot and settle once', () => {
  const { net } = relayNet(['h', 'c', 'other']), confirmed = [];
  let request;
  const h = createCoopSession({ net: net('h'), onHit: (from, data) => { request = data.request; } });
  const c = createCoopSession({ net: net('c'), onHitResult: result => confirmed.push(result) });
  c.hit({ handle: 1, hitLocation: 'head' });
  net('other').relay('zresult', { to: 'c', request, accepted: true, killed: true });
  assert.equal(confirmed.length, 0);
  h.confirmHit('c', request, { killed: true }); h.confirmHit('c', request, { killed: true });
  assert.deepEqual(confirmed, [{ killed: true, hitLocation: 'head' }]);
  c.hit({ handle: 2, hitLocation: 'torso_upper' }); h.confirmHit('c', request, { accepted: true, killed: false });
  assert.equal(confirmed.length, 2); assert.equal(confirmed[1].killed, false);
  c.hit({ handle: 3 }); h.confirmHit('c', request, { killed: false, points: 0 }); assert.equal(confirmed.length, 2);
  c.hit({ handle: 4 }); c.resetHits(); h.confirmHit('c', request, { killed: true }); assert.equal(confirmed.length, 2);
  h.dispose(); c.dispose();
});

for (const mode of ['zombies', 'survival']) test(`${mode} co-op client records confirmed kills and completed rounds before game over`, () => {
  const { net } = relayNet(['h', 'c']);
  const recorder = createMatchRecorder({ mode, map: 'test', id: 'coop-result-123' });
  let result;
  const game = {
    interactables: [], ai: () => ({ damageActor: () => ({ accepted: true, killed: true, points: 60 }) }), economy: () => null,
    onHitResult: hit => { if (hit.killed) recorder.kill(hit); },
    roundStart() {}, waveStart() {}, roundComplete: n => recorder.round(n), waveComplete: n => recorder.round(n),
    gameOver: n => { result = recorder.finish({ reached: n }); },
  };
  const create = mode === 'zombies' ? createKinoCoop : createSurvivalCoop;
  const host = create({ net: net('h'), game }), client = create({ net: net('c'), game });
  client.session.hit({ handle: 4, amount: 100, hitLocation: 'head' });
  const field = mode === 'zombies' ? 'round' : 'wave';
  const snap = (seq, n, phase) => net('h').relay('zsnap', { seq, part: 0, parts: 1, [field]: n, phase, actors: [] });
  snap(1, 1, 'wave'); snap(2, 1, 'intermission'); snap(3, 1, 'intermission');
  snap(4, 2, 'wave'); snap(5, 2, 'over');
  assert.equal(result.kills, 1); assert.equal(result.headshots, 1); assert.equal(result.rounds, 1); assert.equal(result.reached, 2);
  host.dispose(); client.dispose();
});

// In-memory relay between peers (what the matchmaking socket does for one match).
function relayNet(ids) {
  const listeners = new Map(ids.map(id => [id, new Set()])), log = [];
  const players = ids.map((id, i) => ({ id, name: 'P' + i, team: null, role: 'player', host: i === 0 }));
  const net = you => ({ matchId: 'm1', you, playlist: 'zombies', players, relay(kind, data) { const msg = JSON.parse(JSON.stringify({ from: you, kind, data })); log.push(msg); for (const [id, set] of listeners) if (id !== you && (kind !== 'zhit' || players.find(p => p.id === id).host)) for (const fn of set) fn(msg); }, onRelay(fn) { listeners.get(you).add(fn); return () => listeners.get(you).delete(fn); } });
  return { net, log };
}

test('the zombies and survival co-op playlists start real lobbies (no bot fill) and route the co-op kinds', () => {
  assert.deepEqual([PLAYLISTS.zombies.min, PLAYLISTS.zombies.max, PLAYLISTS.survival_coop.max], [2, 4, 2]);
  let t = 0; const mm = createMatchmaking({ now: () => t, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }], testFill: () => true });
  const a = conn(), b = conn(), c = conn(); mm.connect(a, { local: true }); mm.connect(b, { local: true }); mm.connect(c, { local: true });
  mm.message(a, { type: 'search', playlist: { id: 'zombies' }, profile: profile('A') });
  t = 10000; mm.tick(); assert.equal(a.last().phase, 'searching', 'no bots fill a co-op lobby');
  mm.message(b, { type: 'search', playlist: { id: 'zombies' }, profile: profile('B') });
  assert.equal(b.last().phase, 'lobby'); assert.deepEqual(b.last().map, { id: 'zombie_theater', name: 'Kino der Toten' });
  t = 26000; mm.tick(); assert.equal(a.last().phase, 'starting');
  const host = a.last().players.find(p => p.host).id;
  assert.equal(host, a.last().players.find(p => p.you).id, 'the earliest searcher hosts');
  const n = () => b.sent.length, na = () => a.sent.length;
  let before = n(); mm.message(b, { type: 'relay', kind: 'zsnap', data: { seq: 0, part: 0, parts: 1, actors: [] } }); assert.equal(na() >= 0 && a.sent.filter(m => m.kind === 'zsnap').length, 0, 'zsnap from a client is dropped');
  mm.message(a, { type: 'relay', kind: 'zsnap', data: { seq: 0, part: 0, parts: 1, round: 2, actors: [{ id: 1, pos: [1, 2, 3], clip: 'x'.repeat(80) }] } });
  const snap = b.sent.find(m => m.kind === 'zsnap'); assert.ok(snap && snap.data.actors[0].clip.length === 64, 'strings are cut to 64');
  before = a.sent.length; mm.message(b, { type: 'relay', kind: 'zhit', data: { handle: 4, amount: 50 } });
  assert.equal(a.sent.length, before + 1); assert.equal(a.last().kind, 'zhit');
  mm.message(b, { type: 'relay', kind: 'points', data: { to: host, points: 50 } }); assert.notEqual(a.last().kind, 'points', 'points only from the host');
  mm.message(b, { type: 'relay', kind: 'zresult', data: { to: host, request: 1, accepted: true, killed: true } });
  assert.equal(a.sent.filter(m => m.kind === 'zresult').length, 0, 'clients cannot confirm kills');
  const client = b.sent.find(m => m.phase === 'starting').you;
  mm.message(a, { type: 'relay', kind: 'zresult', data: { to: client, request: 1, accepted: true, killed: true } });
  assert.equal(b.last().kind, 'zresult'); assert.equal(b.last().data.killed, true);
  // Co-op kinds are refused outside co-op playlists.
  const d = conn(), e = conn(); mm.connect(d); mm.connect(e);
  mm.message(d, { type: 'search', playlist: { id: 'ffa' }, profile: profile('D') }); mm.message(e, { type: 'search', playlist: { id: 'ffa' }, profile: profile('E') });
  t = 60000; mm.tick(); before = e.sent.length; mm.message(d, { type: 'relay', kind: 'coop', data: { e: 'door' } }); assert.equal(e.sent.filter(m => m.kind === 'coop').length, 0);
});

test('snapshot assembly rejects malformed, duplicate and interleaved older frames', () => {
  const assemble = createSnapshotAssembler();
  const part = (seq, index = 0, parts = 2) => ({ seq, part: index, parts, actors: [{ id: seq * 10 + index }] });
  for (const malformed of [part(-1), part(1, -1), part(1, 2), part(1, 0, 17), part(1.5)]) assert.equal(assemble(malformed), null);
  assert.equal(assemble(part(1)), null);
  assert.equal(assemble(part(2)), null);
  assert.equal(assemble(part(1, 1)), null);
  assert.equal(assemble(part(2, 1, 3)), null);
  assert.deepEqual(assemble(part(2, 1)).actors.map(a => a.id), [20, 21]);
  assert.equal(assemble(part(2, 1)), null);
  assert.equal(assemble(part(2)), null);
});

test('snapshots split into relay-sized parts and reassemble; late parts are ignored', () => {
  const actors = Array.from({ length: 24 }, (_, i) => ({ id: i, kind: 'zombie', handle: 100 + i, pos: [1234.5, -2345.6, 78.9], yaw: 123, clip: 'ai_zombie_walk_v' + i, at: 1.25, dead: false, hidden: false }));
  const parts = snapshotParts({ t: 12.3, round: 4, phase: 'round', actors }, 7, 1200);
  assert.ok(parts.length > 1 && parts.every(p => JSON.stringify(p).length <= 1300));
  const assemble = createSnapshotAssembler();
  assert.equal(assemble(snapshotParts({ t: 1, actors: [] }, 6)[0]).t, 1);
  let full = null; for (const p of parts) full = assemble(p) ?? full;
  assert.equal(full.actors.length, 24); assert.equal(full.round, 4); assert.equal(assemble(snapshotParts({ t: 0, actors: [] }, 5)[0]), null, 'an older snapshot is dropped');
});

test('co-op session: states, host snapshots, client hits, awarded points and events', () => {
  const { net } = relayNet(['host', 'cli']);
  const got = { snaps: [], hits: [], points: [], events: [] };
  const host = createCoopSession({ net: net('host'), onHit: (from, d) => got.hits.push([from, d]), onEvent: (e, d, from) => got.events.push(['host', e, from]) });
  const cli = createCoopSession({ net: net('cli'), onSnapshot: s => got.snaps.push(s), onPoints: p => got.points.push(p), onEvent: (e, d, from) => got.events.push(['cli', e, from, d]) });
  assert.equal(host.isHost, true); assert.equal(cli.isHost, false);
  host.step(.1, { pos: [1, 2, 3], health: 100, points: 500 }, { snapshot: () => ({ t: 1, round: 1, phase: 'round', actors: [{ id: 3, handle: 9, pos: [0, 0, 0] }] }) });
  cli.step(.1, { pos: [4, 5, 6], health: 40, downed: true, points: 750 });
  assert.equal(got.snaps.length, 1); assert.equal(got.snaps[0].actors[0].handle, 9);
  assert.deepEqual(host.players()[0], { id: 'cli', name: 'P1', position: [4, 5, 6], origin: [4, 5, 6], health: 40, downed: true, targetable: true, points: 750 });
  cli.hit({ handle: 9, amount: 150, weapon: 'm1911_zm' }); assert.deepEqual(got.hits[0], ['cli', { handle: 9, amount: 150, weapon: 'm1911_zm', request: 1 }]);
  host.award('cli', 60, 'zombie_kill'); assert.deepEqual(got.points[0], { points: 60, reason: 'zombie_kill' });
  host.event('damage', { target: 'cli', amount: 50 }); assert.equal(got.events.at(-1)[1], 'damage');
  assert.equal(coopStateMessage({ pos: [1, 2, 3], out: true }).out, true);
});

test('last stand: 45 s bleed-out, revive in 3 s (1.5 s with Quick Revive) within 75 units, respawn next round', () => {
  const calls = []; const ls = createCoopLastStand({ onDown: () => calls.push('down'), onRevived: by => calls.push('revived:' + by), onBleedOut: () => calls.push('out'), onRespawn: () => calls.push('respawn') });
  assert.deepEqual([REVIVE_TRIGGER_RADIUS, BLEEDOUT_SECONDS, reviveSeconds(false), reviveSeconds(true)], [75, 45, 3, 1.5]);
  ls.down(); assert.equal(ls.downed, true); assert.equal(ls.down(), false);
  for (let i = 0; i < 44 * 10; i++) ls.step(.1); assert.equal(ls.state, 'downed');
  ls.revived('p2'); assert.equal(ls.state, 'up');
  ls.down(); for (let i = 0; i < 451; i++) ls.step(.1); assert.equal(ls.state, 'out');
  ls.roundStart(); assert.equal(ls.state, 'up'); assert.deepEqual(calls, ['down', 'revived:p2', 'down', 'out', 'respawn']);
  // Reviving a teammate: hold use inside the trigger.
  const me = createCoopLastStand(), mate = [{ id: 'b', pos: [60, 0, 0], downed: true }];
  let done = null; for (let i = 0; i < 29; i++) done = me.step(.1, { useHeld: true, teammates: mate, self: { position: [0, 0, 0] } }) ?? done;
  assert.equal(done, null); assert.equal(me.step(.11, { useHeld: true, teammates: mate, self: { position: [0, 0, 0] } }), 'b');
  for (let i = 0; i < 15; i++) done = me.step(.1, { useHeld: true, teammates: mate, self: { position: [0, 0, 0], quickRevive: true } });
  assert.equal(done, 'b', 'Quick Revive halves the revive time');
  assert.equal(me.step(5, { useHeld: true, teammates: [{ id: 'c', pos: [80, 0, 0], downed: true }], self: { position: [0, 0, 0] } }), null, 'outside the 75-unit trigger');
});

test('last stand weapons: best owned pistol by level.pistol_values else the M1911, ammo restored on revive', () => {
  const S = { clipSize: 8, startRounds: 32, maxRounds: 80, damage: 20, fireTime: 96, reloadTime: 1600, raiseTime: 100, dropTime: 100, fireType: 1, shotCount: 1 };
  const stats = { m1911_zm: { ...S, weaponClass: 4 }, python_zm: { ...S, clipSize: 6, weaponClass: 4 }, ak74u_zm: { ...S, clipSize: 20, weaponClass: 2 }, ray_gun_zm: { ...S, clipSize: 20, weaponClass: 4 } };
  const inv = createInventory({ stats, trace: () => ({ fraction: 1, normal: [0, 0, 1] }) });
  inv.give('ak74u_zm'); assert.equal(inv.lastStand(), 'm1911_zm'); assert.deepEqual(inv.state.slots, ['m1911_zm']); assert.equal(inv.state.stock, 16);
  inv.endLastStand(); assert.deepEqual(inv.state.slots, ['ak74u_zm']);
  inv.give('python_zm'); const before = inv.weapons.find(w => w.name === 'python_zm');
  assert.equal(inv.lastStand(), 'python_zm'); assert.equal(inv.state.stock, 12, 'stock = clip x 2');
  inv.endLastStand(); assert.equal(inv.weapons.find(w => w.name === 'python_zm').stock, before.stock, 'pistol ammo restored');
  assert.ok(LASTSTAND_PISTOL_VALUES.indexOf('ray_gun_zm') > LASTSTAND_PISTOL_VALUES.indexOf('python_zm'));
});

test('a Mystery Box spin replays identically on another peer after the host order sync', async () => {
  const map = JSON.parse(await readFile(new URL('../build/kino-map.json', import.meta.url), 'utf8').catch(() => 'null'));
  if (!map) return;
  let seed = 1; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const a = createMysteryBox({ map, random: rand }), b = createMysteryBox({ map, random: Math.random });
  assert.equal(b.syncOrder(a.order), true); assert.deepEqual(b.order, a.order);
  const ctx = { inventory: { has: () => false }, offhand: { has: () => false }, economy: { spend: () => true, add: () => {} } };
  const chest = a.interactables.find(i => i.enabled());
  const r = chest.use(ctx); assert.equal(r.kind, 'box'); assert.ok(r.spin.final && r.spin.names.length === 4);
  assert.equal(b.replay(r.spin), true);
  for (let i = 0; i < 120; i++) { a.step(.05, ctx); b.step(.05, ctx); }
  assert.equal(b.state.final, a.state.final); assert.equal(b.state.phase, a.state.phase);
  // Only the spinning player can take the weapon.
  const bChest = b.interactables.find(i => i.label === chest.label);
  if (a.state.phase === 'offer') assert.equal(bChest.use(ctx).reason, 'busy');
});

test('Kino co-op glue: shared kinds, bodies, zombie models and the host-only restart menu', () => {
  assert.deepEqual(KINO_SHARED_KINDS, ['door', 'power', 'trap', 'teleporter', 'teleporter-pad']);
  assert.equal(isKinoCoopNet({ players: [{}, {}], playlist: 'zombies' }), true); assert.equal(isKinoCoopNet({ players: [{}] }), false); assert.equal(isKinoCoopNet({ players: [{}, {}], playlist: 'survival_coop' }), false);
  assert.equal(kinoCoopBody(0).model, 'c_usa_dempsey_fb'); assert.deepEqual(kinoCoopBody(3).attachments, ['c_ger_richtofen_head']);
  assert.deepEqual(kinoCoopModel({ id: 6, kind: 'zombie' }).attachments, ['c_ger_zombie_head3']); assert.equal(kinoCoopModel({ id: 1, kind: 'dog' }).model, 'zombie_wolf');
  // A client relays use of shared interactables; the host replays them with a free context.
  const { net } = relayNet(['h', 'c']); const used = [];
  const items = [{ kind: 'wall-buy', use: () => used.push('wall') }, { kind: 'door', use: ctx => used.push('door:' + ctx.economy.spend(5000)) }];
  const base = { interactables: items, ai: () => null, box: () => null, barriers: () => null, economy: () => ({ points: 0, add() {} }), inventory: () => ({ state: {} }), perks: () => null, ctx: () => ({}), restart: () => used.push('restart'),
    onDown() {}, onRevived() {}, onBleedOut() {}, onRespawn() {}, damageLocal() {}, roundStart() {}, gameOver() {} };
  const h = createKinoCoop({ net: net('h'), actors: null, game: base }), c = createKinoCoop({ net: net('c'), actors: null, game: base });
  c.bought(items[1], { bought: true, kind: 'door' }); c.bought(items[0], { bought: true, kind: 'weapon' });
  assert.deepEqual(used, ['door:true'], 'only shared kinds replay, at no cost');
  h.restartRequest(); c.restartRequest(); assert.deepEqual(used, ['door:true', 'restart'], 'restart comes only from the host');
  assert.equal(createMenuNav(1).focus, 0);
});
