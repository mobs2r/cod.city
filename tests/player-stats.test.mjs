import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProfile, saveProfile, readProfile } from '../web/profile.mjs';
import { ACTIVITY_STATS, playerStatRows, purchaseStat, normalizeZombieRecords, zombieRecordRows } from '../web/player-stats.mjs';
import { createMatchRecorder, settleMatch } from '../web/game/match-results.mjs';
import { menuTickerContent, updateMenuTicker } from '../web/menu-ticker.mjs';

const result = (changes = {}) => ({ id: 'stats-match-0001', mode: 'zombies', map: 'Kino', completed: true, seconds: 180,
  kills: 30, deaths: 1, headshots: 8, rounds: 5, reached: 6, outcome: 'defeat', ...changes });

test('old profiles keep totals without attributing past kills to an invented mode', () => {
  const p = normalizeProfile({ stats: { kills: 100, wins: 4 }, zombieRecords: null });
  assert.equal(p.stats.kills, 100);
  assert.equal(p.stats.byMode.zombies.kills, 0);
  assert.deepEqual(p.zombieRecords, []);
  assert.doesNotThrow(() => normalizeProfile({ stats: null }));
});

test('all modes have distinct counters; campaign co-op aliases campaign and KDR is multiplayer only', () => {
  let p = null;
  for (const mode of ['zombies', 'coop', 'survival', 'director', 'multiplayer']) p = settleMatch(p, result({ id: 'mode-match-' + mode, mode })).profile;
  assert.equal(p.stats.kills, 150);
  for (const mode of ['zombies', 'campaign', 'survival', 'director', 'multiplayer']) assert.equal(p.stats.byMode[mode].kills, 30);
  assert.equal(p.stats.seconds, 900);
  assert.equal(p.stats.headshots, 40);
  assert.equal(new Map(playerStatRows({ stats: p.stats })).get('Multiplayer KDR'), '30.00');
  assert.equal(new Map(playerStatRows({ stats: p.stats, level: 55 })).get('Multiplayer Rank'), 'Unranked');
});

test('purchase stats count paid actions, not denied purchases or taking an offered weapon', () => {
  for (const [kind, key] of Object.entries({ perk: 'sodasDrank', box: 'mysteryBoxGambles', pap: 'weaponsUpgraded', door: 'doorsOpened', weapon: 'wallBuys', power: 'powerSwitches' })) {
    assert.equal(purchaseStat({ bought: true, kind }), key);
    assert.equal(purchaseStat({ bought: false, kind }), null);
  }
  assert.equal(purchaseStat({ bought: true, kind: 'box-weapon' }), null);
  assert.equal(purchaseStat({ bought: true, kind: 'pap-weapon' }), null);
});

test('activity counters persist once and stop after the match ends', () => {
  const recorder = createMatchRecorder({ mode: 'zombies', map: 'Kino', id: 'stats-recorder-01' });
  for (let i = 0; i < 110; i++) recorder.tick(.1);
  for (const key of ACTIVITY_STATS) recorder.activity(key);
  recorder.activity('unknown'); recorder.round(3);
  const done = recorder.finish({ reached: 4 });
  recorder.activity('sodasDrank');
  assert.equal(done.activities.sodasDrank, 1);
  assert.equal(done.activities.unknown, undefined);
  const first = settleMatch(null, done).profile;
  const second = settleMatch(first, done).profile;
  assert.deepEqual(first, second);
  for (const key of ACTIVITY_STATS) assert.equal(first.stats[key], 1);
  let saved;
  const storage = { setItem(key, value) { saved = value; }, getItem() { return saved; } };
  saveProfile(storage, first);
  assert.deepEqual(readProfile(storage), first);
});

test('records use completed rounds, reject assisted/incomplete runs, and preserve best runs', () => {
  const first = settleMatch(null, result()).profile;
  assert.equal(first.zombieRecords[0].rounds, 5);
  assert.equal(first.stats.byMode.zombies.highestRound, 5);
  for (const changes of [{ assisted: true }, { completed: false }]) {
    const next = settleMatch(first, result({ id: 'stats-match-other', rounds: 99, ...changes })).profile;
    assert.deepEqual(next, first);
  }
  const rows = Array.from({ length: 101 }, (_, i) => ({ id: 'record-id-' + i, rounds: i === 0 ? 999 : 1, map: 'Kino', partySize: 1 }));
  const bounded = normalizeZombieRecords(rows);
  assert.equal(bounded.length, 100);
  assert.equal(bounded[0].rounds, 999);
  assert.equal(normalizeZombieRecords([rows[0], rows[0]]).length, 1);
});

test('records separate maps and party sizes with deterministic ties', () => {
  const rows = zombieRecordRows([
    { id: 'record-id-01', rounds: 10, map: 'Kino', partySize: 2, kills: 4 },
    { id: 'record-id-02', rounds: 5, map: 'Kino', partySize: 1, kills: 8 },
    { id: 'record-id-03', rounds: 5, map: 'Kino', partySize: 1, kills: 9 },
  ]);
  assert.deepEqual(rows.map(r => r.id), ['record-id-03', 'record-id-02', 'record-id-01']);
});

test('expanded ticker escapes identity, rejects malformed stats, and scrolls at readable speed', () => {
  const profile = { name: '<img>', stats: { sodasDrank: Infinity, byMode: { multiplayer: { kills: 10, deaths: 4 }, zombies: { kills: 12, highestRound: 5 } } } };
  const content = menuTickerContent('test', profile);
  assert.match(content, /Zombie Kills: 12/); assert.match(content, /Multiplayer KDR: 2.50/);
  assert.match(content, /Sodas Drank: 0/); assert.doesNotMatch(content, /<img>|Infinity|NaN/);
  let duration;
  const track = { parentElement: { clientWidth: 1200 }, scrollWidth: 16000, style: { setProperty(key, value) { duration = value; } } };
  updateMenuTicker(track, 'test', profile);
  assert.ok(parseFloat(duration) > 180);
});
