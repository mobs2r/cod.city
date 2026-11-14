import test from 'node:test';
import assert from 'node:assert/strict';
import { createSocialMemory } from '../runtime/social-memory.mjs';
import { rememberMatch, readSocial, writeSocial, addFriend } from '../web/social/local.mjs';
import { emblemArtFromBytes } from '../web/social/emblem-art.mjs';
import { setEmblemHidden, shouldRenderPlayerEmblem } from '../web/social/emblem-gate.mjs';
import { handleConsoleCommand } from '../web/game/console-commands.mjs';
import { createPublicId } from '../web/social/text.mjs';

function memoryStorage() {
  const bag = new Map();
  return { getItem: key => bag.get(key) ?? null, setItem: (key, value) => bag.set(key, value) };
}

test('profiles stay private until shared, and platform ids are refused', () => {
  let now = 1_000_000;
  const social = createSocialMemory({ now: () => now });
  const id = createPublicId();
  const other = createPublicId();
  assert.equal(social.handle({ method: 'POST', path: '/api/social/register', body: { publicId: id, steamId: '7656119' }, ip: '1' }).status, 400);
  const registered = social.handle({ method: 'POST', path: '/api/social/register', body: { publicId: id, name: 'Ada' }, ip: '1' });
  assert.equal(registered.status, 200);
  const token = registered.body.token;
  assert.equal(social.handle({ method: 'GET', path: '/api/social/profile/' + id, search: new URLSearchParams(), ip: '1' }).status, 404);
  const hidden = social.handle({ method: 'POST', path: '/api/social/profile', body: { token, share: true, name: 'Ada', bio: 'hello', steam: 'nope' }, ip: '1' });
  assert.equal(hidden.status, 400);
  assert.equal(social.handle({ method: 'POST', path: '/api/social/profile', body: { token, share: true, name: 'Ada', bio: 'hello' }, ip: '1' }).status, 200);
  const shown = social.handle({ method: 'GET', path: '/api/social/profile/' + id, search: new URLSearchParams(), ip: '1' });
  assert.equal(shown.body.profile.bio, 'hello');
  assert.equal(shown.body.profile.account_id, undefined);
  const guest = social.handle({ method: 'POST', path: '/api/social/register', body: { publicId: other, name: 'Bea' }, ip: '2' });
  const comment = social.handle({ method: 'POST', path: '/api/social/comment', body: { token: guest.body.token, subject: id, body: 'good game' }, ip: '2' });
  assert.equal(comment.status, 200);
  assert.equal(comment.body.comment.source, 'cod.city');
  assert.equal(social.handle({ method: 'POST', path: '/api/social/comment', body: { token, subject: id, body: 'me' }, ip: '1' }).status, 400);
  assert.equal(social.handle({ method: 'POST', path: '/api/social/comment/delete', body: { token, id: comment.body.comment.id }, ip: '1' }).status, 200);
  const seat = social.handle({ method: 'POST', path: '/api/social/encounter', body: { token, matchId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', seatId: 'seat-1', team: 'a' }, ip: '1' });
  assert.equal(seat.status, 200);
  social.handle({ method: 'POST', path: '/api/social/presence', body: { token: guest.body.token, on: true }, ip: '2' });
  const stolen = social.handle({ method: 'POST', path: '/api/social/encounter', body: { token: guest.body.token, matchId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', seatId: 'seat-1' }, ip: '2' });
  assert.equal(stolen.status, 409);
});

test('recent players skip bots and pick up a public id for the same name', () => {
  const storage = memoryStorage();
  const count = rememberMatch(storage, {
    youId: 'you',
    map: 'Nuketown',
    mode: 'tdm',
    at: 50,
    players: [
      { id: 'you', you: true, name: 'Ada', team: 'a' },
      { id: 'bot-1', bot: true, name: 'Bot', team: 'b' },
      { id: 'seat-2', name: 'Bea', team: 'b' },
    ],
  });
  assert.equal(count, 1);
  assert.equal(readSocial(storage).recent[0].side, 'against');
  assert.equal(readSocial(storage).recent[0].publicId, '');
  const id = createPublicId();
  rememberMatch(storage, {
    youId: 'you', map: 'Array', mode: 'ffa', at: 80,
    players: [{ id: 'you', you: true, name: 'Ada' }, { id: 'seat-2', name: 'Bea', publicId: id }],
  });
  assert.equal(readSocial(storage).recent.length, 1);
  assert.equal(readSocial(storage).recent[0].publicId, id);
  assert.equal(readSocial(storage).recent[0].map, 'Array');
  assert.equal(addFriend(storage, { publicId: id, name: 'Bea' }).ok, true);
  assert.equal(addFriend(storage, { name: 'Bea' }).ok, false);
  const pending = memoryStorage();
  rememberMatch(pending, {
    youId: 'you', map: 'Nuketown', mode: 'tdm', at: 10,
    players: [{ id: 'you', you: true, name: 'Ada', team: 'a' }, { id: 'seat-9', name: 'Bea', team: 'b' }, { id: 'seat-8', name: 'Bea', team: 'b' }],
  });
  assert.equal(addFriend(pending, { seat: 'seat-9', name: 'Bea' }).linked, false);
  const linked = createPublicId();
  const other = createPublicId();
  rememberMatch(pending, {
    youId: 'you', map: 'Array', mode: 'tdm', at: 20,
    players: [
      { id: 'you', you: true, name: 'Ada', team: 'a' },
      { id: 'seat-9', name: 'Bea', team: 'b', publicId: linked },
      { id: 'seat-8', name: 'Bea', team: 'a', publicId: other },
    ],
  });
  const friends = readSocial(pending).friends;
  assert.equal(friends.length, 1);
  assert.equal(friends[0].publicId, linked);
  assert.equal(friends[0].seat, 'seat-9');
  assert.equal(readSocial(pending).recent.filter(row => row.name === 'Bea').length, 2);
  writeSocial(storage, { shareProfile: false, sharePresence: false });
  assert.equal(readSocial(storage).shareProfile, false);
});

test('emblem uploads are accepted from bytes, and a personal mute hides that emblem', () => {
  const png = Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 13, 73, 72, 68, 82,
    0, 0, 0, 1, 0, 0, 0, 1,
  ]);
  const art = emblemArtFromBytes(png);
  assert.match(art, /^data:image\/png;base64,/);
  assert.equal(emblemArtFromBytes(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9])), '');
  setEmblemHidden(player => player.name === 'Bea');
  assert.equal(shouldRenderPlayerEmblem({ name: 'Bea', you: false }), false);
  assert.equal(shouldRenderPlayerEmblem({ name: 'Bea', you: true }), true);
  assert.equal(shouldRenderPlayerEmblem({ name: 'Ada', you: false }), true);
  const muted = handleConsoleCommand({}, 'mute Bea');
  assert.match(muted.lines[0].text, /muted/);
  const cleared = handleConsoleCommand({}, 'unmute Bea');
  assert.match(cleared.lines[0].text, /audible/);
});
