import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMatchmaking } from '../runtime/matchmaking.mjs';
import { createMatchAdmin, installMatchAdmin, installMatchCommand, matchAdmin, matchCommand } from '../runtime/match-admin.mjs';
import { createAccessRole, parseAdminAccountIds, roleAllowsAdmin } from '../runtime/access-role.mjs';
import { createOmertaIntegration } from '../runtime/omerta-integration.mjs';
import { execCvarLine } from '../web/game/client-cvars.mjs';
import { requestMatchAdmin, setMatchAdmin } from '../web/game/match-admin-client.mjs';
import { loadConfig, publicConfig } from '../runtime/config.mjs';

const OWNER = '76561199041513241';
const alyx = { verified: true, linkId: '123e4567-e89b-42d3-a456-426614174000', name: 'Alyx' };
const klaus = { verified: true, linkId: '123e4567-e89b-42d3-a456-426614174001', name: 'Klaus' };
const connection = () => {
  const sent = [];
  return { sent, closed: false, send(message) { sent.push(message); }, close() { this.closed = true; } };
};

test('a client frame cannot kick, and a ban blocks the account until it expires', () => {
  let clock = 1_000;
  const matchmaking = createMatchmaking({ now: () => clock, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }] });
  const first = connection(), second = connection();
  matchmaking.connect(first, { account: alyx });
  matchmaking.connect(second, { account: klaus });
  matchmaking.message(first, { type: 'kick', target: 'Klaus' });
  matchmaking.message(first, { type: 'admin', action: 'ban', target: klaus.linkId });
  assert.equal(matchmaking.stats.clients, 2);
  const kicked = matchmaking.commands.apply({ action: 'kick', target: 'Klaus' });
  assert.equal(kicked.ok, true);
  assert.equal(matchmaking.stats.clients, 1);
  assert.equal(matchmaking.commands.apply({ action: 'kick', target: 'missing' }).ok, false);
  const again = connection();
  matchmaking.connect(again, { account: klaus });
  assert.equal(matchmaking.stats.clients, 2, 'kick does not ban');
  const banned = matchmaking.commands.apply({ action: 'ban', target: klaus.linkId });
  assert.equal(banned.persisted, false);
  assert.equal(banned.ttlMs, 15 * 60 * 1000);
  assert.equal(matchmaking.stats.clients, 1);
  const blocked = connection();
  assert.equal(matchmaking.connect(blocked, { account: klaus }), null);
  assert.equal(blocked.closed, true);
  clock += 15 * 60 * 1000;
  const returns = connection();
  assert.ok(matchmaking.connect(returns, { account: klaus }));
  assert.equal(returns.closed, false);
});

test('end and announce apply only through the server command path', () => {
  let clock = 1_000;
  const matchmaking = createMatchmaking({ now: () => clock, readyMaps: () => [{ id: 'mp_nuked', name: 'Nuketown' }] });
  const first = connection(), second = connection();
  matchmaking.connect(first, { account: alyx });
  matchmaking.connect(second, { account: klaus });
  assert.match(matchmaking.commands.apply({ action: 'end', actor: { linkId: alyx.linkId } }).error, /Join a match/);
  matchmaking.message(first, { type: 'search', playlist: { id: 'tdm' } });
  matchmaking.message(second, { type: 'search', playlist: { id: 'tdm' } });
  clock += 16_000;
  matchmaking.tick();
  assert.equal(matchmaking.commands.apply({ action: 'announce', text: '  hello\nserver  ' }).text, 'helloserver');
  assert.equal(second.sent.at(-1).type, 'announce');
  const ended = matchmaking.commands.apply({ action: 'end', actor: { linkId: alyx.linkId } });
  assert.equal(ended.ok, true);
  assert.equal(matchmaking.stats.clients, 0);
});

test('a replacement module owns the admin hook and a denied role does not apply', async () => {
  const previousAdmin = matchAdmin();
  const previousCommand = matchCommand();
  let applied = 0;
  installMatchAdmin(createMatchAdmin({
    authorize: async () => ({ allowed: false }),
    apply: async () => { applied += 1; return { ok: true }; },
  }));
  const refused = await matchAdmin().handle(alyx, { action: 'kick', target: 'Klaus' });
  assert.equal(refused.status, 403);
  assert.equal(applied, 0);
  installMatchAdmin(createMatchAdmin({
    authorize: async () => ({ allowed: true }),
    apply: async command => ({ ok: true, action: command.action, text: command.text, linkId: klaus.linkId, persisted: false }),
    paceMs: 0,
  }));
  const announced = await matchAdmin().handle(alyx, { action: 'announce', text: 'hello' });
  assert.equal(announced.status, 200);
  assert.equal(announced.body.text, 'hello');
  assert.equal(announced.body.linkId, undefined);
  const banned = await matchAdmin().handle(alyx, { action: 'ban', target: 'Klaus' });
  assert.equal(banned.body.persisted, false);
  assert.equal(banned.body.linkId, undefined);
  assert.equal((await matchAdmin().handle(alyx, { action: 'say', text: 'hello' })).status, 400);
  installMatchCommand(() => ({ ok: true, action: 'players' }));
  assert.equal(matchCommand()().action, 'players');
  installMatchAdmin(previousAdmin);
  installMatchCommand(previousCommand);
});

test('the role check stays on the Omerta adapter', async () => {
  const calls = [];
  const api = createOmertaIntegration({
    origin: 'https://omerta.example',
    apiKey: 'x'.repeat(32),
    adminAccountIds: [OWNER],
    fetchImpl: async url => {
      calls.push(String(url));
      if (String(url).includes('/eligibility/')) return { ok: true, status: 200, json: async () => ({ linked: true, banned: false, account_id: OWNER }) };
      return { ok: false, status: 404, json: async () => ({ error: 'missing' }) };
    },
  });
  const decision = await api.adminRole(alyx);
  assert.equal(decision.allowed, true);
  assert.equal(decision.source, 'fallback');
  assert.equal(calls.length, 2);
  assert.match(calls[0], /eligibility/);
  assert.match(calls[1], /\/api\/integrations\/codcity\/access-role\//);
  assert.doesNotMatch(calls.join('\n'), /\/api\/private\//);
  assert.equal(api.accessRole, undefined);
  const cold = createOmertaIntegration({ adminAccountIds: [OWNER] });
  assert.deepEqual(await cold.adminRole(alyx), { allowed: false, role: null, source: 'unavailable' });
});

test('Omerta role answers are cached and a missing endpoint uses the fallback list', async () => {
  assert.deepEqual(parseAdminAccountIds(''), []);
  assert.deepEqual(parseAdminAccountIds(OWNER), [OWNER]);
  assert.throws(() => parseAdminAccountIds('not-a-steam-id'), /steamid64/);
  assert.equal(roleAllowsAdmin({ role: 'owner' }).allowed, false);
  assert.equal(roleAllowsAdmin({ allowed: false, role: 'admin' }).allowed, false);
  assert.equal(roleAllowsAdmin({ allowed: true, role: 'staff' }).allowed, false);
  assert.equal(roleAllowsAdmin({ allowed: true, role: 'moderator' }).allowed, false);
  assert.equal(roleAllowsAdmin({ allowed: true }).allowed, false);
  assert.equal(roleAllowsAdmin({ allowed: true, role: undefined }).allowed, false);
  assert.equal(roleAllowsAdmin({ allowed: false, role: 'player' }).allowed, false);
  const admin = roleAllowsAdmin({ allowed: true, role: 'admin' });
  const owner = roleAllowsAdmin({ allowed: true, role: 'owner' });
  assert.equal(admin.allowed, true);
  assert.equal(admin.rank, 'admin');
  assert.equal(owner.rank, 'owner');
  assert.equal(owner.immunity > admin.immunity, true);
  let clock = 1_000;
  let calls = 0;
  const roles = createAccessRole({
    now: () => clock,
    ttl: 120_000,
    fallbackIds: [OWNER],
    lookup: async () => { calls += 1; if (calls === 1) return { allowed: true, role: 'owner' }; throw Object.assign(new Error('missing'), { statusCode: 404 }); },
  });
  assert.equal((await roles.decide(OWNER)).source, 'omerta');
  assert.equal((await roles.decide(OWNER)).rank, 'owner');
  assert.equal(calls, 1);
  clock += 60_000;
  assert.equal((await roles.decide(OWNER)).source, 'fallback');
  assert.equal((await roles.decide(OWNER)).rank, 'admin');
  assert.equal(calls, 2);
  let denials = 0;
  const denied = createAccessRole({ lookup: async () => { denials += 1; return { allowed: false, role: 'admin' }; }, fallbackIds: [OWNER] });
  assert.equal((await denied.decide(OWNER)).allowed, false);
  assert.equal((await denied.decide(OWNER)).source, 'omerta');
  assert.equal(denials, 2);
  let staffCalls = 0;
  const staff = createAccessRole({ lookup: async () => { staffCalls += 1; return { allowed: true, role: 'staff' }; } });
  assert.equal((await staff.decide(OWNER)).allowed, false);
  assert.equal((await staff.decide(OWNER)).allowed, false);
  assert.equal(staffCalls, 2);
  const otherError = createAccessRole({ lookup: async () => { throw new Error('404'); }, fallbackIds: [OWNER] });
  assert.equal((await otherError.decide(OWNER)).source, 'error');
  assert.equal((await otherError.decide(OWNER)).allowed, false);
  const forbidden = createAccessRole({ lookup: async () => { throw Object.assign(new Error('no'), { statusCode: 403 }); }, fallbackIds: [OWNER] });
  assert.equal((await forbidden.decide(OWNER)).source, 'error');
  assert.equal((await forbidden.decide(OWNER)).allowed, false);
  const fallback = createAccessRole({ lookup: async () => { throw Object.assign(new Error('missing'), { statusCode: 404 }); }, fallbackIds: [OWNER] });
  assert.deepEqual(await fallback.decide(OWNER), { allowed: true, role: 'admin', rank: 'admin', immunity: 80, source: 'fallback' });
  assert.equal((await fallback.decide('76561198000000000')).allowed, false);
  const unset = createAccessRole({ lookup: async () => { throw Object.assign(new Error('missing'), { statusCode: 404 }); } });
  assert.equal((await unset.decide(OWNER)).allowed, true);
  assert.equal((await unset.decide(OWNER)).source, 'fallback');
  assert.equal((await unset.decide('76561198000000000')).allowed, false);
});

test('the admin id list never reaches the browser config', () => {
  const shown = publicConfig(loadConfig({ CODCITY_ADMIN_ACCOUNT_IDS: OWNER }));
  assert.doesNotMatch(JSON.stringify(shown), /7656119/);
  assert.equal(loadConfig({ CODCITY_ADMIN_ACCOUNT_IDS: `${OWNER}, ${OWNER}` }).adminAccountIds.length, 1);
});

test('console admin commands ask the server instead of acting locally', () => {
  const calls = [];
  setMatchAdmin((action, arg) => { calls.push([action, arg]); return { text: 'Asking the server.' }; });
  assert.match(execCvarLine({}, 'kick').lines[0].text, /kick <name/);
  assert.equal(execCvarLine({}, 'ban Klaus').lines[0].text, 'Asking the server.');
  assert.deepEqual(calls, [['ban', 'Klaus']]);
  assert.equal(requestMatchAdmin('announce', 'hello').text, 'Asking the server.');
  assert.match(execCvarLine({}, 'announce').lines[0].text, /announce <text>/);
  setMatchAdmin(() => ({ text: 'Admin commands are unavailable until the menu loads.' }));
});

test('the progression seed leaves out the six pills Omerta removed', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261018044000_codcity_match_progression.sql', import.meta.url), 'utf8');
  for (const id of ['mint-condition', 'quick-fix', 'overtime', 'pocket-reserve', 'board-certified', 'second-wind']) {
    assert.doesNotMatch(sql, new RegExp(`\\('${id}'\\)`));
  }
  assert.match(sql, /psql -1 -v ON_ERROR_STOP=1 -f/);
  assert.match(sql, /conrelid = 'public\.codcity_weapon_progress'::regclass/);
  assert.match(sql, /drop constraint if exists codcity_pill_offers_pill_id_check/);
  assert.doesNotMatch(sql, /pg_get_constraintdef\(con\.oid\) ilike '%pill_id%'/);
});
