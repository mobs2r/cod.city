import test from 'node:test';
import assert from 'node:assert/strict';
import { settleMatch, createMatchRecorder, matchXP } from '../web/game/match-results.mjs';
import { camoUnlocked, weaponRank } from '../web/game/progression.mjs';
import { enterLocalPrestige, normalizeProfile } from '../web/profile.mjs';
import { createProgressionTickets, durationBounds, issueProgressionTicket, verifiedTicketResult } from '../runtime/progression-ticket.mjs';
import { matchmakingOriginAllowed, privateServiceOrigin } from '../runtime/match-origin.mjs';

const id = 'match-' + 'a'.repeat(16);
const account = { verified: true, linkId: '123e4567-e89b-42d3-a456-426614174000', name: 'Alyx' };

test('match awards keep the previous combat total and add assists, objectives, and streaks', () => {
  const previous = matchXP({ id, mode: 'zombies', outcome: 'defeat', kills: 20, headshots: 5, deaths: 1, rounds: 2, reached: 3, seconds: 120, completed: true, partySize: 1 });
  assert.equal(previous.total, 550);
  const multiplayer = matchXP({ id, mode: 'multiplayer', outcome: 'victory', kills: 2, assists: 1, objectives: 1, killstreakXp: 100, headshots: 0, deaths: 1, rounds: 0, seconds: 60, completed: true });
  assert.equal(multiplayer.total, 2 * 50 + 50 + 150 + 100 + 200);
});

test('a completed match levels the weapon used and can unlock a calling card', () => {
  const recorder = createMatchRecorder({ mode: 'multiplayer', map: 'Nuketown', id });
  for (let i = 0; i < 200; i++) recorder.tick(0.1);
  recorder.kill({ weapon: 'mp5k_zm', hitLocation: 'head' });
  const first = settleMatch(normalizeProfile({ name: 'Alyx' }), recorder.finish({ outcome: 'victory' }));
  assert.equal(first.profile.career.weapons.mp5k_zm.xp, 100);
  assert.equal(weaponRank(first.profile.career.weapons.mp5k_zm.xp).level, 2);
  assert.equal(camoUnlocked(first.profile, 'mp5k_zm', 'solid_camo_woodland'), false);
  assert.equal(first.profile.career.unlocks.cards.includes('card-rookie'), true);
  assert.ok(first.receipt.unlocks.includes('Rookie Card unlocked'));
  const again = settleMatch(first.profile, recorder.finish());
  assert.equal(again.profile.career.weapons.mp5k_zm.xp, 100);
  assert.equal(again.receipt.duplicate, true);
});

test('local prestige resets rank and keeps weapon progress', () => {
  const leveled = normalizeProfile({ xp: 500 * 54 * 54, career: { weapons: { mp5k_zm: { xp: 4000, kills: 40 } } } });
  const next = enterLocalPrestige(leveled);
  assert.equal(next.prestige, 1);
  assert.equal(next.xp, 0);
  assert.equal(next.career.weapons.mp5k_zm.xp, 4000);
  assert.equal(camoUnlocked(next, 'mp5k_zm', 'camo_gold'), true);
});

test('a signed combat-training ticket bounds the score the browser reports', () => {
  const key = 'test-secret-test-secret-test';
  let clock = 1_700_000_000_000;
  const issued = issueProgressionTicket(account, { mode: 'multiplayer', map: 'Nuketown' }, { apiKey: key, now: () => clock });
  assert.equal(verifiedTicketResult(account, issued.matchId, issued.token, { completed: true, kills: 3 }, { apiKey: key, now: () => clock + 5_000 }), null);
  const match = verifiedTicketResult(account, issued.matchId, issued.token, { completed: true, kills: 99_999, rounds: 40, outcome: 'victory', weaponKills: { mp5k_zm: 9, '../nope': 4 } }, { apiKey: key, now: () => clock + 20_000 });
  assert.equal(match.training, true);
  assert.equal(match.mode, 'multiplayer');
  assert.equal(match.kills, 60);
  assert.equal(match.rounds, durationBounds(20).rounds);
  assert.equal(match.xp, durationBounds(20).xp);
  assert.deepEqual(match.weapon_kills, { mp5k_zm: 9 });
  assert.equal(verifiedTicketResult(account, issued.matchId, issued.token + 'x', { completed: true, kills: 1 }, { apiKey: key, now: () => clock + 20_000 }), null);
});

test('one account keeps a single open progression ticket', () => {
  const key = 'test-secret-test-secret-test';
  let clock = 1_700_000_000_000;
  const tickets = createProgressionTickets({ apiKey: key, now: () => clock });
  const other = { verified: true, linkId: '123e4567-e89b-42d3-a456-426614174099', name: 'Klaus' };
  const first = tickets.issue(account, { mode: 'zombies', map: 'Kino' });
  const second = tickets.issue(account, { mode: 'zombies', map: 'Kino' });
  clock += 20_000;
  assert.equal(tickets.consume(account, first.matchId, first.token, { completed: true, kills: 1 }), null);
  const match = tickets.consume(account, second.matchId, second.token, { completed: true, rounds: 9 });
  assert.equal(match.rounds, 1);
  assert.equal(tickets.consume(account, second.matchId, second.token, { completed: true, rounds: 9 }), null);
  assert.ok(tickets.issue(other, { mode: 'zombies', map: 'Kino' }));
});

test('the match service can accept the site origin or the web proxy key', () => {
  const railway = { hostHeader: 'cod-city-match.example.railway.app', origin: 'https://www.cod.city', bindHost: '0.0.0.0', matchService: true, publicHosts: ['cod-city-match.example.railway.app'] };
  assert.equal(matchmakingOriginAllowed(railway).ok, false);
  assert.equal(matchmakingOriginAllowed({ ...railway, matchOrigins: ['https://www.cod.city', 'https://cod.city'] }).ok, true);
  assert.equal(matchmakingOriginAllowed({ ...railway, matchService: false, proxyKey: 'same-secret', apiSecret: 'same-secret' }).ok, true);
  assert.equal(matchmakingOriginAllowed({ hostHeader: '127.0.0.1:4173', origin: 'http://evil.example', bindHost: '127.0.0.1', publicHosts: [] }).ok, false);
  assert.equal(privateServiceOrigin('http://cod-city-match.railway.internal:8080', 'CODCITY_MATCH_INTERNAL_URL'), 'http://cod-city-match.railway.internal:8080');
  assert.throws(() => privateServiceOrigin('http://cod-city-match.example.railway.app', 'CODCITY_MATCH_INTERNAL_URL'));
});
