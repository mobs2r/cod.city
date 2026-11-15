import test from 'node:test';
import assert from 'node:assert/strict';
import { createDedicatedMatch } from '../runtime/dedicated/match.mjs';
import { enemyVisible, eventsForViewer, eyeCanSee, presentedPlayers } from '../web/game/third-person-visibility.mjs';
import { stats, players, fixture } from './helpers/dedicated-fixture.mjs';

const viewer = { id: 'me', position: [0, 0, 0], eyeHeight: 60, team: 0 };
const ally = { id: 'ally', position: [30, 80, 0], eyeHeight: 60, team: 0 };
const hidden = { id: 'hidden', position: [0, 200, 0], eyeHeight: 60, team: 1, health: 80, kills: 2 };
const seen = { id: 'seen', position: [180, 0, 0], eyeHeight: 60, team: 1 };

function wall(request) {
  const end = request.end ?? request.start;
  if (end[1] > 100) return { fraction: 0.2, startSolid: false };
  return { fraction: 1, startSolid: false };
}

test('eye traces cull enemies the body cannot see and keep teammates', () => {
  assert.equal(eyeCanSee([0, 0, 60], [0, 200, 60], wall), false);
  assert.equal(enemyVisible(viewer, hidden, wall), false);
  assert.equal(enemyVisible(viewer, seen, wall), true);
  const shown = presentedPlayers([viewer, ally, hidden, seen], viewer, { mode: 'tdm', trace: wall });
  assert.equal(shown.find(player => player.id === 'ally').hidden, undefined);
  assert.deepEqual(shown.find(player => player.id === 'ally').position, ally.position);
  assert.equal(shown.find(player => player.id === 'seen').hidden, undefined);
  const concealed = shown.find(player => player.id === 'hidden');
  assert.equal(concealed.hidden, true);
  assert.equal(concealed.position, undefined);
  assert.equal(concealed.velocity, undefined);
  assert.equal(concealed.kills, 2);
  const shots = eventsForViewer([
    { type: 'shot', player: 'hidden', origin: [0, 200, 60] },
    { type: 'shot', player: 'me', origin: [0, 0, 60] },
    { type: 'damage', target: 'me', attacker: 'hidden' },
  ], ['me', 'ally', 'seen'], 'me');
  assert.equal(shots.some(event => event.type === 'shot' && event.player === 'hidden'), false);
  assert.equal(shots.some(event => event.type === 'shot' && event.player === 'me'), true);
  assert.equal(shots.some(event => event.type === 'damage'), true);
});

test('the dedicated server culls from the eye, flags a forced view, and still shoots from the eye', async () => {
  const blocked = fixture();
  blocked.arena.trace = request => {
    const start = request.start ?? [0, 0, 0], end = request.end ?? start;
    if (start[0] < 50 && end[0] > 50) return { fraction: Math.min(0.99, (50 - start[0]) / (end[0] - start[0])), startSolid: false, normal: [1, 0, 0] };
    return { fraction: 1, startSolid: false, normal: [0, 0, 1] };
  };
  const open = await createDedicatedMatch({ mode: 'tdm', mapId: 'test_map', players, arena: blocked.arena, stats, weapon: 'test_rifle', view: { match: 'allow' } });
  const mine = open.clientSnapshot('p1');
  const other = mine.players.find(player => player.id === 'p2');
  assert.equal(other.hidden, true);
  assert.equal(other.position, undefined);
  assert.equal(mine.players.find(player => player.id === 'p1').position[0], 0);
  const team = await createDedicatedMatch({
    mode: 'tdm', mapId: 'test_map',
    players: [players[0], { ...players[1], team: 0 }, { id: 'p3', accountId: 'account3', name: 'Three', team: 1 }],
    arena: blocked.arena, stats, weapon: 'test_rifle',
  });
  assert.deepEqual(team.clientSnapshot('p1').players.find(player => player.id === 'p2').position, [100, 0, 0]);
  assert.equal(team.clientSnapshot('p1').players.find(player => player.id === 'p3').hidden, true);

  const forced = await createDedicatedMatch({ mode: 'ffa', mapId: 'test_map', players, arena: fixture().arena, stats, weapon: 'test_rifle', view: { match: 'first' } });
  assert.equal(forced.snapshot().view.mode, 'first');
  assert.equal(forced.input('p1', { seq: 0, view: 'third', fire: true }), true);
  assert.equal(forced.snapshot().players.find(player => player.id === 'p1').view, 'first');
  forced.step();
  const forcedEvents = forced.takeEvents();
  assert.equal(forcedEvents.find(event => event.type === 'view_flag').kind, 'forced_third_person');
  assert.deepEqual(forcedEvents.find(event => event.type === 'shot').origin, [0, 0, 60]);
  assert.equal(forced.input('p1', { seq: 1, view: 'third' }), true);
  assert.equal(forced.takeEvents().filter(event => event.type === 'view_flag').length, 0);

  const spoof = await createDedicatedMatch({ mode: 'tdm', mapId: 'test_map', players, arena: fixture().arena, stats, weapon: 'test_rifle' });
  assert.equal(spoof.input('p1', { seq: 0, camera: [999, 999, 999], fire: true }), false);
  assert.equal(spoof.takeEvents().some(event => event.kind === 'camera_position'), true);
  spoof.input('p1', { seq: 0, fire: true, view: 'third' });
  spoof.step();
  assert.deepEqual(spoof.takeEvents().find(event => event.type === 'shot').origin, [0, 0, 60]);
});
