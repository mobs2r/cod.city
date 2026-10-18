import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMatchServers, resolveMatchServer } from '../runtime/match-servers.mjs';
import { createMatchTickets } from '../runtime/match-ticket.mjs';
import { execCvarLine } from '../web/game/client-cvars.mjs';
import { connectMatchServer, listMatchServers, setMatchDirectory } from '../web/game/server-directory.mjs';

const account = { verified: true, linkId: '123e4567-e89b-42d3-a456-426614174000', name: 'Alyx' };
const key = 'match-ticket-key-match-ticket';

test('match server names and hosts come from configuration', () => {
  const servers = parseMatchServers('alpha=https://alpha.cod.city, bravo.cod.city, charlie=https://charlie.cod.city:443/ignored');
  assert.deepEqual(servers.map(server => server.name), ['alpha', 'bravo', 'charlie']);
  assert.equal(resolveMatchServer(servers, 'https://bravo.cod.city').name, 'bravo');
  assert.equal(resolveMatchServer(servers, 'ALPHA').origin, 'https://alpha.cod.city');
  assert.equal(resolveMatchServer(servers, 'https://evil.example'), null);
  assert.throws(() => parseMatchServers('alpha=https://alpha.cod.city,alpha=https://other.example'), /Duplicate/);
  assert.throws(() => parseMatchServers('nope=https://user:pw@alpha.cod.city'), /origins/);
});

test('a match ticket is single-use and replaces the account’s previous ticket', () => {
  let clock = 1_700_000_000_000;
  const tickets = createMatchTickets({ key, now: () => clock });
  const first = tickets.issue(account, 'alpha');
  const second = tickets.issue(account, 'bravo');
  assert.equal(tickets.consume(first.ticket), null);
  const opened = tickets.consume(second.ticket);
  assert.equal(opened.server, 'bravo');
  assert.equal(opened.linkId, account.linkId);
  assert.equal(tickets.consume(second.ticket), null);
  clock += 61_000;
  const expired = tickets.issue(account, 'alpha');
  clock += 61_000;
  assert.equal(tickets.consume(expired.ticket), null);
});

test('a roster report is accepted only for link ids that spent a ticket for that match', () => {
  const started = 1_700_000_000_000;
  const tickets = createMatchTickets({ key, now: () => started });
  const issued = tickets.issue(account, 'alpha');
  assert.equal(tickets.claimRoster({ server: 'alpha', match_id: '123e4567-e89b-42d3-a456-426614174111', started_at: new Date(started).toISOString(), ended_at: new Date(started + 60_000).toISOString(), players: [{ link_id: account.linkId }] }), false);
  tickets.consume(issued.ticket);
  const report = { server: 'alpha', match_id: '123e4567-e89b-42d3-a456-426614174111', started_at: new Date(started).toISOString(), ended_at: new Date(started + 60_000).toISOString(), players: [{ link_id: account.linkId }] };
  assert.equal(tickets.claimRoster(report), true);
  assert.equal(tickets.claimRoster({ ...report, match_id: '123e4567-e89b-42d3-a456-426614174222' }), false);
  tickets.releaseRoster(report);
  const other = { ...report, match_id: '123e4567-e89b-42d3-a456-426614174222' };
  assert.equal(tickets.claimRoster(other), true);
  tickets.releaseRoster(other);
  assert.equal(tickets.claimRoster(report), true);
  tickets.commitRoster(report);
  assert.equal(tickets.claimRoster(other), false);
  assert.equal(tickets.claimRoster({ ...report, server: 'bravo' }), false);
  const wrongServer = tickets.issue(account, 'alpha');
  assert.equal(tickets.consume(wrongServer.ticket, 'bravo'), null);
  assert.equal(tickets.consume(wrongServer.ticket, 'alpha').server, 'alpha');
});

test('the console lists configured servers and connects by name or host', () => {
  const calls = [];
  setMatchDirectory(
    [{ name: 'delta', host: 'delta.cod.city', origin: 'https://delta.cod.city' }, { name: 'echo', host: 'echo.cod.city', origin: 'https://echo.cod.city' }],
    query => { calls.push(query); return { ok: true, text: `Connecting to ${query}.` }; },
  );
  const state = { fov: 65 };
  assert.match(execCvarLine(state, 'servers').lines.map(line => line.text).join('\n'), /delta\s+delta\.cod\.city/);
  assert.match(execCvarLine(state, 'connect echo.cod.city').lines[0].text, /Connecting to echo\.cod\.city/);
  assert.deepEqual(calls, ['echo.cod.city']);
  assert.equal(listMatchServers()[0].name, 'delta');
  setMatchDirectory([], () => ({ ok: false, text: 'none' }));
  assert.match(execCvarLine(state, 'connect nowhere').lines[0].text, /none/);
  assert.equal(connectMatchServer('delta').ok, false);
});
