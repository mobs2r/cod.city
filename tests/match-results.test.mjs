import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatchRecorder, matchXP, multiplayerOutcome, normalizeMatchResult, settleMatch } from '../web/game/match-results.mjs';
import { normalizeProfile, saveProfile, readProfile } from '../web/profile.mjs';
import { afterActionMarkup } from '../web/game/kino-end-screen.mjs';
const result = (changes = {}) => ({ id: 'match-12345678', mode: 'zombies', map: 'Kino der Toten', completed: true, seconds: 120, kills: 20, headshots: 5, deaths: 1, rounds: 2, reached: 3, outcome: 'defeat', ...changes });

test('completed modes contribute to one shared rank and saved lifetime stats', () => {
  const first = settleMatch(null, result());
  assert.equal(first.receipt.gained, 550); assert.equal(first.receipt.after.level, 1);
  const second = settleMatch(first.profile, result({ id: 'match-87654321', mode: 'survival' }));
  assert.equal(second.profile.xp, 1100); assert.equal(second.receipt.after.level, 2); assert.equal(second.profile.stats.matches, 2); assert.equal(second.profile.stats.kills, 40);
  const storage = { value: '', setItem(k,v) { this.value=v; }, getItem() { return this.value; } };
  saveProfile(storage, second.profile); assert.deepEqual(readProfile(storage), second.profile);
});
test('a match receipt cannot be awarded again after menu navigation or reload', () => {
  const first = settleMatch(null, result()), second = settleMatch(normalizeProfile(first.profile), result());
  assert.equal(second.receipt.duplicate, true); assert.equal(second.receipt.gained, 0); assert.deepEqual(second.profile, first.profile);
});
test('early exits, idle deaths and assisted sessions do not manufacture XP', () => {
  for (const changes of [{ completed: false }, { assisted: true }, { seconds: 2 }, { kills: 0, headshots: 0, rounds: 0 }]) assert.equal(matchXP(result(changes)).total, 0);
  assert.equal(settleMatch(null, result({ completed: false })).profile.stats.matches, 0);
});
test('recorder separates reached round from completed rounds and freezes on finish', () => {
  const r = createMatchRecorder({ mode: 'survival', map: 'Nuketown', id: 'match-recorder1' });
  for (let i=0;i<600;i++) r.tick(1/60);
  r.kill({ hitLocation: 'head' }); r.round(1); r.round(1); r.down();
  const done = r.finish({ reached: 2 });
  assert.equal(done.kills,1); assert.equal(done.headshots,1); assert.equal(done.rounds,1); assert.equal(done.reached,2);
  r.kill(); r.round(20); r.tick(20); assert.equal(r.finish(),done); assert.equal(done.rounds,1);
});
test('multiplayer results use the rules ledger, not hit predictions', () => {
  const r = createMatchRecorder({ mode: 'multiplayer', map: 'Nuketown', id: 'match-net1234' });
  const done = r.finish({ outcome:'victory', player:{ kills:12, deaths:5 } });
  assert.equal(done.kills,12); assert.equal(done.deaths,5); assert.equal(done.outcome,'victory');
});
test('report escapes text and never advertises local XP as currency', () => {
  const r = result({ map:'<img src=x onerror=alert(1)>' }), {receipt} = settleMatch(null,r);
  const html = afterActionMarkup(r,receipt);
  assert.match(html,/&lt;img/); assert.doesNotMatch(html,/<img/); assert.match(html,/SHARED RANK/); assert.match(html,/Saved on this device/);
  assert.doesNotMatch(html,/coins|Illicit points/i);
});
test('invalid results and unbounded values cannot break the saved profile', () => {
  assert.throws(()=>normalizeMatchResult(result({id:'<script>'})));
  assert.throws(()=>normalizeMatchResult(result({mode:'unknown'})));
  const r=normalizeMatchResult(result({kills:-1,headshots:NaN,seconds:Infinity}));
  assert.equal(r.kills,0); assert.equal(r.headshots,0); assert.equal(r.seconds,0);
});

test('receipt reports only XP that fits in the saved profile', () => {
  const settled = settleMatch({ xp: 999_999_990 }, result());
  assert.equal(settled.profile.xp, 1_000_000_000);
  assert.equal(settled.receipt.gained, 10);
  assert.equal(settled.receipt.after.xp, settled.profile.xp);
});

test('match outcome handles teams, free-for-all and infected factions', () => {
  const rules = { phase: 'ended', winner: 0, definition: { id: 'tdm', teams: true }, players: new Map([['me', { team: 0, infected: false }]]) };
  assert.equal(multiplayerOutcome(rules, 'me'), 'victory');
  rules.winner = 1; assert.equal(multiplayerOutcome(rules, 'me'), 'defeat');
  rules.definition = { id: 'ffa', teams: false }; rules.winner = 'me'; assert.equal(multiplayerOutcome(rules, 'me'), 'victory');
  rules.definition.id = 'infected'; rules.winner = 'survivors'; assert.equal(multiplayerOutcome(rules, 'me'), 'victory');
  rules.players.get('me').infected = true; assert.equal(multiplayerOutcome(rules, 'me'), 'defeat');
  rules.winner = 'infected'; assert.equal(multiplayerOutcome(rules, 'me'), 'victory');
  rules.winner = 'draw'; assert.equal(multiplayerOutcome(rules, 'me'), 'draw');
});
