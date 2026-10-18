import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMpNetMatch, locationMultiplier, MP_MAX_HEALTH, RESPAWN_SECONDS, MP_REGEN_DELAY, MP_REGEN_RATE } from '../web/game/mp-net-match.mjs';
import { setMatchNet, matchNet, rulesPlayers, stateMessage, readState } from '../web/game/match-net.mjs';
import { selectPlayerClip, createMpPlayerMotion } from '../web/game/mp-player-anim.mjs';
import { MultiplayerRules } from '../web/game/session.mjs';

// A two-client relay: what one client sends, the other receives (from = sender).
function relayPair(ids) {
  const handlers = new Map(ids.map(id => [id, []])), sent = [];
  const link = you => ({ matchId: 'm1', you, players: ids.map((id, i) => ({ id, name: id.toUpperCase(), team: i % 2 ? 'b' : 'a' })),
    relay(kind, data) { sent.push({ from: you, kind, data }); for (const [id, list] of handlers) if (id !== you) for (const fn of list) fn({ type: 'relay', matchId: 'm1', from: you, kind, data: structuredClone(data), t: Date.now() }); },
    onRelay(fn) { handlers.get(you).push(fn); return () => handlers.set(you, handlers.get(you).filter(f => f !== fn)); } });
  return { links: Object.fromEntries(ids.map(id => [id, link(id)])), sent };
}
const m16 = { damage: 40, locHead: 1.4, locTorsoUpper: 1, locLeftLegLower: .9 };

test('multiplayer humans regenerate after the damage delay and invalid hits cannot reset recovery', () => {
  const { links } = relayPair(['p1', 'p2']);
  const rules = new MultiplayerRules('tdm', rulesPlayers(links.p1));
  const match = createMpNetMatch({ net: links.p1, localId: 'p1', stats: {}, rules: () => rules });
  match.damageLocal(60, 'p2', 'm16_mp'); assert.equal(match.health, 40);
  match.step(MP_REGEN_DELAY - .25, {}); assert.equal(match.health, 40);
  for (const damage of [0, -5, NaN, Infinity]) match.damageLocal(damage, 'p2', 'm16_mp');
  match.step(.5, {}); assert.equal(match.health, 40 + MP_REGEN_RATE * .25);
  match.damageLocal(5, 'p2'); match.step(MP_REGEN_DELAY, {}); assert.equal(match.health, 40);
  match.step(10, {}); assert.equal(match.health, 100);
  match.damageLocal(100, 'p2'); match.step(1, {}); assert.equal(match.health, 0, 'dead players do not regenerate');
  match.dispose();
});

test('receivers reject human friendly-fire and another player forging a victim death', () => {
  const { links } = relayPair(['p1', 'p2', 'p3']);
  const rules = new MultiplayerRules('tdm', rulesPlayers(links.p1)); const feed = [];
  const match = createMpNetMatch({ net: links.p1, localId: 'p1', stats: {}, rules: () => rules, onFeed: e => feed.push(e) });
  links.p3.relay('hit', { target: 'p1', damage: 100 }); assert.equal(match.health, 100);
  links.p2.relay('kill', { victim: 'p3', killer: 'p2' }); assert.equal(feed.length, 0);
  links.p2.relay('kill', { victim: 'p2', killer: 'p1' }); assert.equal(feed.length, 1);
  assert.equal(match.reportHit({ actor: { playerId: 'p2' }, damage: NaN }), null);
  match.dispose();
});

test('match net link validation and rules players', () => {
  assert.throws(() => setMatchNet({ relay: 1 }), /Invalid/);
  const { links } = relayPair(['p1', 'p2']); setMatchNet(links.p1); assert.equal(matchNet(), links.p1); setMatchNet(null); assert.equal(matchNet(), null);
  assert.deepEqual(rulesPlayers(links.p1, { primary: 'm16_mp' }).map(p => [p.id, p.team, !!p.loadout]), [['p1', 0, true], ['p2', 1, false]]);
  const s = stateMessage({ pos: [1.234, 2, 3], vel: [0, 0, 0], yaw: 90.04, stance: 'bogus', weapon: 'x'.repeat(80), health: 5000 });
  assert.deepEqual([s.pos, s.stance, s.weapon.length, s.health], [[1.2, 2, 3], 'stand', 32, 1000]);
  assert.equal(readState({ pos: [1, 2] }), null); assert.equal(readState({ pos: [1, 2, 3], stance: 'prone' }).stance, 'prone');
});

test('two clients: hits use the original location multipliers, kills reach both rules, respawn after the delay', () => {
  const { links, sent } = relayPair(['p1', 'p2']);
  const rules1 = new MultiplayerRules('tdm', rulesPlayers(links.p1)), rules2 = new MultiplayerRules('tdm', rulesPlayers(links.p2));
  const deaths = [], feeds = [];
  const a = createMpNetMatch({ net: links.p1, localId: 'p1', stats: { m16_mp: m16 }, rules: () => rules1, onFeed: f => feeds.push(f) });
  const b = createMpNetMatch({ net: links.p2, localId: 'p2', stats: { m16_mp: m16 }, rules: () => rules2, onLocalDeath: d => deaths.push(d), onLocalRespawn: () => ({ origin: [1, 2, 3] }) });
  a.step(.1, { pos: [0, 0, 0], vel: [0, 0, 0], yaw: 0, stance: 'stand' });
  assert.ok(sent.some(m => m.from === 'p1' && m.kind === 'state'));
  assert.equal(locationMultiplier(m16, 'head'), 1.4); assert.equal(locationMultiplier(m16, 'left_leg_lower'), .9); assert.equal(locationMultiplier(m16, 'gun'), 1);
  assert.deepEqual(a.reportHit({ weapon: 'm16_mp', damage: 40, actor: { playerId: 'p2', hitLocation: 'head' } }), { target: 'p2', damage: 56, location: 'head' });
  assert.equal(b.health, MP_MAX_HEALTH - 56);
  a.reportHit({ weapon: 'm16_mp', damage: 40, actor: { playerId: 'p2', hitLocation: 'torso_upper' } });
  assert.equal(b.health, 4); assert.equal(b.alive, true);
  a.reportHit({ weapon: 'm16_mp', damage: 40, actor: { playerId: 'p2', hitLocation: 'left_leg_lower' } });
  assert.equal(b.alive, false); assert.equal(deaths[0].killer, 'p1'); assert.equal(deaths[0].weapon, 'm16_mp');
  assert.deepEqual(rules1.scores, [1, 0]); assert.deepEqual(rules2.scores, [1, 0]); assert.equal(feeds[0].victim, 'p2');
  b.step(RESPAWN_SECONDS - .1, { pos: [0, 0, 0] }); assert.equal(b.alive, false);
  b.step(.2, { pos: [0, 0, 0] }); assert.equal(b.alive, true); assert.equal(b.health, MP_MAX_HEALTH);
  assert.equal(rules1.players.get('p2').alive, true, 'respawn relayed');
});

test('no friendly fire in team playlists', () => {
  const { links } = relayPair(['p1', 'p2', 'p3']); // p1 + p3 on team a
  const rules = new MultiplayerRules('tdm', rulesPlayers(links.p1));
  const a = createMpNetMatch({ net: links.p1, localId: 'p1', stats: { m16_mp: m16 }, rules: () => rules });
  assert.equal(a.reportHit({ weapon: 'm16_mp', damage: 40, actor: { playerId: 'p3', hitLocation: 'head' } }), null);
});

test('third-person clip selection follows stance, facing and sprint', () => {
  assert.equal(selectPlayerClip({ vel: [0, 0, 0], stance: 'stand' }).clip, 'pb_stand_alert');
  assert.equal(selectPlayerClip({ vel: [0, 0, 0], stance: 'stand', ads: true }).clip, 'pb_stand_ads');
  assert.equal(selectPlayerClip({ vel: [200, 0, 0], yaw: 0, stance: 'stand' }).clip, 'pb_combatrun_forward_loop');
  assert.equal(selectPlayerClip({ vel: [-200, 0, 0], yaw: 0, stance: 'stand' }).clip, 'pb_combatrun_back_loop');
  assert.equal(selectPlayerClip({ vel: [0, -200, 0], yaw: 0, stance: 'stand' }).clip, 'pb_combatrun_right_loop');
  assert.equal(selectPlayerClip({ vel: [0, 200, 0], yaw: 0, stance: 'crouch' }).clip, 'pb_crouch_run_left');
  assert.equal(selectPlayerClip({ vel: [200, 0, 0], yaw: 0, stance: 'stand', sprint: true }).clip, 'pb_sprint');
  assert.equal(selectPlayerClip({ vel: [0, 0, 0], stance: 'prone' }).clip, 'pb_prone_aim');
  const dead = selectPlayerClip({ vel: [0, 0, 0], stance: 'stand', dead: true, deathIndex: 1 });
  assert.equal(dead.loop, false);
  assert.equal(dead.clip, 'pb_death_faceplant');
  assert.equal(selectPlayerClip({ vel: [200, 0, 0], stance: 'stand', alive: false }).clip, 'pb_death_run_forward_crumple');
  assert.equal(selectPlayerClip({ vel: [0, 0, 0], stance: 'crouch', dead: true }).loop, false);
});

test('motion sampling interpolates the packed model-space samples', () => {
  const meta = { bones: 1, boneNames: ['j_spine4'], data: { quatBytes: 16 }, clips: [{ name: 'pb_x', frames: 2, framerate: 1, samples: 2, sampleFrames: [0, 2], offset: 0, speed: 0 }] };
  const q = new Int16Array([0, 0, 0, 32767, 0, 0, 32767, 0]), t = new Float32Array([0, 0, 0, 10, 0, 0]);
  const bytes = new Uint8Array(16 + 24); bytes.set(new Uint8Array(q.buffer), 0); bytes.set(new Uint8Array(t.buffer), 16);
  const m = createMpPlayerMotion(meta, bytes), pose = m.sample('pb_x', 1, { loop: false });
  assert.ok(Math.abs(pose[4] - 5) < 1e-6); assert.ok(Math.abs(Math.hypot(pose[0], pose[1], pose[2], pose[3]) - 1) < 1e-6); assert.equal(pose[7], 1);
});

test('DiRECTOR: the director has no body, no hit box and takes no damage', async () => {
  const { links } = relayPair(['host', 'p2']);
  links.host.players[0].role = 'director'; links.p2.players[0].role = 'director';
  const spawned = [], actors = { spawn: async o => { const h = { id: 'a' + spawned.length, skeleton: { names: [], bind: [] }, ...o }; spawned.push(h); return h; }, hitTest: () => ({ actorId: 'a0', hitLocation: 'head' }) };
  const rules1 = new MultiplayerRules('ffa', rulesPlayers(links.host)), rules2 = new MultiplayerRules('ffa', rulesPlayers(links.p2));
  const host = createMpNetMatch({ net: links.host, localId: 'host', stats: { m16_mp: m16 }, rules: () => rules1 });
  const player = createMpNetMatch({ net: links.p2, localId: 'p2', actors, stats: { m16_mp: m16 }, rules: () => rules2 });
  host.step(.1, { pos: [0, 0, 500], vel: [0, 0, 0], yaw: 0, stance: 'stand' }); await new Promise(r => setTimeout(r, 0));
  assert.equal(spawned.length, 0, 'the overhead director camera spawns no body on other clients');
  assert.equal(player.hitTest([0, 0, 0], [0, 0, 1000]), null);
  assert.equal(player.reportHit({ weapon: 'm16_mp', damage: 40, actor: { playerId: 'host', hitLocation: 'head' } }), null);
  links.p2.relay('hit', { target: 'host', weapon: 'm16_mp', damage: 500, location: 'head' });
  assert.equal(host.health, MP_MAX_HEALTH); assert.equal(host.alive, true);
});
