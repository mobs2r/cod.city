import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatchmaking } from '../runtime/matchmaking.mjs';

const account = (linkId, name) => ({ verified: true, linkId, name, level: 7 });
const connection = () => {
  const sent = [];
  return { sent, closed: false, send(message) { sent.push(message); }, last() { return sent.at(-1); } };
};

test('only authenticated members of a server-issued online match can persist a bounded result', () => {
  let clock = 1_000;
  const matchmaking = createMatchmaking({
    now: () => clock,
    readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }],
  });
  const first = connection(), second = connection();
  const alyx = account('123e4567-e89b-42d3-a456-426614174000', 'Alyx');
  const klaus = account('123e4567-e89b-42d3-a456-426614174001', 'Klaus');
  matchmaking.connect(first, { account: alyx });
  matchmaking.connect(second, { account: klaus });
  matchmaking.message(first, { type: 'search', playlist: { id: 'tdm' }, profile: { name: 'spoofed' } });
  matchmaking.message(second, { type: 'search', playlist: { id: 'tdm' }, profile: { name: 'spoofed' } });
  clock += 16_000;
  matchmaking.tick();
  const matchId = first.last().matchId;
  assert.match(matchId, /^[0-9a-f-]{36}$/i);
  assert.deepEqual(first.last().players.map(player => player.name).sort(), ['Alyx', 'Klaus'], 'Omerta identity cannot be replaced by a browser profile');

  clock += 12_000;
  const result = matchmaking.verifiedResult(alyx, matchId, {
    completed: true, outcome: 'victory', kills: 99_999, deaths: 4, assists: 8, headshots: 99_999, rounds: 100, score: 3_000,
  });
  assert.equal(result.link_id, alyx.linkId);
  assert.equal(result.duration_seconds, 12);
  assert.equal(result.kills, 44, 'kills are capped by server-known match duration');
  assert.equal(result.rounds, 0, 'a 12 second match cannot contain a 15 second round');
  assert.equal(result.xp, 96, '12 seconds allows 96 account XP');
  assert.equal(result.result, 'win');
  assert.equal(result.mode, 'tdm');

  assert.equal(matchmaking.verifiedResult(account('123e4567-e89b-42d3-a456-426614174099', 'Outsider'), matchId, { completed: true }), null);
  assert.equal(matchmaking.verifiedResult(alyx, '123e4567-e89b-42d3-a456-426614174099', { completed: true }), null);
  assert.equal(matchmaking.verifiedResult(alyx, matchId, { completed: true, assisted: true }), null);
});

test('combat training bot lobbies earn bounded account XP', () => {
  let clock = 1_000;
  const matchmaking = createMatchmaking({
    now: () => clock,
    readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }],
    testFill: () => true,
  });
  const player = connection();
  const alyx = account('123e4567-e89b-42d3-a456-426614174000', 'Alyx');
  matchmaking.connect(player, { local: true, account: alyx });
  matchmaking.message(player, { type: 'search', playlist: { id: 'tdm' }, profile: {} });
  clock += 7_000;
  matchmaking.tick();
  clock += 16_000;
  matchmaking.tick();
  const matchId = player.last().matchId;
  clock += 12_000;
  const result = matchmaking.verifiedResult(alyx, matchId, { completed: true, kills: 10, outcome: 'victory' });
  assert.equal(result.training, true);
  assert.equal(result.kills, 10);
  assert.equal(result.xp, 96, 'the duration cap is tighter than the 700 point formula');
  assert.equal(matchmaking.verifiedResult({ verified: false, linkId: alyx.linkId }, matchId, { completed: true, kills: 10 }), null);
});
