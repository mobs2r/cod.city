import test from 'node:test';
import assert from 'node:assert/strict';
import { createDedicatedMatch } from '../runtime/dedicated/match.mjs';
import { createDedicatedHost } from '../runtime/dedicated/host.mjs';
import { createMatchmaking } from '../runtime/matchmaking.mjs';
import { createClientCvars, execCvarLine, readCvars } from '../web/game/client-cvars.mjs';
import { stateMessage, readState } from '../web/game/match-net.mjs';
import { scoreboardMarkup } from '../web/game/scoreboard.mjs';
import { stats, players, fixture } from './helpers/dedicated-fixture.mjs';
import {
  normalizePlayerHex, packPlayerColor, unpackPlayerColor, relayPlayerColor, parsePlayerColorCvar,
  paintPlayerColor, readStoredPlayerColor, writeStoredPlayerColor,
} from '../web/game/player-color.mjs';

const memory = () => {
  const bag = new Map();
  return { getItem: key => bag.has(key) ? bag.get(key) : null, setItem: (key, value) => bag.set(key, String(value)) };
};

test('player colour accepts hex only and packs to 24 bits', () => {
  assert.equal(normalizePlayerHex('#0aF'), '#00aaff');
  assert.equal(normalizePlayerHex('ff00aa'), '#ff00aa');
  for (const bad of ['red', 'rgb(1,2,3)', 'javascript:alert(1)', '#ff00aa;background:url(x)', 'x'.repeat(40), 12, null]) assert.equal(normalizePlayerHex(bad), null);
  assert.equal(packPlayerColor('#ff00aa'), 0xff00aa);
  assert.equal(packPlayerColor(0xff00aa), 0xff00aa);
  assert.equal(packPlayerColor('red'), null);
  assert.equal(unpackPlayerColor(0xff00aa), '#ff00aa');
  assert.equal(relayPlayerColor({ pc: 0xff00aa }), 0xff00aa);
  assert.equal(relayPlayerColor({ pc: 'red' }), null);
  assert.equal(relayPlayerColor({ pc: 0xff00aa, name: 'admin' }), null);
  assert.equal(relayPlayerColor('red'), null);
});

test('cl_playercolor and cl_color share a GMod-style value', () => {
  assert.equal(parsePlayerColorCvar('0.24 0.34 0.41'), '#3d5769');
  assert.equal(parsePlayerColorCvar('2 -1 0.5'), '#ff0080');
  assert.equal(parsePlayerColorCvar('default'), '');
  assert.equal(parsePlayerColorCvar('red'), undefined);
  const storage = memory();
  storage.setItem('cod.city.cvars.v1', JSON.stringify({ crosshairProfiles: { rifle: null }, crosshairUndo: 'CX1-AEAAAAAAAAAA' }));
  const cvars = createClientCvars(storage);
  assert.equal(cvars.exec('cl_playercolor #0af').lines[0].text.includes('#00aaff'), true);
  assert.equal(cvars.get('cl_color'), '#00aaff');
  assert.equal(cvars.get('cl_playercolor'), '#00aaff');
  const again = createClientCvars(storage);
  assert.equal(again.get('cl_color'), '#00aaff');
  assert.equal(execCvarLine(readCvars(storage), 'cl_color not-a-colour').changed, false);
  assert.equal(readCvars(storage).cl_playercolor, '#00aaff');
  assert.equal(readStoredPlayerColor(storage), '#00aaff');
  const kept = JSON.parse(storage.getItem('cod.city.cvars.v1'));
  assert.deepEqual(kept.crosshairProfiles, { rifle: null });
  assert.equal(kept.crosshairUndo, 'CX1-AEAAAAAAAAAA');
  writeStoredPlayerColor(storage, '#112233');
  const rewritten = JSON.parse(storage.getItem('cod.city.cvars.v1'));
  assert.deepEqual(rewritten.crosshairProfiles, { rifle: null });
  assert.equal(rewritten.crosshairUndo, 'CX1-AEAAAAAAAAAA');
  assert.equal(rewritten.cvars.cl_playercolor, '#112233');
  writeStoredPlayerColor(storage, '');
  assert.equal(readStoredPlayerColor(storage), null);
});

test('free-for-all wears the colour and team modes keep a team jacket', () => {
  const ffa = paintPlayerColor({ tint: '#111111' }, '#ff00aa', { teams: false });
  assert.equal(ffa.tint, '#ff00aa');
  assert.equal(ffa.accessoryColors.gloves.tint, '#ff00aa');
  const team = paintPlayerColor({ tint: '#111111', accessoryColors: { hair: { tint: '#222222' } } }, '#ff00aa', { teams: true, team: 0 });
  assert.notEqual(team.tint, '#ff00aa');
  assert.equal(team.accessoryColors.gloves.tint, '#ff00aa');
  assert.equal(team.accessoryColors.boots.tint, '#ff00aa');
  assert.equal(team.accessoryColors.bandana.tint, '#ff00aa');
  assert.equal(team.accessoryColors.hair.tint, '#222222');
  assert.equal(paintPlayerColor({ marker: 1 }, 'red').marker, 1);
});

test('dedicated snapshots carry a packed colour and refuse other strings', async () => {
  const match = await createDedicatedMatch({ mode: 'tdm', mapId: 'test_map', players, arena: fixture().arena, stats, weapon: 'test_rifle' });
  assert.equal(match.setColor('p1', 'red'), false);
  assert.equal(match.setColor('p1', 'javascript:alert(1)'), false);
  assert.equal('pc' in match.snapshot().players[0], false);
  assert.equal(match.setColor('p1', '#ff00aa'), true);
  assert.equal(match.snapshot().players.find(p => p.id === 'p1').pc, 0xff00aa);
  assert.equal('pc' in match.snapshot().players.find(p => p.id === 'p2'), false);
  const wire = JSON.stringify(match.snapshot());
  assert.ok(wire.includes('"pc":16711850'));
  assert.doesNotMatch(wire, /ff00aa|javascript/);
});

test('dedicated ready and colour messages accept hex and drop anything else', async () => {
  const f = fixture(); f.arena.dispose = () => {};
  let time = 0;
  const connection = () => ({ closed: false, sent: [], send(value) { this.sent.push(value); } });
  const a = connection(), b = connection();
  const roster = [a, b].map((conn, i) => ({ connection: conn, account: { verified: true, linkId: `12345678-1234-1234-1234-12345678900${i}`, name: `Player ${i}` } }));
  const host = createDedicatedHost({ now: () => time, allowDevelopment: true,
    loadArena: async () => ({ arena: f.arena, stats, weapon: 'test_rifle' }),
    standings: { settle: async () => ({ accepted: true }) },
  });
  const id = await host.start({ mode: 'tdm', mapId: 'test_map', roster });
  try {
    assert.equal(host.message(a, { type: 'ready', matchId: id, color: 'red' }), false);
    assert.equal(host.message(a, { type: 'ready', matchId: id, color: '#ff00aa' }), true);
    assert.equal(host.message(b, { type: 'ready', matchId: id }), true);
    time += 50; await host.pump();
    const first = a.sent.filter(m => m.type === 'dedicated_snapshot').at(-1).snapshot;
    assert.equal(first.players.find(p => p.id === a.sent[0].you).pc, 0xff00aa);
    assert.equal(host.message(a, { type: 'color', matchId: id, color: 'blue' }), false);
    assert.equal(host.message(a, { type: 'color', matchId: id, color: '#00ff88', extra: true }), false);
    assert.equal(host.message(a, { type: 'color', matchId: id, color: '#00ff88' }), true);
    time += 50; await host.pump();
    const snap = a.sent.filter(m => m.type === 'dedicated_snapshot').at(-1).snapshot;
    assert.equal(snap.players.find(p => p.id === a.sent[0].you).pc, 0x00ff88);
  } finally { await host.dispose(); }
});

test('relay colour is a packed integer sent once, and state repeats are stripped', () => {
  let t = 0;
  const mm = createMatchmaking({ now: () => t, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }] });
  const conn = () => { const out = []; return { sent: out, closed: false, send(m) { out.push(m); } }; };
  const a = conn(), b = conn();
  mm.connect(a); mm.connect(b);
  mm.message(a, { type: 'search', playlist: { id: 'ffa' }, profile: { name: 'A', clan: 'CC', level: 1 } });
  mm.message(b, { type: 'search', playlist: { id: 'ffa' }, profile: { name: 'B', clan: 'CC', level: 1 } });
  t = 16000; mm.tick();
  const relays = () => b.sent.filter(m => m.type === 'relay');
  mm.message(a, { type: 'relay', kind: 'color', data: { pc: 'red' } });
  mm.message(a, { type: 'relay', kind: 'color', data: 'red' });
  assert.equal(relays().some(m => m.kind === 'color'), false);
  mm.message(a, { type: 'relay', kind: 'color', data: { pc: 0xff00aa } });
  assert.deepEqual(relays().find(m => m.kind === 'color').data, { pc: 0xff00aa });
  mm.message(a, { type: 'relay', kind: 'color', data: { pc: 0xff00aa } });
  assert.equal(relays().filter(m => m.kind === 'color').length, 1);
  t += 50;
  const body = { pos: [0, 0, 0], vel: [0, 0, 0], yaw: 0, pitch: 0, stance: 'stand', weapon: 'm1911', health: 100, pc: 0xff00aa };
  mm.message(a, { type: 'relay', kind: 'state', data: stateMessage(body) });
  assert.equal(relays().filter(m => m.kind === 'state').at(-1).data.pc, undefined);
  t += 50;
  mm.message(a, { type: 'relay', kind: 'state', data: stateMessage({ ...body, pc: 0x112233 }) });
  const stamped = relays().filter(m => m.kind === 'state').at(-1).data;
  assert.equal(stamped.pc, 0x112233);
  assert.equal(readState(stamped).pc, 0x112233);
  assert.equal(readState(stateMessage({ pos: [0, 0, 0] })).pc, undefined);
});

test('scoreboard accent uses a validated hex and leaves the name colour alone', () => {
  const html = scoreboardMarkup({
    playlist: 'ffa', ffa: true, clock: '',
    players: [{ id: 'a', name: 'Mason', side: 'allies', color: '#ff00aa', nameStyle: { color: '#9fd0ff', font: 'Arial' } }, { id: 'b', name: 'Bad', color: 'red;x' }],
  });
  assert.match(html, /--sb-player:#ff00aa/);
  assert.match(html, /color:#9fd0ff/);
  assert.doesNotMatch(html, /--sb-player:red/);
});
