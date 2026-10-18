import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminHttp } from '../runtime/admin/http.mjs';

function response() {
  return { status: 0, headers: {}, body: '', writeHead(status, headers) { this.status = status; this.headers = headers || {}; }, end(body) { this.body = body || ''; } };
}

test('Steam start uses CODCITY_PUBLIC_ORIGIN and ignores X-Forwarded-Host', async () => {
  const handle = createAdminHttp({
    rootDir: new URL('..', import.meta.url).pathname,
    session: { configured: true },
    publicOrigin: 'https://city.example',
  });
  const res = response();
  const request = { method: 'GET', headers: { host: 'city.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' } };
  assert.equal(await handle(request, res, new URL('http://city.example/api/auth/steam/start')), true);
  assert.equal(res.status, 302);
  const location = new URL(res.headers.Location);
  const returnTo = location.searchParams.get('openid.return_to');
  const state = new URL(returnTo).searchParams.get('state');
  assert.match(returnTo, /^https:\/\/city\.example\/api\/auth\/steam\/return\?state=/);
  assert.match(res.headers['Set-Cookie'], new RegExp(`codcity_steam_state=${state}`));
  assert.equal(location.searchParams.get('openid.realm'), 'https://city.example');
  assert.doesNotMatch(res.headers.Location, /evil\.example/);
  const missing = response();
  assert.equal(await handle(request, missing, new URL(`https://city.example/api/auth/steam/return?state=${state}`)), true);
  assert.equal(missing.status, 403);
  const returned = response();
  const back = new URL('https://city.example/api/auth/steam/return');
  back.searchParams.set('state', state);
  back.searchParams.set('openid.return_to', 'https://evil.example/api/auth/steam/return');
  const forged = { method: 'GET', headers: { ...request.headers, cookie: `codcity_steam_state=${state}` } };
  assert.equal(await handle(forged, returned, back), true);
  assert.equal(returned.status, 400);
});

test('Steam start names only the session secret', async () => {
  const handle = createAdminHttp({ rootDir: '/', session: { configured: false }, publicOrigin: 'https://city.example' });
  const res = response();
  await handle({ method: 'GET', headers: {} }, res, new URL('http://city.example/api/auth/steam/start'));
  assert.equal(res.status, 503);
  assert.match(res.body, /CODCITY_SESSION_SECRET/);
  assert.doesNotMatch(res.body, /CODCITY_API_SECRET/);
});
