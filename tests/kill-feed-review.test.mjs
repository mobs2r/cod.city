import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyKill, feedNameStyle } from '../web/game/kill-feed.mjs';
import { readOmertaChatStyle } from '../web/game/chat-protocol.mjs';
import { postGamePlayers } from '../web/game/lineup-cosmetics.mjs';
import { OPERATOR_BODY } from '../web/game/operator-state.mjs';
import { createMpNetMatch } from '../web/game/mp-net-match.mjs';

test('feed distinguishes wallbang headshots, grenades, melee and streaks', () => {
  assert.deepEqual(classifyKill({ weapon: 'galil_mp', location: 'head', penetrated: true }).methods, ['headshot', 'wallbang']);
  assert.equal(classifyKill({ weapon: 'frag_grenade_mp' }).grenade, true);
  assert.equal(classifyKill({ weapon: 'bowie_knife' }).family, 'melee');
  for (const weapon of ['rcxd', 'predator_missile']) assert.equal(classifyKill({ weapon }).family, 'streak');
  assert.equal(classifyKill().family, 'world');
});

test('Omerta styles are optional and cannot inject arbitrary CSS', () => {
  assert.deepEqual(readOmertaChatStyle({ chat: { color: '#12abef', font: 'Roboto Mono' } }), { color: '#12abef', font: 'Roboto Mono' });
  assert.equal(readOmertaChatStyle({ chat: { color: '#e4ebdb', font: 'Arial' } }), null);
  assert.equal(readOmertaChatStyle({ chat: { color: 'url(x)', font: 'Arial;display:none' } }), null);
  assert.equal(feedNameStyle({ team: 'allies' }).color, '#9fd0ff');
});

test('post-game roster keeps customizer colors and rig identity without duplicating bots', () => {
  const players = postGamePlayers([{ id: 'p', name: 'Player', appearance: { tint: '#123456' } }], [{ id: 1, name: 'Bot' }, { id: 'bot1' }]);
  assert.equal(players.length, 2);
  assert.equal(players[0].appearance.model, OPERATOR_BODY);
  assert.equal(players[0].appearance.tint, '#123456');
  assert.equal(players[1].appearance.model, OPERATOR_BODY);
});

test('wallbang metadata survives the merge without losing assist credit', () => {
  let receive; const sent = [], feed = []; let assists = 0;
  const net = { players: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], onRelay(fn) { receive = fn; return () => {}; }, relay(kind, data) { sent.push({ kind, data }); } };
  const match = createMpNetMatch({ net, localId: 'a', rules: () => null, onFeed: item => feed.push(item), onAssist: () => assists++ });
  receive({ from: 'b', kind: 'hit', data: { target: 'a', damage: 10, weapon: 'galil_mp' } });
  receive({ from: 'c', kind: 'hit', data: { target: 'a', damage: 100, weapon: 'galil_mp', penetrated: true, mod: 'MOD_RIFLE_BULLET' } });
  const kill = sent.find(item => item.kind === 'kill').data;
  assert.deepEqual(kill.assists, ['b']);
  assert.equal(kill.penetrated, true);
  assert.equal(feed.at(-1).penetrated, true);
  receive({ from: 'b', kind: 'kill', data: { victim: 'b', killer: 'c', assists: ['a'], penetrated: true } });
  assert.equal(assists, 1);
  match.dispose();
});
