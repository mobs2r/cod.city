import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { parseMatchServers, resolveMatchServer } from '../runtime/match-servers.mjs';
import { createMatchTickets, verifyWorkerBody } from '../runtime/match-ticket.mjs';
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

test('worker reports are signed with the match ticket key', () => {
  const body = JSON.stringify({ server: 'alpha', players_online: 3 });
  const signature = createHmac('sha256', key).update(body).digest('base64url');
  assert.equal(verifyWorkerBody(key, body, signature), true);
  assert.equal(verifyWorkerBody(key, body + ' ', signature), false);
  assert.equal(verifyWorkerBody('other-match-ticket-key-value', body, signature), false);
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
