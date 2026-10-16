import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createOmertaIntegration } from '../runtime/omerta-integration.mjs';

const secret = 'test-only-codcity-onboarding-shared-key';
const token = 't'.repeat(43), session = 's'.repeat(43), linkId = '123e4567-e89b-42d3-a456-426614174000';
const response = data => ({ ok: true, status: 200, json: async () => data });

test('preferred provider starts a browser-bound, secure same-site cookie', () => {
  const api = createOmertaIntegration({ origin: 'https://api.test', apiKey: secret });
  const started = api.beginSignIn('xbox'), url = new URL(started.url);
  assert.equal(url.origin, 'https://api.test'); assert.equal(url.pathname, '/auth/codcity');
  assert.equal(url.searchParams.get('provider'), 'xbox');
  assert.match(started.cookie, /HttpOnly; Secure; SameSite=Lax; Max-Age=900/);
  assert.ok(started.cookie.includes(url.searchParams.get('clientState')));
  assert.throws(() => api.beginSignIn('psn'), { statusCode: 400 });
});

test('claim requires the browser nonce and keeps upstream secrets server-side', async () => {
  let called = false;
  const api = createOmertaIntegration({ origin: 'https://api.test', apiKey: secret, fetchImpl: async (url, options) => {
    called = true; const body = JSON.parse(options.body);
    assert.equal(body.token, token); assert.equal(body.clientState, 'n'.repeat(43));
    return response({ session, profile: { provider: 'xbox', name: 'Gamer', step: 'register' } });
  } });
  await assert.rejects(api.claimOnboarding(token, { headers: {} }), { statusCode: 401 });
  assert.equal(called, false);
  const claimed = await api.claimOnboarding(token, { headers: { cookie: 'codcity_auth_nonce=' + 'n'.repeat(43) } });
  assert.equal(claimed.session, session); assert.match(api.pendingCookies(session)[0], /HttpOnly; Secure/);
  assert.equal(api.pendingFromRequest({ headers: { cookie: 'codcity_onboarding=' + session } }), session);
});

test('apex and www share only explicitly configured temporary cookies; clearing uses the same scope', () => {
  const api = createOmertaIntegration({ origin: 'https://api.test', apiKey: secret, authCookieDomain: 'cod.city' });
  assert.match(api.beginSignIn('steam').cookie, /; Domain=cod.city$/);
  for (const cookie of [...api.pendingCookies(session), ...api.clearPendingCookies()]) assert.match(cookie, /; Domain=cod.city$/);
  assert.doesNotMatch(api.setCookie({ linkId, name: 'Player' }), /Domain=/);
  for (const domain of ['https://cod.city', 'cod.city; Secure', 'cod.city/path']) assert.throws(() => createOmertaIntegration({ origin: 'https://api.test', apiKey: secret, authCookieDomain: domain }), /bare domain/);
});

test('onboarding challenge cannot create a game session until 2FA and ticket exchange succeed', async () => {
  let factor = true, count = 0;
  const api = createOmertaIntegration({ origin: 'https://api.test', apiKey: secret, fetchImpl: async (url, options) => {
    count++;
    if (url.endsWith('/complete')) {
      assert.equal(JSON.parse(options.body).token, session);
      return response(factor ? { requiresTwoFactor: true } : { success: true, url: 'https://cod.city/#omerta_ticket=' + token });
    }
    assert.ok(url.endsWith('/ticket/redeem'));
    return response({ success: true, link_id: linkId, identity: { name: 'Gamer' } });
  } });
  assert.deepEqual(await api.completeOnboarding(session, { mode: 'login' }), { requiresTwoFactor: true });
  assert.equal(count, 1); factor = false;
  const linked = await api.completeOnboarding(session, { mode: 'login', code: '123456' });
  assert.equal(linked.account.linkId, linkId); assert.equal(count, 3);
});

test('settings link URLs cannot redirect to a different host or another provider', async () => {
  for (const url of ['https://evil.test/auth/steam', 'javascript:alert(1)', 'https://api.test/auth/xbox', 'https://api.test@evil.test/auth/steam']) {
    const api = createOmertaIntegration({ origin: 'https://api.test', apiKey: secret, fetchImpl: async () => response({ url }) });
    await assert.rejects(api.linkConnection({ linkId }, 'steam'), { statusCode: 502 });
  }
});

test('real HTTP routes enforce origin, hide proof tokens, preserve 2FA and set game cookie', async t => {
  const upstreamCalls = [];
  let developer = false;
  const upstream = createServer(async (req, res) => {
    const chunks = []; for await (const part of req) chunks.push(part);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    upstreamCalls.push({ path: req.url, body });
    let data = {};
    if (req.url === '/api/auth/config') data = { providers: { steam: { enabled: true }, xbox: { enabled: true } } };
    if (req.url.endsWith('/onboarding/claim')) data = { session, profile: { provider: 'xbox', name: 'Gamer', step: 'register' } };
    if (req.url.endsWith('/onboarding/complete')) data = body.code ? { success: true, url: 'https://cod.city/#omerta_ticket=' + token } : { requiresTwoFactor: true };
    if (req.url.endsWith('/ticket/redeem')) data = { success: true, link_id: linkId, identity: { name: 'Gamer' } };
    if (req.url.startsWith('/api/integrations/codcity/developer/')) data = { schema: 1, enabled: developer,
      scope: 'codcity-developer', allItems: developer, expiresAt: developer ? Date.now() + 60000 : 0 };
    if (req.url.startsWith('/api/integrations/codcity/licenses/')) {
      assert.equal(req.headers['x-codcity-key'], secret);
      const checkedAt = Date.now(), expiresAt = checkedAt + 90000;
      data = { schema: 1, configured: true, status: 'checked', provider: 'xbox', checkedAt, expiresAt,
        titles: Object.fromEntries(['cod3', 'cod4', 'waw', 'black-ops', 'mw3'].map(title => [title, { status: 'verified', provider: 'xbox', expiresAt }])) };
    }
    if (req.url.endsWith('/xbox-licenses/connect')) data = { url: `http://127.0.0.1:${upstream.address().port}/auth/codcity/xbox-licenses?ticket=${'l'.repeat(43)}` };
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data));
  }).listen(0, '127.0.0.1');
  await once(upstream, 'listening'); t.after(() => { upstream.closeAllConnections(); upstream.close(); });
  const child = spawn(process.execPath, ['server.mjs', '--port', '0'], { cwd: new URL('../', import.meta.url), env: {
    ...process.env, PORT: '', HOST: '127.0.0.1', ILLICIT_API_URL: `http://127.0.0.1:${upstream.address().port}`, CODCITY_API_SECRET: secret,
    CODCITY_MATCH_SERVICE: '', CODCITY_MATCH_URL: '',
    CODCITY_ASSET_CDN_ORIGIN: 'https://assets.test', CODCITY_ASSET_RELEASE: 'test-release', BUNNY_TOKEN_AUTH_KEY: 'test-only-asset-key',
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Server did not start')), 10000);
    let output = '';
    child.stdout.on('data', part => { output += part; const m = output.match(/server: (http:\/\/[^\s]+)/); if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); } });
    child.on('exit', code => { clearTimeout(timer); reject(Error('Server exited ' + code)); });
  });
  const send = (path, body, cookie = '', caller = origin) => fetch(origin + '/api/account/' + path, { method: 'POST', headers: { Origin: caller, 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });
  assert.equal((await send('signin', { provider: 'xbox' }, '', 'https://evil.test')).status, 403);
  const started = await send('signin', { provider: 'xbox' }); assert.equal(started.status, 200);
  const nonceCookie = started.headers.getSetCookie().find(c => c.startsWith('codcity_auth_nonce=')).split(';')[0];
  assert.match((await started.json()).url, /clientState=/);
  const claim = await send('onboarding/claim', { ticket: token }, nonceCookie);
  assert.equal(claim.status, 200);
  const claimBody = await claim.json(); assert.deepEqual(Object.keys(claimBody), ['profile']);
  assert.doesNotMatch(JSON.stringify(claimBody), new RegExp(session));
  const pendingCookie = claim.headers.getSetCookie().find(c => c.startsWith('codcity_onboarding=')).split(';')[0];
  const challenge = await send('onboarding', { mode: 'login', email: 'test@example.test', password: 'valid-password' }, pendingCookie);
  assert.deepEqual(await challenge.json(), { requiresTwoFactor: true }); assert.equal(challenge.headers.get('set-cookie'), null);
  const done = await send('onboarding', { mode: 'login', code: '123456' }, pendingCookie);
  assert.deepEqual(await done.json(), { signedIn: true }); assert.ok(done.headers.getSetCookie().some(c => /^codcity_session=.+HttpOnly/.test(c)));
  assert.equal(upstreamCalls.filter(c => c.path.endsWith('/ticket/redeem')).length, 1);
  const gameCookie = done.headers.getSetCookie().find(c => c.startsWith('codcity_session=')).split(';')[0];
  assert.equal((await fetch(origin + '/api/account/licenses')).status, 401);
  assert.equal((await send('licenses', {}, gameCookie, 'https://evil.test')).status, 403);
  const checked = await fetch(origin + '/api/account/licenses', { headers: { Cookie: gameCookie } });
  assert.equal((await checked.json()).status, 'checked');
  const status = await fetch(origin + '/api/access/status', { headers: { Cookie: gameCookie } });
  assert.equal((await status.json()).access.status, 'verified');
  const manifest = await fetch(origin + '/api/playable-pack/manifest', { redirect: 'manual', headers: { Cookie: gameCookie } });
  assert.equal(manifest.status, 403, 'license verification alone never grants hosted asset distribution permission');
  assert.equal(manifest.headers.get('location'), null);
  developer = true;
  const devStatus = await (await fetch(origin + '/api/access/status', { headers: { Cookie: gameCookie } })).json();
  assert.equal(devStatus.access.status, 'developer'); assert.deepEqual(devStatus.access.titles, {});
  const devManifest = await fetch(origin + '/api/playable-pack/manifest', { redirect: 'manual', headers: { Cookie: gameCookie } });
  assert.equal(devManifest.status, 302); assert.match(devManifest.headers.get('location'), /^https:\/\/assets.test\//);
  assert.equal((await fetch(origin + '/api/playable-pack/manifest', { redirect: 'manual' })).status, 403);
  developer = false;
  assert.equal((await fetch(origin + '/api/playable-pack/manifest', { redirect: 'manual', headers: { Cookie: gameCookie } })).status, 403);
  assert.match((await (await send('licenses', {}, gameCookie)).json()).url, /\/auth\/codcity\/xbox-licenses\?ticket=/);
});
