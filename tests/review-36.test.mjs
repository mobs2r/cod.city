import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccess, matchTargetAllowed } from '../runtime/admin/access.mjs';
import { createBanList } from '../runtime/admin/bans.mjs';
import { createCommands, parseDuration } from '../runtime/admin/commands.mjs';
import { createLivePlayers } from '../runtime/admin/live.mjs';
import { createRoleLookup } from '../runtime/admin/roles.mjs';
import { createAdminSuite } from '../runtime/admin/index.mjs';
import { createOmertaIntegration } from '../runtime/omerta-integration.mjs';
import { createMatchmaking } from '../runtime/matchmaking.mjs';
import { runMatchAdminAction } from '../runtime/match-admin.mjs';
import { createServerBans } from '../runtime/match-ticket.mjs';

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

test('C1 match admin checks the target before kick or the local ban, and a 403 lifts that ban', async () => {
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
      { reportBan: async () => ({ ok: false, status: 403 }) },
    );
    assert.equal(lifted.lifted, true);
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
    const deferred = await runMatchAdminAction({
      command: { action: 'ban', target: 'harbor', actor: { role: 'admin', immunity: 80 } },
      resolveLocal: () => ({ defer: true }),
      guard: target => suite.guardMatchTarget(target),
      apply: async () => ({ ok: true, linkId: OWNER_LINK }),
      rememberBan: id => remembered.push(id),
      liftBan: async () => {},
    });
    assert.equal(deferred.ok, false);
    assert.match(deferred.error, /owner/);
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
  assert.equal(seen.length, 2);
  const forbidden = await api.reportBan({ linkId: PLAYER_LINK, server: 'match', actor: ADMIN_LINK, scope: 'server', reason: 'r' });
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.status, 403);
  assert.equal(seen.length, 3);
});
