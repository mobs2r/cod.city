import assert from 'node:assert/strict';
import { createOffhand } from '../web/game/kino-buyables.mjs';
import { readLocal, testsUnless } from './local-fixtures.mjs';
import { createGrenadeActions } from '../web/game/kino-grenades.mjs';
import { createThrowables } from '../web/game/kino-throwables.mjs';
const statsRaw = await readLocal(new URL('../build/kino-weapons.json', import.meta.url));
const stats = statsRaw ? JSON.parse(statsRaw).weapons : null;
const test = testsUnless(stats, 'Kino weapon data is not in this checkout.');
const player = { position: [0, 0, 0], eyeHeight: 60, velocity: [10, 0, 0] };
const dt = 1 / 120, packet = (held, pressed = false) => ({ yaw: 0, pitch: 0, throwLethal: held, pressed: { throwLethal: pressed } });
function setup() { const offhand = createOffhand(stats), events = []; offhand.equipFrags(); offhand.awardRound(1); const actions = createGrenadeActions({ stats, offhand, onPrepare: e => events.push(['prepare', e]), onThrow: e => events.push(['throw', e]) }); return { offhand, events, actions }; }
test('Wii survivor awards: start with two, add two per round, cap four, ignore repeat snapshots and downed players', () => {
  const { offhand } = setup(); assert.equal(offhand.count('frag_grenade_zm'), 2);
  assert.equal(offhand.awardRound(1), 0); offhand.use('frag_grenade_zm'); assert.equal(offhand.awardRound(2), 2); assert.equal(offhand.count('frag_grenade_zm'), 3);
  assert.equal(offhand.awardRound(3), 1); assert.equal(offhand.count('frag_grenade_zm'), 4);
  offhand.use('frag_grenade_zm'); assert.equal(offhand.awardRound(4, { survivor: false }), 0); assert.equal(offhand.count('frag_grenade_zm'), 3);
  offhand.maxAmmo(); assert.equal(offhand.count('frag_grenade_zm'), 4);
});
test('quick tap prepares for native 600 ms, throws after 130 ms delay, consumes once and recovers for 352 ms', () => {
  const { actions, offhand, events } = setup(); actions.step(packet(true, true), dt, player);
  for (let i = 1; i < 87; i++) actions.step(packet(false), dt, player);
  assert.equal(events.filter(e => e[0] === 'throw').length, 0); assert.equal(offhand.count('frag_grenade_zm'), 1);
  actions.step(packet(false), dt, player); assert.equal(events.filter(e => e[0] === 'throw').length, 1); assert.equal(actions.state.phase, 'recover');
  for (let i = 0; i < 42; i++) actions.step(packet(false), dt, player); assert.equal(actions.busy, true);
  actions.step(packet(false), dt, player); assert.equal(actions.busy, false);
});
test('cooking detonates in hand after native preparation plus 3.5 s; inventory and aim remain correct', () => {
  const { actions, offhand, events } = setup(); actions.step(packet(true, true), dt, player);
  for (let i = 1; i < 491; i++) actions.step(packet(true), dt, player);
  assert.equal(events.filter(e => e[0] === 'throw').length, 0);
  actions.step(packet(true), dt, player); const event = events.find(e => e[0] === 'throw')[1]; assert.equal(event.inHand, true); assert.ok(event.cooked >= 3.5 - 1e-8); assert.deepEqual(event.origin, [0, 0, 56]); assert.deepEqual(event.forward, [1, 0, -0]); assert.equal(offhand.count('frag_grenade_zm'), 1);
});
test('offhand cannot start when downed/drinking or empty, held input cannot auto-throw a second grenade, cancel clears state', () => {
  const { actions, offhand, events } = setup(); actions.step(packet(true, true), dt, player, false); assert.equal(actions.busy, false); assert.equal(offhand.count('frag_grenade_zm'), 2);
  actions.step(packet(true, true), dt, player); actions.cancel(); assert.equal(actions.busy, false);
  offhand.use('frag_grenade_zm'); actions.step(packet(true, true), dt, player); assert.equal(actions.busy, false); assert.equal(events.length, 1);
});
test('cooked flight uses remaining native fuse and no invented upward launch boost; in-hand explosion cannot move', () => {
  const explosions = []; const t = createThrowables({ stats, trace: () => ({ fraction: 1, normal: [0, 0, 1], startSolid: false }), onExplode: e => explosions.push(e) });
  t.throw('frag_grenade_zm', { origin: [0, 0, 60], forward: [1, 0, 0], cooked: 3 }); t.step(.1);
  assert.equal(t.live[0].origin[0], 90); assert.equal(t.live[0].origin[2], 52); for (let i = 0; i < 4; i++) t.step(.1); assert.equal(explosions.length, 1);
  t.throw('frag_grenade_zm', { origin: [5, 6, 7], forward: [1, 0, 0], cooked: 3.5, inHand: true }); t.step(dt); assert.deepEqual(explosions[1].origin, [5, 6, 7]);
  assert.throws(() => t.throw('frag_grenade_zm', { origin: [0, 0, 0], forward: [1, 0, 0], cooked: NaN }), /cooking/);
});
