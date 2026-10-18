import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccess, matchTargetAllowed } from '../runtime/admin/access.mjs';
import { createBanList } from '../runtime/admin/bans.mjs';
import { createCommands, parseDuration } from '../runtime/admin/commands.mjs';
import { createLivePlayers } from '../runtime/admin/live.mjs';
import { createRoleLookup } from '../runtime/admin/roles.mjs';
import { createAdminSuite } from '../runtime/admin/index.mjs';
import { openAdminStore } from '../runtime/admin/store.mjs';
import { createOmertaIntegration } from '../runtime/omerta-integration.mjs';
import { createMatchmaking } from '../runtime/matchmaking.mjs';
import { createMatchAdmin, matchAdminRouteResult, runMatchAdminAction, clientAddress } from '../runtime/match-admin.mjs';
import { createServerBans } from '../runtime/match-ticket.mjs';
import { REQUIRED_DISCS } from '../web/public-channels.mjs';

const quiet = { warn() {}, info() {}, error() {}, log() {} };
const OWNER_LINK = '11111111-1111-4111-8111-111111111111';
const ADMIN_LINK = '22222222-2222-4222-8222-222222222222';
const PLAYER_LINK = '33333333-3333-4333-8333-333333333333';
const PASTPORT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER_STEAM = '76561198000000002';
const ADMIN_STEAM = '76561198000000000';
const PLAYER_STEAM = '76561198000000009';
const steamOf = { [OWNER_LINK]: OWNER_STEAM, [ADMIN_LINK]: ADMIN_STEAM, [PLAYER_LINK]: PLAYER_STEAM };
const roleOf = { [OWNER_LINK]: 'owner', [ADMIN_LINK]: 'admin' };

function memStore(members = []) {
  const bans = [];
  return {
    kind: 'memory',
    bans: async () => bans.filter(row => !row.lifted_at),
    allBans: async () => bans,
    addBan: async row => { bans.push(row); },
    addAudit: async () => {},
    membersFor: async ({ accountId, steamId }) => members.filter(row => (accountId && row.account_id === accountId) || (steamId && row.steamid64 === steamId)),
    configRows: async () => [],
    setConfig: async () => {},
    _bans: bans,
  };
}

function omertaFake({ roleFail = () => false, banned = new Set() } = {}) {
  return {
    async accessRole(link) {
      if (roleFail(link)) throw Object.assign(Error('timeout'), { statusCode: 504 });
      return roleOf[link] ? { allowed: true, role: roleOf[link] } : { allowed: false, role: null };
    },
    async eligibility({ linkId }) {
      return { linked: true, banned: banned.has(linkId), steamId: steamOf[linkId] || '' };
    },
    async reportBan() { return { ok: true }; },
  };
}

function stack({ mode = 'illicit', members = [], omerta = omertaFake(), rootIds = new Set(), adminIds = new Set(), resolveAccount } = {}) {
  const store = memStore(members);
  const roles = createRoleLookup({ omerta, serverName: 'match', log: quiet });
  const access = createAccess({ store, roles, age: { check: async () => ({ ok: true, enforced: false }) }, rootIds, adminIds, serverName: 'match', mode });
  const bans = createBanList({ store, omerta, serverName: 'match', mode, gates: false, log: quiet });
  const live = createLivePlayers({ serverName: 'match' });
  const commands = createCommands({
    access, bans, live, store, roles, serverName: 'match', mode, resolveAccount, audit: async () => {}, getMatchAdmin: () => null,
  });
  return { store, access, bans, live, commands, roles };
}

const conn = () => ({ sent: [], send(message) { this.sent.push(message); }, close() {} });

test('a carried owner role still refuses when the second lookup would fail', async () => {
  let calls = 0;
  const omerta = omertaFake({ roleFail: link => link === OWNER_LINK && ++calls === 2 });
  const rig = stack({ omerta });
  const actor = await rig.access.describe({ accountId: ADMIN_LINK, name: 'admin', verified: true });
  rig.live.attach(conn(), { name: 'harbor', accountId: OWNER_LINK, steamId: OWNER_STEAM, platformVerified: true });
  const result = await rig.commands.execute(actor, { line: 'ban harbor 1h cheating' });
  assert.equal(result.ok, false);
  assert.match(result.text, /owner/);
  assert.equal(rig.store._bans.length, 0);
});

test('Illicit mode ignores local admin rows and a banned Omerta admin', async () => {
  const local = stack({ members: [{ account_id: PLAYER_LINK, steamid64: null, group_id: 'admin', rank: 'admin', flags: '*', immunity: 80, server_scope: '*' }] });
  const described = await local.access.describe({ accountId: PLAYER_LINK, name: 'p', verified: true });
  assert.equal(described.rank, 'player');
  const banned = stack({ omerta: omertaFake({ banned: new Set([ADMIN_LINK]) }) });
  const admin = await banned.access.describe({ accountId: ADMIN_LINK, name: 'admin', verified: true });
  assert.notEqual(admin.rank, 'admin');
  assert.notEqual(admin.rank, 'owner');
});

test('banid by SteamID without a link id is unchecked and a PastPort uuid is not the role target', async () => {
  const seen = [];
  const omerta = {
    async accessRole(link) {
      seen.push(link);
      if (link === ADMIN_LINK) return { allowed: true, role: 'owner' };
      return { allowed: false, role: null };
    },
    async eligibility() { return { linked: true, banned: false, steamId: OWNER_STEAM }; },
  };
  const rig = stack({
    omerta,
    resolveAccount: async () => ({ accountId: OWNER_STEAM, steamId: OWNER_STEAM, platformVerified: true, illicitId: PASTPORT }),
  });
  const actor = await rig.access.describe({ accountId: ADMIN_LINK, name: 'admin', verified: true });
  const result = await rig.commands.execute(actor, { line: `banid ${OWNER_STEAM} perm cheating` });
  assert.equal(result.ok, false);
  assert.match(result.text, /could not be checked/);
  assert.equal(seen.includes(PASTPORT), false);
  assert.equal(seen.includes(OWNER_STEAM), false);
  assert.equal(rig.store._bans.length, 0);
});

test('match admin refuses a kick or ban of the owner and a failed target lookup', async () => {
  const OWNER = OWNER_LINK;
  const ADMIN = ADMIN_LINK;
  let down = false;
  const lookup = createRoleLookup({
    omerta: {
      accessRole: async id => {
        if (down) throw Error('down');
        if (id === OWNER) return { allowed: true, role: 'owner' };
        if (id === ADMIN) return { allowed: true, role: 'admin' };
        return { allowed: false, role: null };
      },
    },
    log: quiet,
  });
  const matchmaking = createMatchmaking({
    targetRank: async ({ linkId, actor }) => matchTargetAllowed(actor?.role, await lookup.inspect(linkId)),
  });
  const owner = { closed: false, sent: [], send() {}, close(code) { this.closed = code || true; } };
  matchmaking.connect(owner, { account: { verified: true, linkId: OWNER, name: 'harbor' } });
  const banned = await matchmaking.commands.apply({ action: 'ban', target: 'harbor', actor: { linkId: ADMIN, role: 'admin' } });
  assert.equal(banned.ok, false);
  assert.match(banned.error, /owner/);
  assert.equal(owner.closed, false);
  assert.equal(matchmaking.banned(OWNER), false);
  down = true;
  const guest = { closed: false, sent: [], send() {}, close() {} };
  matchmaking.connect(guest, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
  const kicked = await matchmaking.commands.apply({ action: 'kick', target: 'guest', actor: { linkId: ADMIN, role: 'admin' } });
  assert.equal(kicked.ok, false);
  assert.match(kicked.error, /could not be checked/);
  assert.equal(guest.closed, false);
});

test('ban durations stop at 365 days and reportBan sends revision 2', async () => {
  assert.equal(parseDuration('366d', 0), undefined);
  assert.equal(parseDuration('365d', 0), new Date(365 * 24 * 3600 * 1000).toISOString());
  const posts = [];
  const api = createOmertaIntegration({
    origin: 'https://omerta.example',
    apiKey: 'k'.repeat(32),
    fetchImpl: async (url, init) => {
      posts.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });
  await api.reportBan({ linkId: PLAYER_LINK, server: 'match', actor: ADMIN_LINK, scope: 'all', reasonId: 'cheating', reason: 'x'.repeat(300), durationSeconds: null });
  await api.reportBan({ linkId: PLAYER_LINK, server: 'match', actor: ADMIN_STEAM, scope: 'global', reasonId: 'nope', reason: 'r', durationSeconds: 60 });
  const body = posts[0].body;
  const other = posts[1].body;
  assert.equal(Object.keys(body).sort().join(','), 'actor_link_id,duration_seconds,event_id,reason,reason_id,scope,server,target_link_id');
  assert.equal(body.scope, 'all');
  assert.equal(body.duration_seconds, null);
  assert.equal(body.reason.length <= 160, true);
  assert.equal(other.actor_link_id, null);
  assert.equal(other.scope, 'server');
  assert.equal(other.reason_id, 'other');
});

test('a missing age route does not turn the ban gate off', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'codcity-review-'));
  const suite = await createAdminSuite({
    config: { mode: 'illicit', hosted: true, illicitApiUrl: 'https://omerta.example', codcityApiSecret: 'k'.repeat(32), publicOrigin: '' },
    rootDir,
    env: { CODCITY_OMERTA_GATES: '1', CODCITY_SERVER_NAME: 'match', CODCITY_AGE_CHECK: 'auto' },
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({ error: 'route_missing' }) }),
    omerta: {
      async eligibility() { return { linked: true, banned: true, steamId: PLAYER_STEAM }; },
      async accessRole() { throw Object.assign(Error('missing'), { statusCode: 404 }); },
      async illicitId() { return { illicitId: null, unavailable: true }; },
    },
    log: quiet,
  });
  try {
    const joined = await suite.beforeJoin({ verified: true, linkId: PLAYER_LINK, name: 'p' });
    assert.equal(joined.ok, false);
    assert.equal(joined.body.reason, 'banned');
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('an illicit id equal to the link id, or 401, 404, or 503, stays unavailable', async () => {
  const answers = new Map([
    [PLAYER_LINK, { status: 200, body: { illicit_id: PLAYER_LINK } }],
    [ADMIN_LINK, { status: 401, body: { error: 'unauthorized' } }],
    [OWNER_LINK, { status: 404, body: { error: 'missing' } }],
    [PASTPORT, { status: 503, body: null }],
  ]);
  const api = createOmertaIntegration({
    origin: 'https://omerta.example',
    apiKey: 'k'.repeat(32),
    fetchImpl: async url => {
      const id = String(url).split('/').pop();
      const answer = answers.get(id);
      return { ok: answer.status === 200, status: answer.status, json: async () => answer.body };
    },
  });
  assert.deepEqual(await api.illicitId(PLAYER_LINK), { illicitId: null, unavailable: true });
  assert.deepEqual(await api.illicitId(ADMIN_LINK), { illicitId: null, unavailable: true });
  assert.deepEqual(await api.illicitId(OWNER_LINK), { illicitId: null, unavailable: true });
  assert.deepEqual(await api.illicitId(PASTPORT), { illicitId: null, unavailable: true });
  const core = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
  answers.set(PLAYER_LINK, { status: 200, body: { illicit_id: core } });
  assert.deepEqual(await api.illicitId(PLAYER_LINK), { illicitId: core, unavailable: false });
});

test('group edit and member removal stay inside scope, and only the owner widens to every server', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'codcity-scope-'));
  const suite = await createAdminSuite({
    config: { mode: 'standalone', hosted: false, illicitApiUrl: null, publicOrigin: 'https://cod.test', codcityApiSecret: '' },
    rootDir,
    env: {
      CODCITY_DATABASE_URL: 'memory',
      CODCITY_AGE_CHECK: 'off',
      CODCITY_SESSION_SECRET: 's'.repeat(32),
      CODCITY_ROOT_ADMIN_IDS: OWNER_STEAM,
      CODCITY_ADMIN_ACCOUNT_IDS: ADMIN_STEAM,
      CODCITY_SERVER_NAME: 'local',
    },
    log: quiet,
  });
  try {
    await suite.store.addMember({ id: 'local-mod', account_id: '76561198000000001', steamid64: '76561198000000001', display_name: 'mod', group_id: 'moderator', server_scope: 'local', created_at: '2023-11-14T22:13:20Z' });
    const ownerHeaders = { cookie: suite.session.setCookie({ steamId: OWNER_STEAM, name: 'owner' }).split(';')[0], origin: 'https://cod.test', host: 'cod.test', 'content-type': 'application/json' };
    const adminHeaders = { ...ownerHeaders, cookie: suite.session.setCookie({ steamId: ADMIN_STEAM, name: 'admin' }).split(';')[0] };
    const modHeaders = { ...ownerHeaders, cookie: suite.session.setCookie({ steamId: '76561198000000001', name: 'mod' }).split(';')[0] };
    const call = async (headers, path, body) => {
      const response = { statusCode: 0, body: '', writeHead(status) { this.statusCode = status; }, end(value = '') { this.body = String(value || ''); } };
      const request = { method: 'POST', headers, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } };
      await suite.handleRequest(request, response, new URL(path, 'https://cod.test'));
      return { status: response.statusCode, json: response.body ? JSON.parse(response.body) : null };
    };
    const made = await call(ownerHeaders, '/api/admin/groups', { name: 'away', rank: 'operator', flags: 'k', immunity: 10, server: 'alpha' });
    assert.equal(made.status, 200);
    const outside = await call(modHeaders, '/api/admin/groups', { id: made.json.id, name: 'away', rank: 'operator', flags: 'k', immunity: 10, server: 'local' });
    assert.equal(outside.status, 403);
    const widened = await call(adminHeaders, '/api/admin/groups', { id: made.json.id, name: 'away', rank: 'operator', flags: 'k', immunity: 10, server: '*' });
    assert.equal(widened.status, 403);
    assert.match(widened.json.error, /owner/);
    await suite.store.addMember({ id: 'alpha-seat', account_id: PLAYER_STEAM, steamid64: PLAYER_STEAM, display_name: 'p', group_id: 'operator', server_scope: 'alpha', created_at: '2023-11-14T22:13:20Z' });
    const removed = await call(modHeaders, '/api/admin/members/remove', { id: 'alpha-seat' });
    assert.equal(removed.status, 403);
    const globalMember = await call(adminHeaders, '/api/admin/members', { groupId: 'moderator', steamId: '76561198000000005', name: 'seat' });
    assert.equal(globalMember.status, 403);
    const granted = await call(adminHeaders, '/api/admin/groups', { name: 'global', rank: 'operator', flags: 'k', immunity: 10, server: '*' });
    assert.equal(granted.status, 403);
    assert.match(granted.json.error, /owner/);
    const kept = await call(adminHeaders, '/api/admin/groups', { id: 'moderator', name: 'moderator', rank: 'moderator', flags: 'kmsfely', immunity: 40, server: '*' });
    assert.equal(kept.status, 403);
    const assigned = await call(adminHeaders, '/api/admin/members', { groupId: made.json.id, steamId: '76561198000000005', name: 'seat', server: '*' });
    assert.equal(assigned.status, 403);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('operator keys without an API secret log that sign-in is missing', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'codcity-sign-'));
  const lines = [];
  const suite = await createAdminSuite({
    config: { mode: 'illicit', hosted: false, illicitApiUrl: 'https://omerta.example', codcityApiSecret: '' },
    rootDir,
    env: {
      CODCITY_OPERATOR_KEY_ID: 'codcity:test',
      CODCITY_OPERATOR_KEY_SECRET: 'ab'.repeat(32),
      CODCITY_DATABASE_URL: '',
      CODCITY_AGE_CHECK: 'off',
    },
    log: { warn() {}, info() {}, error(line) { lines.push(String(line)); } },
    omerta: { async eligibility() { return { linked: false, banned: false }; }, async illicitId() { return { illicitId: null, unavailable: true }; } },
  });
  try {
    assert.match(lines.join('\n'), /ILLICIT SIGN-IN MISSING/);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('C1 match admin checks the target before kick or the local ban, and an owner 403 lifts that ban', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'codcity-c1-'));
  const MARKED = '44444444-4444-4444-8444-444444444444';
  let failLookup = false;
  const suite = await createAdminSuite({
    config: { mode: 'illicit', hosted: false, illicitApiUrl: 'https://omerta.example', codcityApiSecret: 'k'.repeat(32), publicOrigin: '' },
    rootDir,
    env: { CODCITY_AGE_CHECK: 'off', CODCITY_SERVER_NAME: 'match', CODCITY_ROOT_ADMIN_IDS: OWNER_STEAM },
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
    omerta: {
      async accessRole(link) {
        if (failLookup) throw Object.assign(Error('down'), { statusCode: 504 });
        if (link === OWNER_LINK) return { allowed: true, role: 'owner' };
        if (link === ADMIN_LINK) return { allowed: true, role: 'admin' };
        return { allowed: false, role: null };
      },
      async eligibility({ linkId }) {
        if (linkId === MARKED) return { linked: true, banned: false, steamId: OWNER_STEAM };
        return { linked: true, banned: false, steamId: steamOf[linkId] || '' };
      },
      async reportBan() { return { ok: true }; },
      async illicitId() { return { illicitId: null, unavailable: true }; },
    },
    log: quiet,
  });
  const socket = () => ({ closed: false, sent: [], send() {}, close(code) { this.closed = code || true; } });
  try {
    const events = [];
    const matchmaking = createMatchmaking();
    const serverBans = createServerBans();
    const act = (command, extra = {}) => runMatchAdminAction({
      command,
      resolveLocal: () => matchmaking.findAccount(command.target),
      guard: target => suite.guardMatchTarget(target),
      apply: next => { events.push('apply'); return matchmaking.commands.apply(next); },
      rememberBan: id => { events.push('remember'); serverBans.ban('match', id); },
      reportBan: async () => { events.push('report'); return { ok: true }; },
      liftBan: id => { events.push('lift'); serverBans.lift('match', id); matchmaking.unban(id); },
      ...extra,
    });
    const owner = socket();
    matchmaking.connect(owner, { account: { verified: true, linkId: OWNER_LINK, name: 'harbor', steamId: OWNER_STEAM } });
    const refused = await act({ action: 'ban', target: 'harbor', actor: { linkId: ADMIN_LINK, role: 'admin', immunity: 80 } });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /owner/);
    assert.equal(owner.closed, false);
    assert.equal(matchmaking.banned(OWNER_LINK), false);
    assert.equal(serverBans.banned('match', OWNER_LINK), false);
    assert.deepEqual(events, []);

    const peer = socket();
    matchmaking.connect(peer, { account: { verified: true, linkId: ADMIN_LINK, name: 'peer' } });
    const equal = await act({ action: 'kick', target: 'peer', actor: { linkId: ADMIN_LINK, role: 'admin', immunity: 80 } });
    assert.equal(equal.ok, false);
    assert.match(equal.error, /equal or higher/);
    assert.equal(peer.closed, false);

    const marked = socket();
    matchmaking.connect(marked, { account: { verified: true, linkId: MARKED, name: 'marked' } });
    const marker = await act({ action: 'kick', target: 'marked', actor: { role: 'admin', immunity: 80 } });
    assert.equal(marker.ok, false);
    assert.match(marker.error, /owner/);
    assert.equal(marked.closed, false);

    const guest = socket();
    matchmaking.connect(guest, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
    failLookup = true;
    const missed = await act({ action: 'kick', target: 'guest', actor: { role: 'admin', immunity: 80 } });
    assert.equal(missed.ok, false);
    assert.match(missed.error, /could not be checked/);
    assert.equal(guest.closed, false);
    assert.deepEqual(events, []);
    failLookup = false;

    const lifted = await act(
      { action: 'ban', target: 'guest', actor: { role: 'admin', immunity: 80 } },
      { reportBan: async () => ({ ok: false, status: 403, error: 'The Omerta owner cannot be banned', code: 'owner_target' }) },
    );
    assert.equal(lifted.lifted, true);
    assert.equal(lifted.error, 'The Omerta owner cannot be banned');
    assert.ok(guest.closed);
    assert.equal(matchmaking.banned(PLAYER_LINK), false);
    assert.equal(serverBans.banned('match', PLAYER_LINK), false);
    assert.deepEqual(events, ['apply', 'remember', 'lift']);

    const again = socket();
    matchmaking.connect(again, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
    const stayed = await act({ action: 'ban', target: 'guest', actor: { role: 'admin', immunity: 80 } });
    assert.equal(stayed.ok, true);
    assert.equal(serverBans.banned('match', PLAYER_LINK), true);
    assert.equal(matchmaking.banned(PLAYER_LINK), true);

    const remembered = [];
    let applied = false;
    const unchecked = await runMatchAdminAction({
      command: { action: 'ban', target: 'harbor', actor: { role: 'admin', immunity: 80 } },
      resolveLocal: () => ({ defer: true }),
      guard: target => suite.guardMatchTarget(target),
      apply: async () => { applied = true; return { ok: true, linkId: OWNER_LINK }; },
      rememberBan: id => remembered.push(id),
      liftBan: async () => {},
    });
    assert.equal(unchecked.ok, false);
    assert.match(unchecked.error, /could not be checked/);
    assert.equal(applied, false);
    assert.deepEqual(remembered, []);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('reportBan retries a 503 once and does not retry a 403', async () => {
  const seen = [];
  const api = createOmertaIntegration({
    origin: 'https://omerta.example',
    apiKey: 'k'.repeat(32),
    fetchImpl: async () => {
      seen.push(seen.length);
      const status = seen.length < 3 ? 503 : 403;
      return { ok: false, status, json: async () => ({ error: status === 403 ? 'owner' : 'unavailable' }) };
    },
  });
  const unavailable = await api.reportBan({ linkId: PLAYER_LINK, server: 'match', actor: ADMIN_LINK, scope: 'server', reason: 'r' });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.error, 'unavailable');
  assert.equal(seen.length, 2);
  const forbidden = await api.reportBan({ linkId: PLAYER_LINK, server: 'match', actor: ADMIN_LINK, scope: 'server', reason: 'r' });
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.error, 'owner');
  assert.equal(seen.length, 3);
});

// Omerta #193 (54afddf) POST /bans bodies. Lift only 403 owner_target or protected_target.
const BAN_REPORTS = [
  { name: '403 owner_target lifts the local ban', status: 403, body: { error: 'The Omerta owner cannot be banned', code: 'owner_target' }, lift: true },
  { name: '403 protected_target lifts the local ban', status: 403, body: { error: 'Only an owner can ban an owner or admin', code: 'protected_target' }, lift: true },
  { name: '403 permanent_requires_staff keeps the local ban', status: 403, body: { error: 'A permanent Cod.City ban requires an owner or admin', code: 'permanent_requires_staff' }, lift: false },
  { name: '403 all_scope_requires_staff keeps the local ban', status: 403, body: { error: 'A Cod.City ban for every server requires an owner or admin', code: 'all_scope_requires_staff' }, lift: false },
  { name: '503 target_lookup_failed keeps the local ban', status: 503, body: { error: 'Could not record Cod.City ban', code: 'target_lookup_failed' }, lift: false, calls: 2 },
  { name: '422 stale_target keeps the local ban', status: 422, body: { error: 'This Cod.City link is no longer active', code: 'stale_target' }, lift: false },
  { name: 'a 400 with only an error and no code keeps the local ban', status: 400, body: { error: 'The Omerta owner cannot be banned' }, lift: false },
];

async function refusedLocalBan({ status, body }) {
  let calls = 0;
  const api = createOmertaIntegration({
    origin: 'https://omerta.example',
    apiKey: 'k'.repeat(32),
    fetchImpl: async () => {
      calls += 1;
      return { ok: false, status, json: async () => body };
    },
  });
  const reported = await api.reportBan({ linkId: PLAYER_LINK, server: 'match', actor: ADMIN_LINK, scope: 'server', reason: 'r' });
  const matchmaking = createMatchmaking();
  const serverBans = createServerBans();
  const guest = { closed: false, sent: [], send() {}, close(code) { this.closed = code || true; } };
  matchmaking.connect(guest, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
  const result = await runMatchAdminAction({
    command: { action: 'ban', target: 'guest', actor: { role: 'admin', immunity: 80 } },
    resolveLocal: () => matchmaking.findAccount('guest'),
    guard: () => ({ ok: true }),
    apply: next => matchmaking.commands.apply(next),
    rememberBan: id => serverBans.ban('match', id),
    reportBan: async () => reported,
    liftBan: id => { serverBans.lift('match', id); matchmaking.unban(id); },
  });
  return { calls, reported, result, guest, local: serverBans.banned('match', PLAYER_LINK), lobby: matchmaking.banned(PLAYER_LINK) };
}

for (const item of BAN_REPORTS) {
  test(item.name, async () => {
    const outcome = await refusedLocalBan(item);
    assert.equal(outcome.calls, item.calls || 1);
    assert.equal(outcome.reported.status, item.status);
    assert.equal(outcome.reported.error, item.body.error);
    assert.equal(outcome.reported.code, item.body.code || '');
    assert.equal('code' in item.body, item.body.code != null);
    assert.ok(outcome.guest.closed);
    assert.equal(outcome.result.ok, false);
    assert.equal(outcome.result.linkId, PLAYER_LINK);
    if (item.lift) {
      assert.equal(outcome.result.lifted, true);
      assert.equal(outcome.result.localBan, undefined);
      assert.equal(outcome.result.error, item.body.error);
      assert.equal(outcome.local, false);
      assert.equal(outcome.lobby, false);
      return;
    }
    const sentence = item.body.error.endsWith('.') ? item.body.error : `${item.body.error}.`;
    assert.equal(outcome.result.lifted, undefined);
    assert.equal(outcome.result.localBan, true);
    assert.equal(outcome.result.error, `Banned guest here for 15 minutes. ${sentence} Omerta did not record this ban.`);
    assert.equal(outcome.local, true);
    assert.equal(outcome.lobby, true);
  });
}

test('createMatchAdmin does not copy checkTargetRank from the client', async () => {
  let seen = null;
  const admin = createMatchAdmin({
    authorize: async () => ({ allowed: true, role: 'admin', immunity: 80 }),
    apply: async command => { seen = command; return { ok: true, text: 'ok' }; },
  });
  const result = await admin.handle(
    { verified: true, linkId: ADMIN_LINK, name: 'adm' },
    { action: 'kick', target: 'guest', checkTargetRank: false },
  );
  assert.equal(result.status, 200);
  assert.equal(seen.checkTargetRank, undefined);
  assert.equal(seen.target, 'guest');
  assert.equal(Object.hasOwn(seen, 'checkTargetRank'), false);
});

test('the web resolves a remote name and never defers that kick or ban', () => {
  const source = readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  const at = source.indexOf('resolveLocal:');
  assert.ok(at > 0);
  const body = source.slice(at, source.indexOf('guard:', at));
  assert.equal(body.includes('defer'), false);
  assert.match(body, /action: 'resolve'/);
  assert.match(body, /toLowerCase\(\)/);
});

test("a remote kick or ban by name leaves the owner's socket open and still works without a worker API secret", async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'codcity-remote-'));
  const suite = await createAdminSuite({
    config: { mode: 'illicit', hosted: false, illicitApiUrl: 'https://omerta.example', codcityApiSecret: 'k'.repeat(32), publicOrigin: '' },
    rootDir,
    env: { CODCITY_AGE_CHECK: 'off', CODCITY_SERVER_NAME: 'match', CODCITY_ROOT_ADMIN_IDS: OWNER_STEAM },
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
    omerta: {
      async accessRole(link) {
        if (link === OWNER_LINK) return { allowed: true, role: 'owner' };
        if (link === ADMIN_LINK) return { allowed: true, role: 'admin' };
        return { allowed: false, role: null };
      },
      async eligibility() { return { linked: true, banned: false, steamId: '' }; },
      async illicitId() { return { illicitId: null, unavailable: true }; },
    },
    log: quiet,
  });
  const socket = () => ({ closed: false, sent: [], send() {}, close(code) { this.closed = code || true; } });
  try {
    for (const [label, targetRank] of [
      ['illicit worker without an API secret', async () => { throw Error('no CODCITY_API_SECRET'); }],
      ['standalone worker', async () => ({ ok: true })],
    ]) {
      const worker = createMatchmaking({ targetRank });
      const owner = socket();
      worker.connect(owner, { account: { verified: true, linkId: OWNER_LINK, name: 'harbor', steamId: OWNER_STEAM } });
      const player = socket();
      worker.connect(player, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
      const forwarded = [];
      const act = command => runMatchAdminAction({
        command,
        resolveLocal: async () => {
          const resolved = await worker.commands.apply({ action: 'resolve', target: command.target });
          if (!resolved || resolved.ok === false || !resolved.linkId) return { error: resolved?.error || 'That player is not on this server.' };
          return { linkId: resolved.linkId, steamId: resolved.steamId || '', name: resolved.name || '' };
        },
        guard: target => suite.guardMatchTarget(target),
        apply: async next => {
          forwarded.push(next);
          return worker.commands.apply(next);
        },
        rememberBan: () => {},
        reportBan: async () => ({ ok: true }),
        liftBan: async () => {},
      });
      const refused = await act({ action: 'kick', target: 'harbor', actor: { linkId: ADMIN_LINK, role: 'admin', immunity: 80 } });
      assert.equal(refused.ok, false, label);
      assert.match(refused.error, /owner/);
      assert.equal(owner.closed, false, label);
      assert.equal(forwarded.length, 0, label);
      const kicked = await act({ action: 'kick', target: 'guest', actor: { linkId: ADMIN_LINK, role: 'admin', immunity: 80 } });
      assert.equal(kicked.ok, true, label);
      assert.ok(player.closed, label);
      assert.equal(forwarded[0].action, 'kick');
      assert.equal(forwarded[0].target, PLAYER_LINK);
      assert.equal(forwarded[0].checkTargetRank, false);
      const again = socket();
      worker.connect(again, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
      const banned = await act({ action: 'ban', target: 'guest', actor: { linkId: ADMIN_LINK, role: 'admin', immunity: 80 } });
      assert.equal(banned.ok, true, label);
      assert.ok(again.closed, label);
      assert.equal(forwarded[1].action, 'ban');
      assert.equal(forwarded[1].target, PLAYER_LINK);
      assert.equal(forwarded[1].checkTargetRank, false);
      assert.equal(worker.banned(PLAYER_LINK), true, label);
      assert.equal(owner.closed, false, label);
    }
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('gates-on eligibility 404 fails closed and beforeTicket passes the server', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'codcity-elig-'));
  const seen = [];
  const suite = await createAdminSuite({
    config: { mode: 'illicit', hosted: false, illicitApiUrl: 'https://omerta.example', codcityApiSecret: 'k'.repeat(32), publicOrigin: '' },
    rootDir,
    env: { CODCITY_OMERTA_GATES: '1', CODCITY_SERVER_NAME: 'match', CODCITY_AGE_CHECK: 'off', CODCITY_BAN_FAIL: 'closed' },
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({ error: 'route_missing' }) }),
    omerta: {
      async eligibility(account) {
        seen.push(account.server || '');
        throw Object.assign(Error('missing'), { statusCode: 404 });
      },
      async accessRole() { return { allowed: true, role: 'admin' }; },
      async illicitId() { return { illicitId: null, unavailable: true }; },
    },
    log: quiet,
  });
  try {
    const ticket = await suite.beforeTicket({ verified: true, linkId: PLAYER_LINK, name: 'p' }, 'alpha');
    assert.equal(ticket.ok, false);
    assert.equal(ticket.body.reason, 'ban-unavailable');
    assert.equal(ticket.body.error, 'Ban list unavailable.');
    assert.equal(seen.includes('alpha'), true);
    const roleOmerta = {
      async eligibility() { throw Object.assign(Error('missing'), { statusCode: 404 }); },
      async accessRole() { return { allowed: true, role: 'admin' }; },
    };
    const closed = createRoleLookup({ omerta: roleOmerta, serverName: 'match', gates: true, log: quiet });
    assert.equal(await closed.addition(ADMIN_LINK), null);
    const open = createRoleLookup({ omerta: roleOmerta, serverName: 'match', gates: false, log: quiet });
    assert.equal(await open.addition(ADMIN_LINK), 'admin');
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('a kept local ban logs partial locally and sends Omerta kick/ok plus ban/refused', async () => {
  const matchmaking = createMatchmaking();
  const serverBans = createServerBans();
  const socket = () => ({ closed: false, sent: [], send() {}, close(code) { this.closed = code || true; } });
  const guest = socket();
  matchmaking.connect(guest, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
  let report = { ok: false, status: 503, error: 'Could not record Cod.City ban', code: 'target_lookup_failed' };
  const sent = [];
  const admin = createMatchAdmin({
    authorize: async () => ({ allowed: true, role: 'admin', immunity: 80 }),
    paceMs: 0,
    resolveServer: () => 'match',
    audit: row => { sent.push({ action: row.action, result: row.result, targetLinkId: row.targetLinkId, server: row.server }); },
    apply: command => runMatchAdminAction({
      command,
      resolveLocal: () => matchmaking.findAccount(command.target),
      guard: () => ({ ok: true }),
      apply: next => matchmaking.commands.apply(next),
      rememberBan: id => serverBans.ban('match', id),
      reportBan: async () => report,
      liftBan: id => { serverBans.lift('match', id); matchmaking.unban(id); },
    }),
  });
  const actor = { verified: true, linkId: ADMIN_LINK, name: 'adm' };
  const kept = await admin.handle(actor, { action: 'ban', target: 'guest', server: 'NOT-THE-SERVER' });
  assert.equal(kept.status, 409);
  assert.equal(kept.body.ok, false);
  assert.equal(kept.body.localBan, true);
  assert.equal(kept.body.linkId, undefined);
  assert.equal(kept.body.error, 'Banned guest here for 15 minutes. Could not record Cod.City ban. Omerta did not record this ban.');
  assert.equal(serverBans.banned('match', PLAYER_LINK), true);
  assert.equal(matchmaking.banned(PLAYER_LINK), true);
  const partial = admin.recent().at(-1);
  assert.equal(partial.action, 'ban');
  assert.equal(partial.result, 'partial');
  assert.equal(partial.targetLinkId, PLAYER_LINK);
  assert.deepEqual(sent, [
    { action: 'kick', result: 'ok', targetLinkId: PLAYER_LINK, server: 'match' },
    { action: 'ban', result: 'refused', targetLinkId: PLAYER_LINK, server: 'match' },
  ]);
  serverBans.lift('match', PLAYER_LINK);
  matchmaking.unban(PLAYER_LINK);
  const again = socket();
  matchmaking.connect(again, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
  report = { ok: false, status: 403, error: 'The Omerta owner cannot be banned', code: 'owner_target' };
  const lifted = await admin.handle(actor, { action: 'ban', target: 'guest' });
  assert.equal(lifted.status, 409);
  assert.equal(lifted.body.lifted, true);
  assert.equal(lifted.body.error, 'The Omerta owner cannot be banned');
  assert.ok(again.closed);
  assert.equal(serverBans.banned('match', PLAYER_LINK), false);
  const rows = admin.recent();
  const kick = rows.find(row => row.action === 'kick');
  assert.equal(kick.result, 'ok');
  assert.equal(kick.targetLinkId, PLAYER_LINK);
  assert.equal(rows.at(-1).action, 'ban');
  assert.equal(rows.at(-1).result, 'refused');
  assert.equal(rows.at(-1).targetLinkId, PLAYER_LINK);
  const denied = await admin.handle({ verified: false }, { action: 'kick', target: 'guest' });
  assert.equal(denied.status, 401);
  const allowed = new Set(['ok', 'refused', 'denied']);
  assert.equal(sent.length, 5);
  assert.equal(sent.every(row => allowed.has(row.result)), true);
  assert.equal(sent.some(row => row.result === 'partial'), false);
  assert.deepEqual(sent.at(-1), { action: 'kick', result: 'denied', targetLinkId: null, server: 'match' });
  assert.equal(sent.every(row => row.server === 'match'), true);
});

test('an authorized admin sees the ban, lift, and owner errors', async () => {
  const replies = [];
  const admin = createMatchAdmin({
    authorize: async () => ({ allowed: true, role: 'admin', immunity: 80 }),
    paceMs: 0,
    resolveServer: () => 'match',
    apply: async () => replies.shift(),
  });
  const actor = { verified: true, linkId: ADMIN_LINK, name: 'adm' };
  replies.push({ ok: false, localBan: true, linkId: PLAYER_LINK, error: 'Banned guest here for 15 minutes. Could not record Cod.City ban. Omerta did not record this ban.' });
  const kept = matchAdminRouteResult(await admin.handle(actor, { action: 'ban', target: 'guest' }));
  assert.equal(kept.status, 409);
  assert.equal(kept.body.admin, true);
  assert.equal(kept.body.error, 'Banned guest here for 15 minutes. Could not record Cod.City ban. Omerta did not record this ban.');
  replies.push({ ok: false, lifted: true, linkId: PLAYER_LINK, error: 'The Omerta owner cannot be banned' });
  const lifted = matchAdminRouteResult(await admin.handle(actor, { action: 'ban', target: 'guest' }));
  assert.equal(lifted.status, 409);
  assert.equal(lifted.body.error, 'The Omerta owner cannot be banned');
  replies.push({ ok: false, error: 'Nobody can kick or ban the owner.' });
  const owner = matchAdminRouteResult(await admin.handle(actor, { action: 'kick', target: 'guest' }));
  assert.equal(owner.status, 409);
  assert.equal(owner.body.error, 'Nobody can kick or ban the owner.');
  const signedOut = matchAdminRouteResult(await admin.handle({ verified: false }, { action: 'kick', target: 'guest' }));
  assert.equal(signedOut.status, 401);
  assert.deepEqual(signedOut.body, { error: 'Rejected.' });
  const locked = createMatchAdmin({
    authorize: async () => ({ allowed: false, error: 'Admin role required.' }),
    apply: async () => ({ ok: true }),
    paceMs: 0,
  });
  const unauthorized = matchAdminRouteResult(await locked.handle(actor, { action: 'kick', target: 'guest' }));
  assert.equal(unauthorized.status, 403);
  assert.deepEqual(unauthorized.body, { error: 'Rejected.' });
  assert.deepEqual(matchAdminRouteResult({ status: 400, body: { error: 'Unknown admin command.' } }), { status: 400, body: { error: 'Rejected.' } });
});

test('match admin audits the resolved server and does not post an empty one', async () => {
  const sent = [];
  const applied = [];
  const admin = createMatchAdmin({
    authorize: async () => ({ allowed: true, role: 'admin', immunity: 80 }),
    paceMs: 0,
    resolveServer: name => {
      const text = String(name || '').trim().toLowerCase();
      if (!text || text === 'match') return 'match';
      if (text === 'alpha.example' || text === 'alpha') return 'alpha';
      return '';
    },
    audit: row => { sent.push({ action: row.action, server: row.server, result: row.result }); },
    apply: async command => { applied.push(command.server); return { ok: true }; },
  });
  const actor = { verified: true, linkId: ADMIN_LINK, name: 'adm' };
  await admin.handle(actor, { action: 'announce', text: 'hi', server: 'alpha.example' });
  await admin.handle(actor, { action: 'announce', text: 'hi' });
  await admin.handle(actor, { action: 'announce', text: 'hi', server: 'not-a-server' });
  assert.deepEqual(applied, ['alpha.example', '', 'not-a-server']);
  assert.deepEqual(sent, [
    { action: 'announce', server: 'alpha', result: 'ok' },
    { action: 'announce', server: 'match', result: 'ok' },
  ]);
  assert.equal(admin.recent().at(-1).server, '');
  let calls = 0;
  const api = createOmertaIntegration({
    origin: 'https://omerta.example',
    apiKey: 'k'.repeat(32),
    fetchImpl: async () => { calls += 1; return { ok: true, status: 200, json: async () => ({}) }; },
  });
  assert.equal(await api.reportAudit({ actor: { linkId: ADMIN_LINK }, action: 'announce', server: '', result: 'ok' }), null);
  assert.equal(await api.reportAudit({ actor: { linkId: ADMIN_LINK }, action: 'announce', server: 'not a server', result: 'ok' }), null);
  assert.equal(calls, 0);
});

test('a denied admin attempt with no resolved server is posted with an empty server', async () => {
  const sent = [];
  const admin = createMatchAdmin({
    authorize: async () => ({ allowed: false, error: 'Admin role required.' }),
    paceMs: 0,
    resolveServer: name => {
      const text = String(name || '').trim().toLowerCase();
      if (text === 'alpha' || text === 'alpha.example') return 'alpha';
      return '';
    },
    audit: row => { sent.push({ action: row.action, server: row.server, result: row.result }); },
    apply: async () => { throw new Error('apply must not run'); },
  });
  const unknown = await admin.handle({ verified: false }, { action: 'kick', target: 'guest', server: 'not-a-server' });
  assert.equal(unknown.status, 401);
  const missing = await admin.handle({ verified: true, linkId: ADMIN_LINK, name: 'adm' }, { action: 'kick', target: 'guest' });
  assert.equal(missing.status, 403);
  const resolved = await admin.handle({ verified: false }, { action: 'kick', target: 'guest', server: 'alpha.example' });
  assert.equal(resolved.status, 401);
  assert.deepEqual(sent, [
    { action: 'kick', server: '', result: 'denied' },
    { action: 'kick', server: '', result: 'denied' },
    { action: 'kick', server: 'alpha', result: 'denied' },
  ]);
  const bodies = [];
  const api = createOmertaIntegration({
    origin: 'https://omerta.example',
    apiKey: 'k'.repeat(32),
    fetchImpl: async (_url, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({}) }; },
  });
  const posted = await api.reportAudit({ actor: { linkId: ADMIN_LINK }, action: 'kick', server: '', result: 'denied' });
  assert.equal(posted.ok, true);
  assert.equal(bodies[0].server, '');
  assert.equal(bodies[0].result, 'denied');
  const unknownName = await api.reportAudit({ actor: { linkId: ADMIN_LINK }, action: 'kick', server: 'not a server', result: 'denied' });
  assert.equal(unknownName.ok, true);
  assert.equal(bodies[1].server, '');
  assert.equal(bodies[1].result, 'denied');
  assert.equal(await api.reportAudit({ actor: { linkId: ADMIN_LINK }, action: 'kick', server: '', result: 'refused' }), null);
  assert.equal(bodies.length, 2);
});

test('reportAudit warns when Omerta rejects the row', async () => {
  const warnings = [];
  const originalWarn = console.warn;
  const originalError = console.error;
  console.warn = (...args) => warnings.push(args.map(String).join(' '));
  console.error = () => {};
  try {
    const api = createOmertaIntegration({
      origin: 'https://omerta.example',
      apiKey: 'k'.repeat(32),
      fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid result' }) }),
    });
    const result = await api.reportAudit({ actor: { linkId: ADMIN_LINK }, targetLinkId: PLAYER_LINK, action: 'ban', target: 'guest', server: 'match', result: 'partial' });
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.match(warnings.join('\n'), /Omerta audit was not recorded \(ban partial\): 400 invalid result/);
  } finally {
    console.warn = originalWarn;
    console.error = originalError;
  }
});

test('denied attempts are paced before authorization, and an allowed admin is not', async () => {
  let clock = 1_000_000;
  let auths = 0;
  const sent = [];
  const admin = createMatchAdmin({
    now: () => clock,
    authorize: async () => { auths += 1; return { allowed: false, error: 'Admin role required.' }; },
    apply: async () => { throw new Error('apply must not run'); },
    audit: row => { sent.push({ action: row.action, result: row.result }); },
    resolveServer: () => 'match',
  });
  const actor = { verified: true, linkId: ADMIN_LINK, name: 'adm' };
  assert.equal((await admin.handle(actor, { action: 'kick', target: 'guest' })).status, 403);
  assert.equal(auths, 1);
  assert.deepEqual(sent, [{ action: 'kick', result: 'denied' }]);
  const paced = await admin.handle(actor, { action: 'grant_owner', target: 'guest' });
  assert.equal(paced.status, 429);
  assert.equal(auths, 1, 'a repeat denial does not look up the role');
  assert.equal(sent.length, 1, 'a repeat denial does not write another audit');
  clock += 10_000;
  assert.equal((await admin.handle(actor, { action: 'kick', target: 'guest' })).status, 403);
  assert.equal(auths, 2);
  const other = await admin.handle({ verified: true, linkId: PLAYER_LINK, name: 'p' }, { action: 'kick', target: 'guest' });
  assert.equal(other.status, 403);
  assert.equal(auths, 3);
  let audits = 0;
  const anon = createMatchAdmin({
    now: () => clock,
    authorize: async () => { throw new Error('authorize must not run'); },
    apply: async () => { throw new Error('apply must not run'); },
    audit: () => { audits += 1; },
  });
  assert.equal((await anon.handle({ verified: false }, { action: 'kick' }, { ip: '203.0.113.8' })).status, 401);
  assert.equal(audits, 1);
  assert.equal((await anon.handle({ verified: false }, { action: 'kick' }, { ip: '203.0.113.8' })).status, 429);
  assert.equal(audits, 1);
  assert.equal((await anon.handle({ verified: false }, { action: 'kick' }, { ip: '::ffff:203.0.113.9' })).status, 401);
  assert.equal(audits, 2);
  let allowedAuths = 0;
  let allowedAudits = 0;
  const allowed = createMatchAdmin({
    now: () => clock,
    paceMs: 1000,
    authorize: async () => { allowedAuths += 1; return { allowed: true, role: 'admin', immunity: 80 }; },
    apply: async () => ({ ok: true }),
    resolveServer: () => 'match',
    audit: () => { allowedAudits += 1; },
  });
  assert.equal((await allowed.handle(actor, { action: 'announce', text: 'one' })).status, 200);
  clock += 1000;
  assert.equal((await allowed.handle(actor, { action: 'announce', text: 'two' })).status, 200);
  const fast = await allowed.handle(actor, { action: 'announce', text: 'three' });
  assert.equal(fast.status, 429);
  assert.equal(fast.body.admin, true);
  assert.equal(allowedAuths, 3);
  assert.equal(allowedAudits, 2, 'the one-second pace does not call Omerta');
});

test('eight refused commands stop the next attempt before authorization', async () => {
  let clock = 0;
  let auths = 0;
  const admin = createMatchAdmin({
    now: () => clock,
    paceMs: 0,
    authorize: async () => { auths += 1; return { allowed: true, role: 'admin', immunity: 80 }; },
    apply: async () => { throw new Error('apply must not run'); },
    audit: () => {},
    resolveServer: () => 'match',
  });
  const actor = { verified: true, linkId: ADMIN_LINK, name: 'adm' };
  for (let i = 0; i < 8; i += 1) assert.equal((await admin.handle(actor, { action: 'nuke', target: 'x' })).status, 400);
  assert.equal(auths, 8);
  const stopped = await admin.handle(actor, { action: 'announce', text: 'hi' });
  assert.equal(stopped.status, 429);
  assert.equal(auths, 8);
});

test('one address cannot fan denied attempts across accounts', async () => {
  let auths = 0;
  const admin = createMatchAdmin({
    now: () => 0,
    paceMs: 0,
    ipDenyLimit: 2,
    authorize: async () => { auths += 1; return { allowed: false, error: 'Admin role required.' }; },
    apply: async () => { throw new Error('apply must not run'); },
    audit: () => {},
  });
  const ip = '198.51.100.10';
  const account = linkId => ({ verified: true, linkId, name: 'p' });
  assert.equal((await admin.handle(account(ADMIN_LINK), { action: 'kick', target: 'g' }, { ip })).status, 403);
  assert.equal((await admin.handle(account(PLAYER_LINK), { action: 'kick', target: 'g' }, { ip })).status, 403);
  const third = '44444444-4444-4444-8444-444444444444';
  assert.equal((await admin.handle(account(third), { action: 'kick', target: 'g' }, { ip })).status, 429);
  assert.equal(auths, 2);
});

test('a burst during the role check authorizes a link once, and in-flight checks do not fill the address cap', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let auths = 0;
  const sent = [];
  const admin = createMatchAdmin({
    now: () => 1_000_000,
    authorize: async () => { auths += 1; await gate; return { allowed: false, error: 'Admin role required.' }; },
    apply: async () => { throw new Error('apply must not run'); },
    audit: row => { sent.push(row.action); },
  });
  const actor = { verified: true, linkId: ADMIN_LINK, name: 'adm' };
  const first = admin.handle(actor, { action: 'kick', target: 'guest' });
  const paced = await admin.handle(actor, { action: 'grant_owner', target: 'guest' });
  assert.equal(paced.status, 429);
  assert.equal(auths, 1);
  assert.equal(sent.length, 0);
  release();
  assert.equal((await first).status, 403);
  assert.equal(auths, 1);
  assert.deepEqual(sent, ['kick']);

  let fanAuths = 0;
  let fanRelease;
  const fanGate = new Promise(resolve => { fanRelease = resolve; });
  const fan = createMatchAdmin({
    now: () => 1_000_000,
    paceMs: 0,
    ipDenyLimit: 2,
    authorize: async () => { fanAuths += 1; await fanGate; return { allowed: false, error: 'Admin role required.' }; },
    apply: async () => { throw new Error('apply must not run'); },
    audit: () => {},
  });
  const ip = '198.51.100.20';
  const account = linkId => ({ verified: true, linkId, name: 'p' });
  const third = '44444444-4444-4444-8444-444444444444';
  const fourth = '55555555-5555-4555-8555-555555555555';
  const left = fan.handle(account(ADMIN_LINK), { action: 'kick', target: 'g' }, { ip });
  const right = fan.handle(account(PLAYER_LINK), { action: 'kick', target: 'g' }, { ip });
  const extra = fan.handle(account(third), { action: 'kick', target: 'g' }, { ip });
  assert.equal(fanAuths, 3, 'an in-flight role check does not consume the address cap');
  fanRelease();
  assert.equal((await left).status, 403);
  assert.equal((await right).status, 403);
  assert.equal((await extra).status, 403);
  assert.equal((await fan.handle(account(fourth), { action: 'kick', target: 'g' }, { ip })).status, 429);
  assert.equal(fanAuths, 3);
});

test('five non-admins on one address cannot lock out an admin authorized within the hour', async () => {
  let clock = 1_000_000;
  let auths = 0;
  const admin = createMatchAdmin({
    now: () => clock,
    authorize: async account => {
      auths += 1;
      if (account.linkId === ADMIN_LINK) return { allowed: true, role: 'admin', immunity: 80 };
      return { allowed: false, error: 'Admin role required.' };
    },
    apply: async () => ({ ok: true }),
    audit: () => {},
    resolveServer: () => 'match',
  });
  const ip = '203.0.113.77';
  const account = linkId => ({ verified: true, linkId, name: 'p' });
  const adminActor = { verified: true, linkId: ADMIN_LINK, name: 'adm' };
  const crowd = n => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;
  assert.equal((await admin.handle(adminActor, { action: 'kick', target: 'guest' }, { ip })).status, 200);
  for (let step = 0; step < 6; step += 1) {
    for (let n = 1; n <= 5; n += 1) {
      assert.equal((await admin.handle(account(crowd(n)), { action: 'kick', target: 'g' }, { ip })).status, 403);
    }
    if (step < 5) clock += 10_000;
  }
  const afterFlood = auths;
  assert.equal((await admin.handle(adminActor, { action: 'kick', target: 'guest' }, { ip })).status, 200);
  assert.equal(auths, afterFlood + 1);
  const blocked = await admin.handle(account(crowd(6)), { action: 'kick', target: 'g' }, { ip });
  assert.equal(blocked.status, 429);
  assert.equal(auths, afterFlood + 1, 'the full address cap does not look up another role');
});

test('the address exemption expires after about an hour', async () => {
  let clock = 1_000_000;
  let auths = 0;
  const admin = createMatchAdmin({
    now: () => clock,
    paceMs: 0,
    ipDenyLimit: 1,
    allowedForMs: 3_600_000,
    denyWindowMs: 3_700_000,
    authorize: async account => {
      auths += 1;
      if (account.linkId === ADMIN_LINK) return { allowed: true, role: 'admin', immunity: 80 };
      return { allowed: false, error: 'Admin role required.' };
    },
    apply: async () => ({ ok: true }),
    audit: () => {},
    resolveServer: () => 'match',
  });
  const ip = '203.0.113.90';
  const stranger = { verified: true, linkId: PLAYER_LINK, name: 'p' };
  const adminActor = { verified: true, linkId: ADMIN_LINK, name: 'adm' };
  assert.equal((await admin.handle(adminActor, { action: 'kick', target: 'guest' }, { ip })).status, 200);
  assert.equal((await admin.handle(stranger, { action: 'kick', target: 'g' }, { ip })).status, 403);
  assert.equal((await admin.handle(adminActor, { action: 'kick', target: 'guest' }, { ip })).status, 200);
  clock += 3_600_000;
  const stale = await admin.handle(adminActor, { action: 'kick', target: 'guest' }, { ip });
  assert.equal(stale.status, 429);
  assert.equal(auths, 3);
});

test('X-Real-IP is the client address only on Railway', () => {
  const request = {
    socket: { remoteAddress: '::ffff:10.0.0.1' },
    headers: { 'x-real-ip': '203.0.113.50, 10.0.0.2' },
  };
  assert.equal(clientAddress(request, {}), '10.0.0.1');
  assert.equal(clientAddress(request, { RAILWAY_ENVIRONMENT: '' }), '10.0.0.1');
  assert.equal(clientAddress(request, { RAILWAY_ENVIRONMENT: 'production' }), '203.0.113.50');
  const spoofed = { socket: { remoteAddress: '10.0.0.1' }, headers: { 'x-real-ip': 'not-an-ip' } };
  assert.equal(clientAddress(spoofed, { RAILWAY_ENVIRONMENT: 'production' }), '10.0.0.1');
  const mapped = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-real-ip': '::ffff:198.51.100.8' } };
  assert.equal(clientAddress(mapped, { RAILWAY_ENVIRONMENT: 'production' }), '198.51.100.8');
  const v6 = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-real-ip': '2001:db8::1' } };
  assert.equal(clientAddress(v6, { RAILWAY_ENVIRONMENT: 'production' }), '2001:db8::1');
});

test('reportAudit sends only actions Omerta accepts', async () => {
  const bodies = [];
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.map(String).join(' '));
  try {
    const api = createOmertaIntegration({
      origin: 'https://omerta.example',
      apiKey: 'k'.repeat(32),
      fetchImpl: async (_url, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({}) }; },
    });
    const denied = await api.reportAudit({ actor: { linkId: ADMIN_LINK }, action: 'say', server: '', result: 'denied' });
    assert.equal(denied.ok, true);
    assert.equal(bodies[0].action, 'announce');
    assert.equal(bodies[0].result, 'denied');
    const junk = await api.reportAudit({ actor: { linkId: ADMIN_LINK }, action: 'grant_owner', target: 'guest', server: '', result: 'denied' });
    assert.equal(junk.ok, false);
    assert.equal(junk.sent, false);
    assert.equal(bodies.length, 1);
    assert.match(errors.join('\n'), /Omerta audit was not sent \(grant_owner denied\): action is not one Omerta accepts/);
    assert.match(errors.join('\n'), /The local audit row was kept/);
    const banall = await api.reportAudit({ actor: { linkId: ADMIN_LINK }, action: 'banall', target: 'guest', server: 'match', result: 'ok' });
    assert.equal(banall.ok, true);
    assert.equal(bodies.at(-1).action, 'ban');
    assert.equal(bodies.at(-1).result, 'ok');
    const restart = await api.reportAudit({ actor: { linkId: ADMIN_LINK }, action: 'restart', server: 'match', result: 'ok' });
    assert.equal(restart.ok, true);
    assert.equal(bodies.at(-1).action, 'end');
  } finally {
    console.error = originalError;
  }
});

test('an admin stored with an uppercase link keeps immunity to kick and ban', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'codcity-upper-'));
  const upper = 'ABCDEFAB-CDEF-4ABC-8DEF-ABCDEFABCDEF';
  const suite = await createAdminSuite({
    config: { mode: 'standalone', hosted: false, illicitApiUrl: null, publicOrigin: 'https://cod.test', codcityApiSecret: '' },
    rootDir,
    env: {
      CODCITY_DATABASE_URL: 'sqlite:' + join(rootDir, 'admin.sqlite'),
      CODCITY_AGE_CHECK: 'off',
      CODCITY_SESSION_SECRET: 's'.repeat(32),
      CODCITY_ROOT_ADMIN_IDS: OWNER_STEAM,
      CODCITY_SERVER_NAME: 'match',
    },
    log: quiet,
  });
  try {
    let sqliteReady = false;
    try { await import('node:sqlite'); sqliteReady = true; } catch { sqliteReady = false; }
    if (sqliteReady) assert.equal(suite.store.kind, 'sqlite');
    const memory = await openAdminStore({ databaseUrl: 'memory', standalone: true, rootDir });
    await memory.addMember({ id: 'mem-admin', account_id: upper, steamid64: null, display_name: 'Upper', group_id: 'admin', server_scope: '*', created_at: '2023-11-14T22:13:20Z' });
    const remembered = await memory.membersFor({ accountId: upper.toLowerCase() });
    assert.equal(remembered[0].rank, 'admin');
    assert.equal(remembered[0].account_id, upper.toLowerCase());
    await suite.store.addMember({
      id: 'upper-admin',
      account_id: upper,
      steamid64: null,
      display_name: 'Upper',
      group_id: 'admin',
      server_scope: '*',
      created_at: '2023-11-14T22:13:20Z',
    });
    const listed = await suite.store.members();
    assert.equal(listed.find(row => row.id === 'upper-admin').account_id, upper.toLowerCase());
    const ownerHeaders = { cookie: suite.session.setCookie({ steamId: OWNER_STEAM, name: 'owner' }).split(';')[0], origin: 'https://cod.test', host: 'cod.test', 'content-type': 'application/json' };
    const response = { statusCode: 0, body: '', writeHead(status) { this.statusCode = status; }, end(value = '') { this.body = String(value || ''); } };
    const saved = 'ABCDEFAB-CDEF-4ABC-8DEF-000000000001';
    const request = { method: 'POST', headers: ownerHeaders, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ groupId: 'moderator', accountId: saved, name: 'saved' })); } };
    await suite.handleRequest(request, response, new URL('/api/admin/members', 'https://cod.test'));
    assert.equal(response.statusCode, 200);
    const afterSave = await suite.store.members();
    assert.equal(afterSave.find(row => row.display_name === 'saved').account_id, saved.toLowerCase());
    const matchmaking = createMatchmaking();
    const socket = () => ({ closed: false, sent: [], send() {}, close(code) { this.closed = code || true; } });
    const target = socket();
    matchmaking.connect(target, { account: { verified: true, linkId: upper, name: 'Upper' } });
    const act = action => runMatchAdminAction({
      command: { action, target: 'Upper', actor: { role: 'admin', immunity: 80 } },
      resolveLocal: () => matchmaking.findAccount('Upper'),
      guard: found => suite.guardMatchTarget({ ...found, actorRole: 'admin', actorImmunity: 80, action }),
      apply: next => matchmaking.commands.apply(next),
      rememberBan: () => {},
      reportBan: async () => ({ ok: true }),
    });
    const kicked = await act('kick');
    assert.equal(kicked.ok, false);
    assert.match(kicked.error, /equal or higher/);
    assert.equal(target.closed, false);
    const banned = await act('ban');
    assert.equal(banned.ok, false);
    assert.match(banned.error, /equal or higher/);
    assert.equal(target.closed, false);
    assert.equal(matchmaking.banned(upper), false);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('guardMatchTarget lowercases the link before the role lookup', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'codcity-link-'));
  const seen = [];
  const suite = await createAdminSuite({
    config: { mode: 'illicit', hosted: false, illicitApiUrl: 'https://omerta.example', codcityApiSecret: 'k'.repeat(32), publicOrigin: '' },
    rootDir,
    env: { CODCITY_AGE_CHECK: 'off', CODCITY_SERVER_NAME: 'match' },
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
    omerta: {
      async accessRole(link) {
        seen.push(link);
        return { allowed: false, role: null };
      },
      async eligibility({ linkId }) {
        seen.push(linkId);
        return { linked: true, banned: false, steamId: '' };
      },
      async illicitId() { return { illicitId: null, unavailable: true }; },
    },
    log: quiet,
  });
  try {
    const link = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
    const verdict = await suite.guardMatchTarget({ linkId: link.toUpperCase(), actorRole: 'admin', actorImmunity: 80, action: 'kick' });
    assert.equal(verdict.ok, true);
    assert.equal(seen.length > 0, true);
    assert.equal(seen.every(value => value === link), true);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('the CoD 3 disc label is the player-facing title', () => {
  assert.equal(REQUIRED_DISCS.find(disc => disc.id === 'cod3').title, 'CoD 3');
});

test('a kick or ban by link closes every socket of that account', async () => {
  const matchmaking = createMatchmaking();
  const socket = () => ({ closed: false, sent: [], send() {}, close(code) { this.closed = code || true; } });
  const first = socket();
  const second = socket();
  const other = socket();
  matchmaking.connect(first, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
  matchmaking.connect(second, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
  matchmaking.connect(other, { account: { verified: true, linkId: ADMIN_LINK, name: 'guest' } });
  const ambiguous = await matchmaking.commands.apply({ action: 'kick', target: 'guest', actor: { role: 'admin', immunity: 80 }, checkTargetRank: false });
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.error, /not unique/);
  assert.equal(first.closed, false);
  assert.equal(second.closed, false);
  assert.equal(other.closed, false);
  const kicked = await matchmaking.commands.apply({ action: 'kick', target: PLAYER_LINK, actor: { role: 'admin', immunity: 80 }, checkTargetRank: false });
  assert.equal(kicked.ok, true);
  assert.equal(kicked.linkId, PLAYER_LINK);
  assert.ok(first.closed);
  assert.ok(second.closed);
  assert.equal(other.closed, false);
  const again = socket();
  const twin = socket();
  matchmaking.connect(again, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
  matchmaking.connect(twin, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } });
  const banned = await matchmaking.commands.apply({ action: 'ban', target: PLAYER_LINK, actor: { role: 'admin', immunity: 80 }, checkTargetRank: false });
  assert.equal(banned.ok, true);
  assert.equal(banned.linkId, PLAYER_LINK);
  assert.ok(again.closed);
  assert.ok(twin.closed);
  assert.equal(matchmaking.banned(PLAYER_LINK), true);
  assert.equal(other.closed, false);
  const returning = socket();
  assert.equal(matchmaking.connect(returning, { account: { verified: true, linkId: PLAYER_LINK, name: 'guest' } }), null);
  assert.ok(returning.closed);
});
