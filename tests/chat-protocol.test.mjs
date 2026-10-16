import test from 'node:test';
import assert from 'node:assert/strict';
import { emoteLibrary, chatParts, ownedTokens, B1_EMOTE_ICON_URL } from '../web/game/chat-protocol.mjs';

// Rows exactly as Omerta's /api/integrations/codcity/emotes returns them.
const STEAM_IMAGE = 'https://community.cloudflare.steamstatic.com/economy/image/IzMF03bi9WpSBq-S-ekoE33L-iLqGFHVaU25ZzQNQcXdB2ozio1RrlIWFK3UfvVjxsuHrkdNhk1vAFe-O7f8_3b6bnJjUPjOQRNvNi6Ad6TUh_vMDoNM8rgqUgEIFmm14E70nK7f-HXx0tWyWPUPDsWnbeaewdQfgIGOcH4nt9UjN3fKK2cpHUA';
const TELEGRAM = 'https://omerta.chat/api/emotes/telegram/' + 'a'.repeat(32);
const omertaRows = [
  { name: 'steamhappy', code: ':steamhappy:', count: 1, iconUrl: 'https://community.cloudflare.steamstatic.com/economy/emoticon/steamhappy', provider: 'steam', source: 'steam-standard', entitlement: 'steam_connection', default: false },
  { name: 'csgocross', code: ':csgocross:', count: 2, iconUrl: STEAM_IMAGE, marketHashName: ':csgocross:', provider: 'steam', gameName: 'Counter-Strike 2', gameId: 730, source: 'inventory' },
  { name: 'b1', code: ':B1:', count: 3, iconUrl: B1_EMOTE_ICON_URL, provider: 'steam' },
  { name: 'kappa', code: ':kappa:', count: 1, iconUrl: 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0', provider: 'twitch', source: 'subscription' },
  { name: 'kickpog', code: ':kickpog:', count: 1, iconUrl: 'https://files.kick.com/emotes/37226/fullsize', provider: 'kick' },
  { name: 'blob', code: ':blob:', count: 1, iconUrl: 'https://cdn.discordapp.com/emojis/123456789012345678.webp', provider: 'discord' },
  { name: 'sticker', code: ':sticker:', count: 1, iconUrl: TELEGRAM, provider: 'telegram' },
  { name: 'gone', code: ':gone:', count: 0, iconUrl: 'https://community.cloudflare.steamstatic.com/economy/emoticon/gone', provider: 'steam' },
  { name: 'evil', code: ':evil:', count: 1, iconUrl: 'https://evil.example/x.png', provider: 'twitch' },
];

test('every provider Omerta chat shows survives the trip to Cod.City', () => {
  const library = emoteLibrary(omertaRows, { apiOrigin: 'https://omerta.chat' });
  assert.deepEqual(library.map(e => e.name), ['steamhappy', 'csgocross', 'b1', 'kappa', 'kickpog', 'blob', 'sticker'], 'count 0 and foreign hosts are dropped');
  assert.deepEqual(library.map(e => e.url), omertaRows.slice(0, 7).map(r => r.iconUrl), 'the image Omerta resolved is the image Cod.City draws');
  assert.equal(library.find(e => e.name === 'b1').code, ':B1:');
  assert.deepEqual(library.map(e => e.provider), ['steam', 'steam', 'steam', 'twitch', 'kick', 'discord', 'telegram']);
});

test('Telegram stickers must come from the configured Omerta origin on the server; the browser trusts the relayed entry', () => {
  const row = omertaRows.find(r => r.provider === 'telegram');
  assert.equal(emoteLibrary([row], { apiOrigin: 'https://other.example' }).length, 0);
  assert.equal(emoteLibrary([row]).length, 1);
});

test('a relayed message draws exactly the emotes the server approved, in place', () => {
  const library = emoteLibrary(omertaRows, { apiOrigin: 'https://omerta.chat' });
  const text = 'gg :csgocross: :kappa: :B1: :gone: :unknown:';
  const relayed = ownedTokens(text, library);
  assert.deepEqual(relayed.map(e => e.name), ['csgocross', 'kappa', 'b1']);
  const parts = chatParts(text, relayed);
  assert.deepEqual(parts.map(p => typeof p === 'string' ? p : `<${p.name}>`), ['gg ', '<csgocross>', ' ', '<kappa>', ' ', '<b1>', ' :gone: :unknown:']);
  assert.equal(parts[1].url, STEAM_IMAGE); assert.equal(parts[1].token, ':csgocross:'); assert.equal(parts[5].url, B1_EMOTE_ICON_URL);
});
