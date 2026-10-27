import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptPlayerLook, rememberLook, resetLooks, seedLooks, wornLook, bindLook, noteLookChanged } from '../web/game/look-sync.mjs';
import { createClientCvars } from '../web/game/client-cvars.mjs';
import { readCustomization } from '../web/customization.mjs';

test('player_info accepts a 24-bit tone and a known head, and rejects extras', () => {
  assert.deepEqual(acceptPlayerLook({ type: 'player_info', st: 13029762, hd: 'c_ger_richtofen_head' }), { st: 13029762, hd: 'c_ger_richtofen_head' });
  assert.deepEqual(acceptPlayerLook({ st: null, hd: 'outfit' }), { st: null, hd: 'outfit' });
  assert.deepEqual(acceptPlayerLook({}), { st: null, hd: 'outfit' });
  assert.equal(acceptPlayerLook({ st: 0, hd: 'c_jap_takeo_fb' }).st, 0);
  assert.equal(acceptPlayerLook({ st: 0x1000000, hd: 'outfit' }), null);
  assert.equal(acceptPlayerLook({ st: 1.5, hd: 'outfit' }), null);
  assert.equal(acceptPlayerLook({ st: 'red', hd: 'outfit' }), null);
  assert.equal(acceptPlayerLook({ st: 1, hd: '<script>' }), null);
  assert.equal(acceptPlayerLook({ st: 1, hd: 'c_ger_richtofen_head', xp: 5 }), null);
  assert.equal(acceptPlayerLook({ hd: 'viewhands_usmc' }), null);
});

test('a remote look overrides skin and a retail head, and outfit keeps a cosmetic head', () => {
  resetLooks();
  rememberLook('remote', { st: 0x8d5524, hd: 'c_usa_dempsey_fb' });
  assert.deepEqual(wornLook('remote', { head: 'hat-antlers', skinTone: null }), { head: 'c_usa_dempsey_fb', skinTone: '#8d5524' });
  rememberLook('remote', { st: null, hd: 'outfit' });
  assert.deepEqual(wornLook('remote', { head: 'hat-antlers' }), { head: 'hat-antlers', skinTone: null });
  noteLookChanged({ skinTone: '#4a3124', head: 'c_rus_nikolai_fb' });
  assert.deepEqual(wornLook('local', { head: 'outfit', skinTone: null }), { head: 'c_rus_nikolai_fb', skinTone: '#4a3124' });
  resetLooks();
  assert.deepEqual(wornLook('local', { head: 'outfit', skinTone: '#112233' }), { head: 'outfit', skinTone: '#112233' });
});

test('join seeding and publish send compact fields only when they change', () => {
  resetLooks();
  seedLooks([{ id: 'a', st: 1, hd: 'c_ger_zombie_head1' }, { id: 'me', you: true, st: 2, hd: 'c_jap_takeo_fb' }]);
  assert.equal(wornLook('a', {}).head, 'c_ger_zombie_head1');
  assert.equal(wornLook('me', { head: 'outfit' }).head, 'outfit');
  const bag = new Map();
  const storage = { setItem: (key, value) => bag.set(key, value), getItem: key => bag.get(key) ?? null };
  const sent = [];
  bindLook(storage, message => sent.push(message));
  const cvars = createClientCvars(storage);
  cvars.exec('cl_skintone #c68642');
  cvars.exec('cl_head c_ger_richtofen_head');
  assert.equal(readCustomization(storage).skinTone, '#c68642');
  assert.equal(readCustomization(storage).head, 'c_ger_richtofen_head');
  assert.deepEqual(sent.at(-1), { type: 'player_info', st: 0xc68642, hd: 'c_ger_richtofen_head' });
  const count = sent.length;
  cvars.exec('fov 70');
  assert.equal(sent.length, count);
  cvars.exec('cl_skintone default');
  assert.equal(sent.at(-1).st, null);
  assert.equal(readCustomization(storage).skinTone, null);
  cvars.exec('cl_head nope');
  assert.equal(cvars.get('cl_head'), 'c_ger_richtofen_head');
  cvars.exec('cl_head outfit');
  assert.equal(readCustomization(storage).head, 'outfit');
  resetLooks();
});
