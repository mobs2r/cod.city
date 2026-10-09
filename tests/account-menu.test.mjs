import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { retroSignInMarkup } from '../web/retro-signin.mjs';
import { hasVerifiedAccount, hasGameAccess, accountUiAccessible, REQUIRED_TITLES } from '../web/access-policy.mjs';
import { normalizeProfile, saveProfile, readProfile, PROFILE_KEY } from '../web/profile.mjs';
import { createMatchConfig } from '../web/game/session.mjs';

const web = new URL('../web/', import.meta.url);
const text = path => readFile(new URL(path, web), 'utf8');
const [app, html, ...styles] = await Promise.all(['app.mjs', 'index.html', 'styles.css', 'channels.css', 'city.css', 'menu-polish.css'].map(text));
const css = styles.join('\n');
const steamSHA = '9720a2b19519e0d51f44f91d7dd0cd57ccee7347efe38f5815acc6d984f79a8b';

test('the Steam sign-in mark is the exact unmodified first-party transparent vector', async () => {
  const bytes = await readFile(new URL('assets/signin/steam-valve-official-wordmark.svg', web));
  const source = bytes.toString('utf8');
  const provenance = JSON.parse(await text('assets/signin/steam-valve-official.json'));
  const entry = provenance.entries.find(item => item.id === 'steam-valve-official-wordmark');
  assert.ok(entry);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), steamSHA);
  assert.equal(entry.sha256, steamSHA);
  assert.equal(entry.bytes, bytes.length);
  assert.equal(entry.url, 'https://cdn.fastly.steamstatic.com/store//about/logo_steam.svg');
  assert.equal(entry.source, 'https://store.steampowered.com/about/');
  assert.deepEqual(entry.viewBox, [0, 0, 278, 84]);
  assert.equal(entry.transparentBackground, true);
  assert.match(provenance.processing, /Unmodified downloads/);
  assert.match(entry.usage, /trademark/);
  assert.match(source, /<svg\b[^>]*viewBox="0 0 278 84"/);
  assert.equal((source.match(/<path\b/g) ?? []).length, 9);
  assert.doesNotMatch(source, /<image\b|<rect\b|<foreignObject\b|<script\b|data:image|\bhref\s*=/i);
  assert.doesNotMatch(source, /(?:^|[;{])\s*background(?:-color)?\s*:/im);
  const markup = retroSignInMarkup();
  assert.match(markup, /src="\/web\/assets\/signin\/steam-valve-official-wordmark\.svg"/);
  assert.doesNotMatch(markup, /\/web\/assets\/signin\/steam\.svg/);
});

test('CRT/static effects and menu audio remain product features rather than saved settings toggles', () => {
  for (const source of [app, html, css]) {
    assert.doesNotMatch(source, /scanline-toggle|sound-toggle|state\.(?:sound|scanlines)\b/);
    assert.doesNotMatch(source, /["'](?:no|disable|hide)[-_](?:scanlines|crt|sound)["']/);
  }
  for (const name of ['grain', 'crt-lines', 'crt-sweep']) assert.ok(html.includes('class="' + name + '"'));
  assert.match(css, /\.crt-lines\s*\{[^}]*repeating-linear-gradient/);
  assert.match(css, /\.dialog-crt::after\s*\{[^}]*repeating-linear-gradient/);
  assert.match(app, /effects\.className\s*=\s*'dialog-crt'/);
  assert.match(app, /function clickSound\(\)/);
  assert.match(app, /audio\s*\?\?=\s*new \(window\.AudioContext \|\| window\.webkitAudioContext\)/);
  assert.match(app, /document\.addEventListener\('click',[\s\S]*?clickSound\(\);[\s\S]*?capture:\s*true/);
  // Match setup remains intentionally local. Removed CRT/audio preference keys
  // must not quietly be loaded through the same storage variable.
  const reads = [...app.matchAll(/\bgetItem\s*\(([^)]*)\)/g)].map(match => match[1].trim());
  assert.deepEqual(reads, ["'cod.city.match-setup.v1'"]);
});

test('account-settings authorization is independent of the full game entitlement policy', () => {
  // Predicate fixtures only: these are not assertions of a real signed-in
  // browser, successful provider authentication or a remote account save.
  const account = { schema: 1, accountVerified: true, identity: { sessionShared: true } };
  assert.equal(hasVerifiedAccount(account), true);
  assert.equal(hasGameAccess(account, 1000), false);
  const incomplete = { ...account, access: { status: 'verified', expiresAt: 2000, titles: { 'black-ops': { status: 'verified', provider: 'steam' } } } };
  assert.equal(hasVerifiedAccount(incomplete), true);
  assert.equal(hasGameAccess(incomplete, 1000), false);
  const full = { ...account, access: { status: 'verified', expiresAt: 2000, titles: Object.fromEntries(REQUIRED_TITLES.map(title => [title, { status: 'verified', provider: 'steam' }])) } };
  assert.equal(hasGameAccess(full, 1000), true);
  assert.equal(hasVerifiedAccount({ ...full, accountVerified: false }), false);
  assert.equal(accountUiAccessible({ schema: 1, accountVerified: false, localDevelopment: { unlocked: true, scope: 'loopback-dev-channels', accountId: '2iLL' } }, '127.0.0.1'), true);
  assert.equal(accountUiAccessible({ schema: 1, accountVerified: false, localDevelopment: { unlocked: true, scope: 'loopback-dev-channels', accountId: '2iLL' } }, 'cod.city'), false);
  assert.equal(hasGameAccess({ ...full, accountVerified: false }, 1000), false);
  for (const invalid of [null, {}, { ...account, schema: 2 }, { ...account, accountVerified: 'true' }, { ...account, identity: undefined }, { ...account, identity: { sessionShared: false } }]) assert.equal(hasVerifiedAccount(invalid), false);
});

test('settings navigation and form submission both guard the current shared account', () => {
  assert.match(app, /\$\('#settings-button'\)\.onclick\s*=\s*\(\)\s*=>\s*openProfile\(\$\('#settings-button'\),\s*'settings'\)/);
  const profileFlow = app.slice(app.indexOf('async function openProfile('), app.indexOf('let disposeCustomization'));
  assert.match(profileFlow, /if \(accountUIOpen\(state\.access\)\)/);
  assert.match(profileFlow, /destination === 'settings'[\s\S]*?openUserSettings\(trigger\)/);
  const settingsStart = app.indexOf('function openUserSettings(');
  const formStart = app.indexOf("$('#account-settings-form').addEventListener('submit'");
  const formEnd = app.indexOf("$('#settings-button').innerHTML", formStart);
  assert.ok(settingsStart >= 0 && formStart > settingsStart && formEnd > formStart);
  const openSettings = app.slice(settingsStart, formStart);
  const saveSettings = app.slice(formStart, formEnd);
  for (const source of [openSettings, saveSettings]) {
    assert.match(source, /if \(!accountUIOpen\(state\.access\)\)\s*\{[^}]*openProfile\([^;]*'settings'\);\s*return;/);
    assert.doesNotMatch(source, /hasGameAccess\(/);
  }
  assert.ok(openSettings.indexOf('accountUIOpen') < openSettings.indexOf("showDialog('settings-dialog'"));
  assert.ok(saveSettings.indexOf('accountUIOpen') < saveSettings.indexOf('state.profile = normalizeProfile'));
  assert.match(app, /LOCAL_DEV_ACCOUNT_ID/);
  assert.match(app, /seedLocalDevProfile\(state\.access\)/);
  assert.match(saveSettings, /normalizeProfile\(\{ \.\.\.state\.profile, name, clan:/);
  assert.match(saveSettings, /persistProfile\(\)/);
  assert.match(saveSettings, /Saved on this browser/);
  assert.doesNotMatch(saveSettings, /fetch\(|state\.access\s*=|accountVerified\s*:/);
  assert.match(html, /id="settings-username"[^>]*maxlength="20"/);
  assert.match(html, /id="settings-clan"[^>]*maxlength="4"[^>]*pattern="\[A-Za-z0-9\]\{0,4\}"/);
});

test('username and clan normalization preserves the supported identity limits', () => {
  const value = normalizeProfile({ name: '\u0000  Player\n\t\u007f  ', clan: '[i!LL-5=th]' });
  assert.equal(value.name, 'Player');
  assert.equal(value.clan, 'iLL5');
  assert.equal(normalizeProfile({ name: 'N'.repeat(25), clan: '123456' }).name, 'N'.repeat(20));
  assert.equal(normalizeProfile({ name: 'N'.repeat(25), clan: '123456' }).clan, '1234');
  assert.equal(normalizeProfile({ name: '\u0000\n\t ', clan: null }).name, 'Player');
  assert.equal(normalizeProfile({ name: 5, clan: null }).clan, '');
});

test('local identity edits round-trip without losing XP, stats, selected classes or adding verification', () => {
  const values = new Map(), writes = [];
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => { writes.push(key); values.set(key, value); } };
  const before = normalizeProfile({ name: 'Before', clan: 'OLD', xp: 23500, selectedClass: 2,
    stats: { matches: 17, kills: 211, deaths: 83, wins: 9 },
    classes: [{ name: 'Ray Class', primary: 'ak47_zm', secondary: 'ray_gun_zm' }, { name: 'SMG Class', primary: 'mp5k_zm' }, { name: 'Selected', primary: 'm16_zm', secondary: 'm1911_zm' }],
    discs: [{ source: 'SC7E52', status: 'recognized-header' }] });
  const saved = saveProfile(storage, { ...before, name: '\u0000 After\n ', clan: '[iLL]', accountVerified: true, identity: { sessionShared: true }, token: 'not-a-real-token' });
  const restored = readProfile(storage);
  assert.deepEqual(restored, saved);
  assert.equal(restored.name, 'After');
  assert.equal(restored.clan, 'iLL');
  for (const key of ['xp', 'stats', 'classes', 'selectedClass', 'discs']) assert.deepEqual(restored[key], before[key]);
  assert.deepEqual(writes, [PROFILE_KEY]);
  assert.doesNotMatch(values.get(PROFILE_KEY), /accountVerified|sessionShared|token|access|expiresAt/);
  assert.equal(hasVerifiedAccount(restored), false);
  assert.equal(hasGameAccess(restored, 1000), false);
  restored.classes[2].name = 'Changed after restore';
  assert.equal(readProfile(storage).classes[2].name, 'Selected');
});

test('saved username/clan reach isolated match snapshots but never authorize gameplay', () => {
  const profile = normalizeProfile({ name: 'City Player', clan: 'iLL', xp: 5000, selectedClass: 1,
    classes: [{ primary: 'ak47_zm' }, { name: 'Selected loadout', primary: 'm16_zm', secondary: 'ray_gun_zm' }] });
  for (const mode of ['multiplayer', 'coop', 'zombies', 'survival']) {
    const match = createMatchConfig({ mode, mapId: mode === 'zombies' ? 'zombie_theater' : 'mp_nuked', source: 'SC7E52', profile });
    assert.equal(match.player.name, profile.name);
    assert.equal(match.player.clan, profile.clan);
    assert.equal(hasVerifiedAccount(match), false);
    assert.equal(hasGameAccess(match, 1000), false);
    assert.equal(Object.hasOwn(match.player, 'accountVerified'), false);
    if (mode === 'multiplayer' || mode === 'coop') {
      assert.deepEqual(match.player.loadout, profile.classes[1]);
      match.player.loadout.primary = 'mp5k_zm';
      assert.equal(profile.classes[1].primary, 'm16_zm');
    } else {
      assert.equal(match.player.loadout, null);
      assert.equal(match.progressionWeapons, true);
    }
  }
  assert.equal(profile.xp, 5000);
});
