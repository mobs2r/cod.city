import test from 'node:test';
import assert from 'node:assert/strict';
import { settleMatch, createMatchRecorder, matchXP } from '../web/game/match-results.mjs';
import { camoUnlocked, weaponRank } from '../web/game/progression.mjs';
import { enterLocalPrestige, normalizeProfile } from '../web/profile.mjs';
import { awardFromServerSim, createProgressionTickets, issueProgressionTicket, verifiedTicketResult } from '../runtime/progression-ticket.mjs';
import { matchReportFromDedicatedResult } from '../runtime/dedicated/account-award.mjs';
import { createWorkerAuth, signWorkerRequest } from '../runtime/match-ticket.mjs';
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

test('combat training tickets do not award account XP', () => {
  const key = 'test-secret-test-secret-test';
  assert.equal(issueProgressionTicket(account, { mode: 'multiplayer', map: 'Nuketown' }, { apiKey: key }), null);
  assert.equal(issueProgressionTicket(account, { mode: 'zombies', map: 'Kino' }, { apiKey: key }), null);
  assert.equal(verifiedTicketResult(account, '123e4567-e89b-42d3-a456-426614174099', 'token', { completed: true, kills: 99_999, rounds: 40 }), null);
  const tickets = createProgressionTickets({ apiKey: key });
  assert.equal(tickets.issue(account, { mode: 'zombies', map: 'Kino' }), null);
  assert.equal(tickets.consume(account, '123e4567-e89b-42d3-a456-426614174099', 'token', { completed: true, kills: 9 }), null);
});

test('a server simulation awards only counters it measured', () => {
  const matchId = '123e4567-e89b-42d3-a456-426614174111';
  const sim = awardFromServerSim(account, {
    authoritative: true, matchId, mode: 'tdm', map: 'Nuketown', durationSeconds: 60, outcome: 'victory',
    stats: { kills: 2, deaths: 1 },
  }, () => 1_700_000_000_000);
  assert.equal(sim.kills, 2);
  assert.equal(sim.objectives, 0);
  assert.equal(sim.rounds, 0);
  assert.equal(sim.assists, 0);
  assert.equal(sim.killstreak_xp, 0);
  assert.deepEqual(sim.weapon_kills, {});
  assert.equal(sim.xp, 2 * 50 + 200);
  assert.equal(sim.training, false);
  assert.equal(awardFromServerSim(account, { authoritative: true, training: true, matchId, mode: 'tdm', durationSeconds: 60, stats: { kills: 10 } }), null);
  assert.equal(awardFromServerSim(account, { matchId, mode: 'tdm', durationSeconds: 60, stats: { kills: 10 } }), null);
  const player = { id: 'p1', accountId: account.linkId, name: 'Alyx', team: 0, kills: 4, deaths: 1, headshots: 2 };
  assert.equal(matchReportFromDedicatedResult({ authority: 'dedicated', eligible: false, mode: 'tdm', matchId, durationSeconds: 30, players: [player] }, { server: 'alpha' }), null);
  const zombies = matchReportFromDedicatedResult({
    authority: 'dedicated', eligible: true, mode: 'zombies', matchId, mapId: 'zombie_theater',
    startedAt: 1_700_000_000_000, durationSeconds: 30, completedRounds: 2, winner: null, players: [player],
  }, { server: 'alpha' });
  assert.equal(zombies.players[0].kills, 4);
  assert.equal(zombies.completed_rounds, 2);
  assert.equal(zombies.players[0].objectives, undefined);
  assert.equal(zombies.players[0].assists, undefined);
  assert.equal(Object.hasOwn(zombies, 'xp'), false);
  assert.equal(zombies.training, false);
  assert.equal(zombies.bot_fill, false);
  assert.equal(zombies.players[0].result, 'completed');
  const coop = matchReportFromDedicatedResult({
    authority: 'dedicated', eligible: true, mode: 'coop', matchId, mapId: 'mp_nuked',
    startedAt: 1_700_000_000_000, durationSeconds: 30, winner: 0, players: [player],
  }, { server: 'alpha' });
  assert.equal(coop.players[0].result, 'completed');
  const other = { id: 'p2', accountId: '123e4567-e89b-42d3-a456-426614174001', name: 'Klaus', team: null, kills: 1, deaths: 2, headshots: 0 };
  const quiet = matchReportFromDedicatedResult({
    authority: 'dedicated', eligible: true, mode: 'ffa', matchId, mapId: 'mp_nuked',
    startedAt: 1_700_000_000_000, durationSeconds: 30, winner: null, players: [player, other],
  }, { server: 'alpha' });
  assert.equal(quiet.winner, null);
  assert.equal(quiet.players.every(row => row.result === 'completed'), true);
  const ffa = matchReportFromDedicatedResult({
    authority: 'dedicated', eligible: true, mode: 'ffa', matchId, mapId: 'mp_nuked',
    startedAt: 1_700_000_000_000, durationSeconds: 30, winner: 'p1', players: [player, other],
  }, { server: 'alpha' });
  assert.equal(ffa.winner, account.linkId);
  assert.notEqual(ffa.winner, 'p1');
  assert.equal(ffa.players[0].result, 'win');
  assert.equal(ffa.players[1].result, 'loss');
  assert.equal(matchReportFromDedicatedResult({
    authority: 'dedicated', eligible: true, mode: 'tdm', matchId, mapId: 'mp_nuked',
    startedAt: 1_700_000_000_000, durationSeconds: 30, winner: 0,
    players: new Array(11).fill(null).map((_, index) => ({ ...player, id: `p${index}`, accountId: `123e4567-e89b-42d3-a456-4266141740${String(index).padStart(2, '0')}`.slice(0, 36) })),
  }, { server: 'alpha' }), null);
});

test('worker signatures bind method, path, time, nonce, and server and do not replay', () => {
  let now = 1_700_000_000_000;
  const key = 'proxy-secret-proxy-secret-proxy';
  const auth = createWorkerAuth({ keyFor: server => server === 'alpha' ? key : null, now: () => now });
  const body = Buffer.from(JSON.stringify({ server: 'alpha', players_online: 1 }));
  const signed = signWorkerRequest(key, { method: 'POST', path: '/api/internal/presence', server: 'alpha', body, now });
  assert.equal(auth.verify(signed.headers, signed.body, { method: 'POST', path: '/api/internal/presence' }), true);
  assert.equal(auth.verify(signed.headers, signed.body, { method: 'POST', path: '/api/internal/presence' }), false);
  assert.equal(auth.verify(signed.headers, signed.body, { method: 'POST', path: '/api/internal/admin' }), false);
  now += 61_000;
  const later = signWorkerRequest(key, { method: 'POST', path: '/api/internal/presence', server: 'alpha', body, now });
  assert.equal(auth.verify(later.headers, later.body, { method: 'POST', path: '/api/internal/presence' }), true);
  const stale = signWorkerRequest(key, { method: 'POST', path: '/api/internal/presence', server: 'alpha', body, now: now - 61_000 });
  assert.equal(auth.verify(stale.headers, stale.body, { method: 'POST', path: '/api/internal/presence' }), false);
  const other = signWorkerRequest(key, { method: 'POST', path: '/api/internal/presence', server: 'bravo', body: Buffer.from(JSON.stringify({ server: 'bravo' })), now });
  assert.equal(auth.verify(other.headers, other.body, { method: 'POST', path: '/api/internal/presence' }), false);
});

test('the match service can accept the site origin or the web proxy key', () => {
  const railway = { hostHeader: 'cod-city-match.example.railway.app', origin: 'https://www.cod.city', bindHost: '0.0.0.0', matchService: true, publicHosts: ['cod-city-match.example.railway.app'] };
  assert.equal(matchmakingOriginAllowed(railway).ok, false);
  assert.equal(matchmakingOriginAllowed({ ...railway, matchOrigins: ['https://www.cod.city', 'https://cod.city'] }).ok, true);
  assert.equal(matchmakingOriginAllowed({ ...railway, matchService: false, proxyKey: 'proxy-secret', proxyBearer: 'proxy-secret' }).ok, true);
  assert.equal(matchmakingOriginAllowed({ ...railway, matchService: false, proxyKey: 'ticket-secret', proxyBearer: 'proxy-secret' }).ok, false);
  assert.equal(matchmakingOriginAllowed({ ...railway, matchService: false, proxyKey: 'server-secret', serverKey: 'server-secret', proxyBearer: 'shared-secret' }).ok, true);
  assert.equal(matchmakingOriginAllowed({ ...railway, matchService: false, proxyKey: 'shared-secret', serverKey: 'server-secret', proxyBearer: 'shared-secret' }).ok, false);
  assert.equal(matchmakingOriginAllowed({ hostHeader: '127.0.0.1:4173', origin: 'http://evil.example', bindHost: '127.0.0.1', publicHosts: [] }).ok, false);
  assert.equal(privateServiceOrigin('http://cod-city-match.railway.internal:8080', 'CODCITY_MATCH_INTERNAL_URL'), 'http://cod-city-match.railway.internal:8080');
  assert.throws(() => privateServiceOrigin('http://cod-city-match.example.railway.app', 'CODCITY_MATCH_INTERNAL_URL'));
});
