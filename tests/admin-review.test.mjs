import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdminSuite } from '../runtime/admin/index.mjs';
import { createAgeCheck } from '../runtime/admin/age.mjs';
import { createRoleLookup, roleAddition } from '../runtime/admin/roles.mjs';
import { createOmertaIntegration } from '../runtime/omerta-integration.mjs';

const OWNER = '76561198000000002';
const ADMIN = '76561198000000000';
const MOD = '76561198000000001';
const LINK = '123e4567-e89b-42d3-a456-426614174000';
const quiet = { warn() {}, info() {}, error() {} };

function clockAt(start) {
  let t = start;
  return { now: () => t, advance(ms) { t += ms; } };
}

async function suiteFor(env, extra = {}) {
  const rootDir = await mkdtemp(join(tmpdir(), 'codcity-admin-'));
  const suite = await createAdminSuite({
    config: {
      mode: 'standalone',
      hosted: false,
      illicitApiUrl: null,
      publicOrigin: 'https://cod.test',
      codcityApiSecret: '',
      ...extra.config,
    },
    rootDir,
    env,
    fetchImpl: extra.fetchImpl || (async () => ({ ok: false, status: 404, json: async () => ({ error: 'route_missing' }) })),
    omerta: extra.omerta,
    log: extra.log || quiet,
    getMatchAdmin: extra.getMatchAdmin,
    now: extra.now || (() => 1_700_000_000_000),
  });
  return { suite, rootDir };
}

function conn() {
  return { closed: false, sent: [], send(message) { this.sent.push(message); }, close() { this.closed = true; } };
}

function capture() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(status, headers) { this.statusCode = status; this.headers = headers || {}; },
    end(body = '') { this.body = String(body || ''); },
  };
}

async function call(suite, { method = 'GET', path, headers = {}, body = '' }) {
  const response = capture();
  const request = {
    method,
    headers,
    async *[Symbol.asyncIterator]() { if (body) yield Buffer.from(body); },
  };
  await suite.handleRequest(request, response, new URL(path, 'https://cod.test'));
  return { status: response.statusCode, headers: response.headers, json: response.body ? JSON.parse(response.body) : null };
}

test('role grants require allowed true and an owner or admin role', async () => {
  assert.equal(roleAddition({ allowed: true, role: 'admin' }), 'admin');
  assert.equal(roleAddition({ allowed: true, role: 'owner' }), 'owner');
  assert.equal(roleAddition({ allowed: true, role: null }), null);
  assert.equal(roleAddition({ allowed: true }), null);
  assert.equal(roleAddition({ role: 'owner' }), null);
  assert.equal(roleAddition({ allowed: true, role: 'moderator' }), null);
  assert.equal(roleAddition({ allowed: true, roles: ['owner'] }), null);
  let now = 0;
  let calls = 0;
  let body = { allowed: true, role: null };
  const roles = createRoleLookup({
    omerta: { accessRole: async () => { calls += 1; return body; } },
    now: () => now,
    log: quiet,
  });
  assert.equal(await roles.addition('not-a-link'), null);
  assert.equal(calls, 0);
  assert.equal(await roles.addition(LINK), null);
  body = { allowed: true, role: 'owner' };
  assert.equal(await roles.addition(LINK), 'owner');
  assert.equal(await roles.addition(LINK), 'owner');
  assert.equal(calls, 2);
  now += 60_000;
  assert.equal(await roles.addition(LINK), 'owner');
  assert.equal(calls, 3);
  const seen = [];
  const api = createOmertaIntegration({
    origin: 'https://api.test',
    apiKey: 'k'.repeat(24),
    fetchImpl: async url => {
      seen.push(String(url));
      if (String(url).includes('/eligibility/')) return { ok: true, status: 200, json: async () => ({ linked: true, banned: false }) };
      return { ok: true, status: 200, json: async () => ({ allowed: true, role: 'admin' }) };
    },
  });
  const wired = createRoleLookup({ omerta: api, now: () => 0, log: quiet });
  assert.equal(await wired.addition(LINK), 'admin');
  assert.equal(seen[0], `https://api.test/api/integrations/codcity/eligibility/${LINK}`);
  assert.equal(seen[1], `https://api.test/api/integrations/codcity/access-role/${LINK}`);
  assert.equal(seen.some(url => url.includes('/api/private/')), false);
});

test('age check fails closed per request and only a startup route_missing probe turns it off', async () => {
  const broken = createAgeCheck({
    client: { legacyReady: true, call: async () => { throw Error('timeout'); } },
    mode: 'illicit',
    setting: 'auto',
    gates: true,
    now: () => 1_700_000_000_000,
    log: quiet,
  });
  await broken.probe();
  const denied = await broken.check({ accountId: LINK });
  assert.equal(denied.enforced, true);
  assert.equal(denied.ok, false);
  const missing = createAgeCheck({
    client: { legacyReady: true, call: async ({ path }) => path.endsWith('/probe') ? { ok: false, status: 404, data: { error: 'route_missing' } } : { ok: false, status: 404, data: {} } },
    mode: 'illicit',
    setting: 'auto',
    gates: true,
    now: () => 1_700_000_000_000,
    log: quiet,
  });
  await missing.probe();
  assert.deepEqual(await missing.check({ accountId: LINK }), { ok: true, enforced: false, source: 'off' });
  const forced = createAgeCheck({
    client: { legacyReady: true, call: async () => ({ ok: false, status: 404, data: { result: 'route_missing' } }) },
    mode: 'illicit',
    setting: 'on',
    gates: true,
    now: () => 1_700_000_000_000,
    log: quiet,
  });
  await forced.probe();
  const still = await forced.check({ accountId: LINK });
  assert.equal(still.enforced, true);
  assert.equal(still.ok, false);
});

test('an env admin cannot slay or ban the env owner, and banid cannot skip the Steam id', async () => {
  const clock = clockAt(1_700_000_000_000);
  const { suite, rootDir } = await suiteFor({
    CODCITY_ROOT_ADMIN_IDS: OWNER,
    CODCITY_ADMIN_ACCOUNT_IDS: ADMIN,
    CODCITY_DATABASE_URL: 'memory',
    CODCITY_AGE_CHECK: 'off',
    CODCITY_SESSION_SECRET: 's'.repeat(32),
  }, { now: clock.now });
  try {
    const owner = await suite.attach(conn(), { name: 'harbor', steamId: OWNER, accountId: OWNER, platformVerified: true });
    const adminPlayer = await suite.attach(conn(), { name: 'envadmin', steamId: ADMIN, accountId: ADMIN, platformVerified: true });
    assert.equal(owner.rank, 'owner');
    assert.equal(adminPlayer.rank, 'admin');
    const admin = await suite.access.describe({ name: 'envadmin', steamId: ADMIN, accountId: ADMIN, platformVerified: true });
    const slay = await suite.execute(admin, { line: 'slay harbor' });
    clock.advance(1000);
    const ban = await suite.execute(admin, { line: 'ban harbor perm cheating' });
    clock.advance(1000);
    const byAccount = await suite.execute(admin, { line: `banid ${LINK} perm cheating` });
    clock.advance(1000);
    const bySteam = await suite.execute(admin, { line: `banid ${OWNER} perm cheating` });
    assert.equal(slay.ok, false);
    assert.match(slay.text, /owner/);
    assert.equal(ban.ok, false);
    assert.match(ban.text, /owner/);
    assert.equal(byAccount.ok, false);
    assert.match(byAccount.text, /verified Steam id/);
    assert.equal(bySteam.ok, false);
    assert.match(bySteam.text, /owner/);
    assert.equal((await suite.store.allBans()).length, 0);

    const cookie = suite.session.setCookie({ steamId: ADMIN, name: 'envadmin' }).split(';')[0];
    const headers = { cookie, origin: 'https://cod.test', host: 'cod.test', 'content-type': 'application/json' };
    const ownerGroup = await call(suite, { method: 'POST', path: '/api/admin/groups', headers, body: JSON.stringify({ id: 'owner', name: 'elevated', rank: 'moderator', flags: 'k', immunity: 10 }) });
    assert.equal(ownerGroup.status, 400);
    const sameRank = await call(suite, { method: 'POST', path: '/api/admin/groups', headers, body: JSON.stringify({ name: 'peers', rank: 'admin', flags: 'k', immunity: 10 }) });
    assert.equal(sameRank.status, 403);
    const created = await call(suite, { method: 'POST', path: '/api/admin/groups', headers, body: JSON.stringify({ id: 'client-picked', name: 'helpers', rank: 'moderator', flags: 'k', immunity: 10, server: 'local' }) });
    assert.equal(created.status, 200);
    assert.notEqual(created.json.id, 'client-picked');
    assert.match(created.json.id, /^[0-9a-f-]{36}$/);

    await suite.store.addMember({ id: 'mod-seat', account_id: MOD, steamid64: MOD, display_name: 'mod', group_id: 'moderator', server_scope: '*', created_at: '2023-11-14T22:13:20Z' });
    await suite.store.addMember({ id: 'owner-seat', account_id: OWNER, steamid64: OWNER, display_name: 'harbor', group_id: 'owner', server_scope: '*', created_at: '2023-11-14T22:13:20Z' });
    const modCookie = suite.session.setCookie({ steamId: MOD, name: 'mod' }).split(';')[0];
    const modHeaders = { ...headers, cookie: modCookie };
    const escalate = await call(suite, { method: 'POST', path: '/api/admin/groups', headers: modHeaders, body: JSON.stringify({ name: 'banned', rank: 'operator', flags: 'b', immunity: 10 }) });
    assert.equal(escalate.status, 403);
    const assignOwner = await call(suite, { method: 'POST', path: '/api/admin/members', headers: modHeaders, body: JSON.stringify({ groupId: 'admin', steamId: MOD, name: 'mod' }) });
    assert.equal(assignOwner.status, 403);
    const unassignOwner = await call(suite, { method: 'POST', path: '/api/admin/members/remove', headers: modHeaders, body: JSON.stringify({ id: 'owner-seat' }) });
    assert.equal(unassignOwner.status, 403);
    const unassignMod = await call(suite, { method: 'POST', path: '/api/admin/members/remove', headers, body: JSON.stringify({ id: 'mod-seat' }) });
    assert.equal(unassignMod.status, 200);
    assert.equal((await suite.store.audit(20)).some(row => row.action === 'unassign' && row.target === MOD), true);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('Illicit mode with no database URL boots, refuses admin writes, and still kicks and slays', async () => {
  const clock = clockAt(1_700_000_000_000);
  const { suite, rootDir } = await suiteFor({
    CODCITY_DATABASE_URL: '',
    CODCITY_AGE_CHECK: 'off',
    CODCITY_ADMIN_ACCOUNT_IDS: ADMIN,
  }, {
    now: clock.now,
    config: { mode: 'illicit', hosted: true, illicitApiUrl: 'https://api.test', publicOrigin: 'https://cod.test' },
    omerta: {
      fromRequest() {
        return { verified: true, linkId: LINK, accountId: LINK, steamId: ADMIN, name: 'envadmin', platformVerified: true };
      },
      accessRole: async () => ({ allowed: true, role: 'admin' }),
    },
  });
  try {
    assert.equal(suite.adminStore, 'not_configured');
    assert.equal(suite.session.fromRequest({ headers: { cookie: 'codcity_platform=anything' } }), null);
    const steam = await call(suite, { path: '/api/auth/steam/start' });
    assert.equal(steam.status, 404);
    const me = await call(suite, { path: '/api/admin/me' });
    assert.equal(me.json.adminStore, 'not_configured');
    assert.equal(me.json.rank, 'admin');
    const envOnly = await suite.access.describe({ name: 'envadmin', steamId: ADMIN, accountId: ADMIN, platformVerified: true });
    assert.equal(envOnly.rank, 'player');
    await suite.attach(conn(), { name: 'guest', steamId: '76561198000000009', accountId: '76561198000000009', platformVerified: true });
    const admin = await suite.access.describe({ name: 'envadmin', steamId: ADMIN, accountId: LINK, platformVerified: true });
    const kick = await suite.execute(admin, { line: 'kick guest' });
    clock.advance(1000);
    await suite.attach(conn(), { name: 'guest', steamId: '76561198000000009', accountId: '76561198000000009', platformVerified: true });
    const slay = await suite.execute(admin, { line: 'slay guest' });
    clock.advance(1000);
    const ban = await suite.execute(admin, { line: 'ban guest perm cheating' });
    assert.equal(kick.ok, true);
    assert.equal(slay.ok, true);
    assert.equal(ban.ok, false);
    assert.equal(ban.status, 503);
    assert.equal(ban.error, 'admin_store_not_configured');
    clock.advance(1000);
    const httpBan = await call(suite, {
      method: 'POST',
      path: '/api/admin/command',
      headers: { origin: 'https://cod.test', host: 'cod.test', 'content-type': 'application/json' },
      body: JSON.stringify({ line: 'ban guest perm cheating' }),
    });
    assert.equal(httpBan.status, 503);
    assert.deepEqual(httpBan.json, { error: 'admin_store_not_configured' });
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('a bad cookie percent-encoding does not throw', async () => {
  const { suite, rootDir } = await suiteFor({ CODCITY_DATABASE_URL: 'memory', CODCITY_SESSION_SECRET: 's'.repeat(32) });
  try {
    assert.equal(suite.session.fromRequest({ headers: { cookie: 'x=%' } }), null);
    assert.equal(suite.session.fromRequest({ headers: { cookie: 'x=%; codcity_platform=%' } }), null);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('Illicit createAdminSuite against a 404 catch-all does not block play when gates are off', async () => {
  let calls = 0;
  const { suite, rootDir } = await suiteFor({ CODCITY_DATABASE_URL: '' }, {
    config: { mode: 'illicit', hosted: false, illicitApiUrl: 'https://api.test', codcityApiSecret: 'k'.repeat(24) },
    fetchImpl: async () => {
      calls += 1;
      return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
    },
    omerta: { eligibility: async () => { throw Error('missing'); } },
  });
  try {
    const account = { verified: true, linkId: LINK, accountId: LINK, name: 'harbor' };
    assert.equal((await suite.beforeJoin(account)).ok, true);
    assert.equal(await suite.contentBlock(account), null);
    const untouched = { identity: { sessionShared: false }, access: { status: 'verified', titles: { cod4: { status: 'verified', provider: 'xbox' } } } };
    assert.equal(await suite.applyLicenses(untouched, { verified: true, linkId: LINK }), untouched);
    assert.equal(calls, 0);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('a startup 404 on the age probe is route-missing and is not decided again per request', async () => {
  const logs = [];
  const { suite, rootDir } = await suiteFor({
    CODCITY_DATABASE_URL: '',
    CODCITY_OMERTA_GATES: '1',
  }, {
    config: { mode: 'illicit', hosted: false, illicitApiUrl: 'https://api.test', codcityApiSecret: 'k'.repeat(24) },
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({ error: 'Not found' }) }),
    log: { error(message) { logs.push(String(message)); }, warn() {}, info() {} },
  });
  try {
    assert.match(logs.join('\n'), /AGE ROUTE MISSING/);
    const account = { verified: true, linkId: LINK, accountId: LINK, name: 'harbor' };
    const joined = await suite.beforeJoin(account);
    assert.equal(joined.ok, false);
    assert.equal(joined.body.reason, 'ban-unavailable');
    assert.deepEqual(await suite.contentBlock(account), { licensed: false, reason: 'banned' });
    assert.equal(logs.filter(line => line.includes('AGE ROUTE MISSING')).length, 1);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('adult age answers cache for five minutes and a denial expires quickly', async () => {
  let now = 1_700_000_000_000;
  let calls = 0;
  let adult = true;
  const age = createAgeCheck({
    gates: true,
    mode: 'illicit',
    setting: 'auto',
    now: () => now,
    log: quiet,
    client: {
      legacyReady: true,
      call: async ({ path }) => {
        if (String(path).endsWith('/probe')) return { ok: true, status: 200, data: {} };
        calls += 1;
        return { ok: true, status: 200, data: { adult, checked_at: '2023-11-14T22:13:20.000Z' } };
      },
    },
  });
  await age.probe();
  assert.equal((await age.check({ accountId: LINK })).ok, true);
  assert.equal((await age.check({ accountId: LINK })).ok, true);
  assert.equal(calls, 1);
  now += 5 * 60 * 1000;
  assert.equal((await age.check({ accountId: LINK })).source, 'fresh');
  assert.equal(calls, 2);
  adult = false;
  now += 5 * 60 * 1000;
  assert.equal((await age.check({ accountId: LINK })).ok, false);
  const deniedCalls = calls;
  now += 10_000;
  await age.check({ accountId: LINK });
  assert.equal(calls, deniedCalls);
  now += 30_000;
  await age.check({ accountId: LINK });
  assert.equal(calls, deniedCalls + 1);
});

test('group and member server scope stay inside the actor servers', async () => {
  const { suite, rootDir } = await suiteFor({
    CODCITY_DATABASE_URL: 'memory',
    CODCITY_AGE_CHECK: 'off',
    CODCITY_SESSION_SECRET: 's'.repeat(32),
  });
  try {
    const alphaId = '76561198000000003';
    const localId = '76561198000000004';
    await suite.store.addMember({ id: 'alpha-seat', account_id: alphaId, steamid64: alphaId, display_name: 'alpha', group_id: 'admin', server_scope: 'alpha', created_at: '2023-11-14T22:13:20Z' });
    await suite.store.addMember({ id: 'local-seat', account_id: localId, steamid64: localId, display_name: 'local', group_id: 'admin', server_scope: 'local', created_at: '2023-11-14T22:13:20Z' });
    assert.equal((await suite.access.describe({ name: 'alpha', steamId: alphaId, accountId: alphaId, platformVerified: true })).rank, 'player');
    const local = await suite.access.describe({ name: 'local', steamId: localId, accountId: localId, platformVerified: true });
    assert.equal(local.rank, 'admin');
    assert.deepEqual(local.servers, ['local']);
    const headers = {
      cookie: suite.session.setCookie({ steamId: localId, name: 'local' }).split(';')[0],
      origin: 'https://cod.test', host: 'cod.test', 'content-type': 'application/json',
    };
    const star = await call(suite, { method: 'POST', path: '/api/admin/groups', headers, body: JSON.stringify({ name: 'wide', rank: 'moderator', flags: 'k', immunity: 10, server: '*' }) });
    assert.equal(star.status, 403);
    const here = await call(suite, { method: 'POST', path: '/api/admin/groups', headers, body: JSON.stringify({ name: 'here', rank: 'moderator', flags: 'k', immunity: 10, server: 'local' }) });
    assert.equal(here.status, 200);
    const member = await call(suite, { method: 'POST', path: '/api/admin/members', headers, body: JSON.stringify({ groupId: here.json.id, steamId: '76561198000000005', name: 'seat', server: 'alpha' }) });
    assert.equal(member.status, 403);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('a kick is forwarded only when it lands, and a bad position is refused', async () => {
  const clock = clockAt(1_700_000_000_000);
  const forwarded = [];
  const { suite, rootDir } = await suiteFor({
    CODCITY_ADMIN_ACCOUNT_IDS: ADMIN,
    CODCITY_DATABASE_URL: 'memory',
    CODCITY_AGE_CHECK: 'off',
    CODCITY_SESSION_SECRET: 's'.repeat(32),
  }, {
    now: clock.now,
    getMatchAdmin: () => async command => { forwarded.push(command.action); return { ok: true }; },
  });
  try {
    const admin = await suite.access.describe({ name: 'envadmin', steamId: ADMIN, accountId: ADMIN, platformVerified: true });
    const missed = await suite.execute(admin, { line: 'kick nobody' });
    assert.equal(missed.ok, false);
    assert.deepEqual(forwarded, []);
    clock.advance(1000);
    await suite.attach(conn(), { name: 'guest', steamId: '76561198000000009', accountId: '76561198000000009', platformVerified: true });
    const kicked = await suite.execute(admin, { line: 'kick guest' });
    assert.equal(kicked.ok, true);
    assert.deepEqual(forwarded, ['kick']);
    const headers = { origin: 'https://cod.test', host: 'cod.test', 'content-type': 'application/json', cookie: suite.session.setCookie({ steamId: ADMIN, name: 'envadmin' }).split(';')[0] };
    const bad = await call(suite, { method: 'POST', path: '/api/admin/command', headers, body: JSON.stringify({ line: 'status', position: [1, 2, 'no'] }) });
    assert.equal(bad.status, 400);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('a failed role lookup refuses a punitive action', async () => {
  const clock = clockAt(1_700_000_000_000);
  const target = '123e4567-e89b-42d3-a456-426614174001';
  const { suite, rootDir } = await suiteFor({
    CODCITY_DATABASE_URL: 'memory',
    CODCITY_AGE_CHECK: 'off',
    CODCITY_ROOT_ADMIN_IDS: ADMIN,
    CODCITY_SESSION_SECRET: 's'.repeat(32),
  }, {
    now: clock.now,
    omerta: {
      accessRole: async id => {
        if (id === target) throw Error('role route down');
        return { allowed: true, role: 'admin' };
      },
    },
  });
  try {
    const admin = await suite.access.describe({ name: 'envadmin', steamId: ADMIN, accountId: ADMIN, platformVerified: true });
    assert.equal(admin.rank, 'owner');
    await suite.attach(conn(), { name: 'guest', steamId: '76561198000000009', accountId: target, platformVerified: true });
    const kick = await suite.execute(admin, { line: 'kick guest' });
    assert.equal(kick.ok, false);
    assert.match(kick.text, /could not be checked/);
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('Illicit PastPort uses the Omerta core uuid and stays unavailable without one', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const jwk = publicKey.export({ format: 'jwk' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const clientId = '11111111-1111-4111-8111-111111111111';
  const clientIllicit = '99999999-9999-4999-8999-999999999999';
  const core = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
  const env = {
    CODCITY_PROVIDER_PASTPORT: '1',
    CODCITY_PASTPORT_URL: 'https://pastport.example',
    CODCITY_PASTPORT_KEY_ID: 'cod-1',
    CODCITY_PASTPORT_KEY: pem,
    CODCITY_PASTPORT_CLIENT_ID: clientId,
    CODCITY_PASTPORT_VERIFY_KEYS: JSON.stringify({ 'past-1': { key: jwk.x, not_after: '2027-01-01T00:00:00.000Z' } }),
  };
  const account = { verified: true, linkId: LINK, name: 'harbor', illicitId: clientIllicit, illicit_id: LINK, pastportSubject: 'pps_AAAABBBBCCCCDDDDEEEEFF' };
  const blank = () => ({
    identity: { sessionShared: true },
    access: { status: 'verified', titles: { cod3: { status: 'verified', provider: 'xbox' } }, licensed: false, reason: 'ok' },
  });
  const down = async url => ({ ok: false, status: 503, redirected: false, headers: { get: () => '' }, text: async () => '', json: async () => ({ error: String(url) }) });

  const missing = await suiteFor(env, {
    config: { mode: 'illicit', illicitApiUrl: 'https://illicit.example' },
    fetchImpl: async url => { throw Error(`pastport ${url}`); },
    omerta: { eligibility: async () => ({ steamId: OWNER, linked: true }) },
  });
  try {
    const status = blank();
    await missing.suite.applyLicenses(status, account);
    assert.equal(status.access.titles.cod3.provider, 'xbox');
    assert.equal(status.providers.pastport.status, 'unavailable');
  } finally {
    await missing.suite.close();
    await rm(missing.rootDir, { recursive: true, force: true });
  }

  const clock = clockAt(1_700_000_000_000);
  let urls = [];
  let lookups = 0;
  let mapping = { illicitId: core, unavailable: false };
  const { suite, rootDir } = await suiteFor(env, {
    config: { mode: 'illicit', illicitApiUrl: 'https://illicit.example' },
    now: clock.now,
    fetchImpl: async url => { urls.push(String(url)); return down(url); },
    omerta: {
      eligibility: async () => ({ steamId: OWNER, linked: true }),
      illicitId: async () => { lookups += 1; return mapping; },
    },
  });
  try {
    assert.equal(suite.providers.pastport.enabled, true);
    const granted = blank();
    await suite.applyLicenses(granted, account);
    assert.equal(lookups, 1);
    assert.equal(urls.length, 1);
    const parsed = new URL(urls[0]);
    assert.equal(parsed.searchParams.get('illicit_id'), core);
    assert.equal(parsed.searchParams.get('subject'), null);
    assert.equal(parsed.searchParams.get('illicit_id') === LINK, false);
    assert.equal(parsed.searchParams.get('illicit_id') === clientIllicit, false);
    assert.equal(granted.access.titles.cod3.status, 'verified');
    await suite.access.describe({ name: 'harbor', steamId: OWNER, accountId: LINK, linkId: LINK, platformVerified: true });
    assert.equal(lookups, 1);
    await suite.applyLicenses(blank(), account);
    assert.equal(lookups, 1);
    mapping = { illicitId: null, unavailable: true };
    urls = [];
    clock.advance(61_000);
    const denied = blank();
    await suite.applyLicenses(denied, account);
    assert.equal(lookups, 2);
    assert.equal(urls.length, 0);
    assert.equal(denied.providers.pastport.status, 'unavailable');
    assert.equal(denied.access.reason, 'unavailable');
    assert.equal(denied.access.titles.cod3.provider, 'xbox');
  } finally {
    await suite.close();
    await rm(rootDir, { recursive: true, force: true });
  }
});
