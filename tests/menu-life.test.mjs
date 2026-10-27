import test from 'node:test';
import assert from 'node:assert/strict';
import { menuPulseLines, menuTickerExtras, MENU_TIPS, rememberMenuPulse, currentPulseLines } from '../web/menu-pulse.mjs';
import { menuTickerContent, updateMenuTicker } from '../web/menu-ticker.mjs';

test('pulse lines use standings and the open lobby without names or invented population', () => {
  assert.deepEqual(menuPulseLines(), []);
  assert.deepEqual(menuPulseLines({ competitive: { available: false } }), ['Dedicated test server: offline']);
  assert.deepEqual(menuPulseLines({ competitive: { available: true } }), ['Dedicated test server: ready']);
  const lines = menuPulseLines({
    boards: {
      tdm: [{ name: '<Player>', rating: 1204.2, wins: 3 }, { name: 'Other', rating: 900 }],
      zombies: [{ name: '<img>', partySize: 2, completedRounds: 14, startedAt: 50 }, { partySize: 1, completedRounds: 30, startedAt: 10 }],
    },
    lobby: 4,
    searching: null,
  });
  assert.deepEqual(lines, [
    'Verified TDM board: 2 listed · top rating 1204',
    'Recent verified Kino run: 2 players · 14 rounds',
    'Lobby: 4 players',
  ]);
  assert.equal(lines.join(' ').includes('<'), false);
  assert.equal(lines.join(' ').includes('Player'), false);
  assert.equal(menuPulseLines({ boards: { error: true, tdm: null } }).includes('Verified standings: unavailable'), true);
  assert.deepEqual(menuPulseLines({ searching: 2 }), ['Searching: 2 more needed']);
  assert.deepEqual(menuPulseLines({ lobby: 1 }), ['Lobby: 1 player']);
  assert.equal(menuPulseLines({ lobby: 1.5, searching: -1, boards: { tdm: [{ rating: NaN }] } }).length, 0);
});

test('ticker extras rotate a tip and escape when drawn', () => {
  const first = menuTickerExtras(['Dedicated test server: offline'], 0);
  const later = menuTickerExtras(['Dedicated test server: offline'], 14000);
  assert.equal(first[0], MENU_TIPS[0]);
  assert.equal(later[0], MENU_TIPS[1]);
  assert.equal(first[1], 'Dedicated test server: offline');
  const drawn = menuTickerContent('0.1.0', { name: 'Player', level: 1 }, ['<script>']);
  assert.match(drawn, /&lt;script&gt;/);
  assert.match(drawn, /cod\.city v0\.1\.0/);
  assert.equal(menuTickerContent('0.1.0', { name: 'Player', level: 1 }).includes('<script>'), false);
});

test('home ticker keeps its lap until the live lines change', () => {
  let html = '', writes = 0;
  const track = { parentElement: { clientWidth: 400 }, scrollWidth: 200, get innerHTML() { return html; }, set innerHTML(value) { html = value; writes++; }, style: { setProperty() {} } };
  const profile = { name: 'Player', level: 1 };
  updateMenuTicker(track, '0.1.0', profile, ['Dedicated test server: offline']);
  const first = writes;
  updateMenuTicker(track, '0.1.0', profile, ['Dedicated test server: offline']);
  assert.equal(writes, first);
  updateMenuTicker(track, '0.1.0', profile, ['Dedicated test server: ready']);
  assert.ok(writes > first);
  assert.match(html, /Dedicated test server: ready/);
  rememberMenuPulse({ competitive: { available: false, authority: 'dedicated' }, boards: null });
  assert.deepEqual(currentPulseLines({ phase: 'idle', players: [], need: 0 }), ['Dedicated test server: offline']);
  assert.deepEqual(currentPulseLines({ phase: 'lobby', players: [{}, {}, {}] }), ['Dedicated test server: offline', 'Lobby: 3 players']);
});
