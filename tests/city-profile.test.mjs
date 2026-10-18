import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProfile, rankForXP, saveProfile, readProfile, PROFILE_KEY } from '../web/profile.mjs';
import { inspectLocalDisc, recognizeDiscHeader } from '../web/disc-check.mjs';
import { clockValues, clockMarkup } from '../web/clock.mjs';
import { icon } from '../web/icons.mjs';

test('profile sanitizes stale saves and class/weapon selections, persists selections but never ROM bytes', () => {
  const corrupted = normalizeProfile({ name: '\u0000Player\n', xp: -1, selectedClass: 99, stats: { kills: NaN }, classes: [{ name: 'Z'.repeat(50), primary: 'not-a-weapon', secondary: 'ray_gun_zm' }], discs: [{ source: 'SC7E52', status: 'recognized-header', bytes: [99] }, { source: 'UNKNOWN', status: 'recognized-header' }] });
  assert.equal(corrupted.name, 'Player'); assert.equal(corrupted.xp, 0); assert.equal(corrupted.stats.kills, 0);
  assert.equal(corrupted.classes.length, 5); assert.equal(corrupted.classes[0].name.length, 24);
  assert.equal(corrupted.classes[0].primary, 'mp5k_zm'); assert.equal(corrupted.classes[0].secondary, 'ray_gun_zm'); assert.equal(corrupted.selectedClass, 0);
  assert.deepEqual(corrupted.discs, [{ source: 'SC7E52', status: 'recognized-header' }]);
  const data = new Map(), storage = { setItem: (key, value) => data.set(key, value), getItem: key => data.get(key) };
  assert.deepEqual(saveProfile(storage, corrupted), readProfile(storage));
  assert.ok(data.has(PROFILE_KEY)); assert.doesNotMatch(data.get(PROFILE_KEY), /bytes|ownership|fileName/);
  assert.equal(readProfile({ getItem() { throw new Error('blocked'); } }).name, 'Player');
});

test('level starts at one and is based on earned XP, with a capped level and bounded progress', () => {
  assert.equal(rankForXP(0).level, 1); assert.equal(rankForXP(500).level, 1); assert.equal(rankForXP(1000).level, 2);
  assert.equal(rankForXP(2000).level, 2); assert.equal(rankForXP(2250).level, 3);
  assert.equal(rankForXP(160999).level, 39); assert.equal(rankForXP(161000).level, 40);
  assert.equal(rankForXP(1e9).level, 40); assert.equal(rankForXP(1e9).next, null);
  assert.ok(rankForXP(1700).progress < 1); assert.equal(rankForXP(NaN).xp, 0);
});

function rvz() { const bytes = new Uint8Array(256); bytes.set(new TextEncoder().encode('RVZ')); bytes[3] = 1; bytes.set(new TextEncoder().encode('SC7E52'), 0x58); return bytes; }
test('local RVZ/ISO identification reads bytes instead of filename and makes no ownership claim', async () => {
  const bytes = rvz(); assert.equal(recognizeDiscHeader(bytes).source, 'SC7E52');
  const iso = new Uint8Array(256); iso.set(new TextEncoder().encode('SM8E52')); new DataView(iso.buffer).setUint32(0x18, 0x5d1c9ea3);
  assert.equal(recognizeDiscHeader(iso).container, 'iso');
  const file = new Blob([bytes]);
  assert.deepEqual(await inspectLocalDisc(file), { source: 'SC7E52', title: 'CoD: Black Ops', container: 'rvz', status: 'recognized-header' });
  await assert.rejects(inspectLocalDisc(new Blob([new Uint8Array(256)])), /supported RVZ/);
  bytes[3] = 9; assert.throws(() => recognizeDiscHeader(bytes), /Unrecognised/);
  assert.throws(() => recognizeDiscHeader(new Uint8Array(10)), /truncated/);
});

test('ZIP disc recognition uses the parsed source field and rejects title updates and encrypted archives', async () => {
  const name = new TextEncoder().encode('disc.rvz'), bytes = new Uint8Array(30 + name.length + 256), view = new DataView(bytes.buffer);
  view.setUint32(0, 0x04034b50, true); view.setUint16(26, name.length, true); bytes.set(name, 30); bytes.set(rvz(), 30 + name.length);
  const result = await inspectLocalDisc(new Blob([bytes])); assert.equal(result.source, 'SC7E52'); assert.equal(result.container, 'zip');
  view.setUint16(6, 1, true); await assert.rejects(inspectLocalDisc(new Blob([bytes])), /Encrypted/);
  view.setUint16(6, 0, true); bytes.set(new TextEncoder().encode('disc.wad'), 30); await assert.rejects(inspectLocalDisc(new Blob([bytes])), /supported disc/);
});

test('clock displays all six digits and date with seconds; icons contain no text or third-party logos', () => {
  const date = new Date(2026, 9, 3, 19, 4, 9), values = clockValues(date);
  assert.equal(values.time, '19:04:09'); assert.equal(values.date, 'Saturday, October 3rd, 2026');
  const markup = clockMarkup(values.time); assert.equal((markup.match(/class="clock-digit"/g) ?? []).length, 6);
  assert.equal((markup.match(/class="clock-colon"/g) ?? []).length, 2); assert.throws(() => clockMarkup('7:99'));
  for (const name of ['multiplayer', 'zombies', 'survival', 'coop', 'sd', 'cloud', 'settings']) { assert.doesNotMatch(icon(name), /<text|Cheap|CoD|Wii/); assert.match(icon(name), /aria-hidden="true"/); }
  assert.throws(() => icon('unknown'));
});
