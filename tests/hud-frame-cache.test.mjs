import test from 'node:test';
import assert from 'node:assert/strict';
import { mountScoreboard, scoreboardMarkup } from '../web/game/scoreboard.mjs';
import { renderKillFeed } from '../web/game/kill-feed.mjs';

function dom() {
  let writes = 0, clears = 0;
  const doc = { createTextNode: text => ({ textContent: text }), createElement: tag => ({
    tag, ownerDocument: doc, children: [], dataset: {}, style: {}, textContent: '',
    get childElementCount() { return this.children.length || Number(!!this.html); },
    set innerHTML(value) { this.html = value; writes++; },
    get innerHTML() { return this.html; },
    append(...nodes) { this.children.push(...nodes); }, setAttribute() {},
    replaceChildren() { this.children = []; clears++; }, remove() {},
  }) };
  return { parent: doc.createElement('main'), counts: () => ({ writes, clears }) };
}

test('Tab scoreboard updates the clock, score, ping and cosmetics without needless DOM writes', () => {
  const d = dom(), board = mountScoreboard(d.parent);
  const state = { clock: '9:10', scores: [0, 0], players: [{ id: 'p', name: 'Player', team: 'axis', ping: 20 }] };
  board.render(state, true); const first = d.counts().writes;
  for (let i = 0; i < 120; i++) board.render(state, true);
  assert.equal(d.counts().writes, first);
  state.clock = '9:09'; state.scores[1] = 4; state.players[0].clan = 'CIA'; state.players[0].ping = 42;
  state.players[0].nameStyle = { color: '#39ff14', font: 'Roboto Mono' };
  board.render(state, true);
  assert.equal(d.counts().writes, first + 1);
  assert.match(board.element.innerHTML, /9:09/); assert.match(board.element.innerHTML, /<i>4<\/i>/);
  assert.match(board.element.innerHTML, /\[CIA\]/); assert.match(board.element.innerHTML, /Roboto Mono/);
  assert.match(board.element.innerHTML, /<td>42<\/td>/); assert.match(board.element.innerHTML, /data-side="axis"/);
  const html = scoreboardMarkup({ scores: ['<img>', 0], players: [{ ping: '<script>' }] });
  assert.doesNotMatch(html, /<img>|<script>/);
  board.dispose();
});

test('killfeed preserves existing emote DOM until entries or displayed identity change', () => {
  const d = dom(), host = d.parent;
  const rows = [{ killer: 'p', victim: 'q', weapon: 'galil_mp' }];
  const players = [{ id: 'p', name: 'Player', team: 'allies' }, { id: 'q', name: 'Other' }];
  renderKillFeed(host, rows, players); const count = d.counts().clears, row = host.children[0];
  for (let i = 0; i < 120; i++) { players[0].position = [i, 0, 0]; renderKillFeed(host, rows, players); }
  assert.equal(d.counts().clears, count); assert.equal(host.children[0], row);
  players[0].nameStyle = { color: '#39ff14' }; renderKillFeed(host, rows, players);
  assert.equal(d.counts().clears, count + 1);
  rows[0].penetrated = true; renderKillFeed(host, rows, players);
  assert.equal(host.children[0].dataset.wallbang, 'true');
  renderKillFeed(host, [], players); assert.equal(host.hidden, true); assert.equal(host.children.length, 0);
});
