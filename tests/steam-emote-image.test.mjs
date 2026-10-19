import test from 'node:test';
import assert from 'node:assert/strict';
import { steamEmoteProxyPath, steamImageRoute, loadSteamImage } from '../web/game/steam-emote-image.mjs';

test('Steam emote image proxy accepts only fixed public economy paths', () => {
  assert.equal(steamEmoteProxyPath('https://community.cloudflare.steamstatic.com/economy/emoticon/0'), '/api/steam-image/economy/emoticon/0');
  assert.equal(steamEmoteProxyPath('https://community.cloudflare.steamstatic.com/economy/image/abcDEF_123/32fx32f'), '/api/steam-image/economy/image/abcDEF_123/32fx32f');
  assert.equal(steamImageRoute('/api/steam-image/economy/emoticon/0'), 'https://steamcommunity-a.akamaihd.net/economy/emoticon/0');
  for (const url of ['https://evil.example/economy/emoticon/0', 'http://community.cloudflare.steamstatic.com/economy/emoticon/0', 'https://community.cloudflare.steamstatic.com/economy/emoticon/../bad', 'https://community.cloudflare.steamstatic.com/economy/emoticon/0?redirect=1']) assert.equal(steamEmoteProxyPath(url), '');
  for (const route of ['/api/steam-image/economy/image/../../api', '/api/steam-image/other/0', '/api/steam-image/economy/emoticon/a%2Fb']) assert.equal(steamImageRoute(route), '');
});

test('Steam image fetch rejects redirects, non-images and oversized responses', async () => {
  const png = Buffer.from([137,80,78,71]);
  assert.deepEqual((await loadSteamImage('https://example.invalid/image', async (_, options) => {
    assert.equal(options.redirect, 'manual');
    return new Response(png, { headers: { 'content-type': 'image/png' } });
  })).body, png);
  await assert.rejects(loadSteamImage('https://example.invalid/image', async () => new Response('', { status: 302, headers: { location: 'https://evil.example/' } })));
  await assert.rejects(loadSteamImage('https://example.invalid/image', async () => new Response('no', { headers: { 'content-type': 'text/html' } })));
  await assert.rejects(loadSteamImage('https://example.invalid/image', async () => new Response('x'.repeat(256 * 1024 + 1), { headers: { 'content-type': 'image/png' } })));
});
