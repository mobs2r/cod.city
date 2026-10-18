import test from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOMIZATION_KEY, readCustomization, normalizeCustomization, saveCustomization, emblemSVG } from '../web/customization.mjs';
import { REQUIRED_TITLES, hasGameAccess, hasVerifiedAccount, channelAccessible } from '../web/access-policy.mjs';
import { retroSignInMarkup } from '../web/retro-signin.mjs';
import { accessStatus } from '../runtime/access-status.mjs';
import { createMatchConfig } from '../web/game/session.mjs';
const grant = () => ({ schema: 1, accountVerified: true, identity: { sessionShared: true }, access: { status: 'verified', expiresAt: 2000, titles: Object.fromEntries(REQUIRED_TITLES.map(id => [id, { status: 'verified', provider: 'steam' }])) } });

test('all five title checks are mandatory; identity, local disc headers, partial/expired grants never unlock', () => {
  assert.deepEqual(REQUIRED_TITLES, ['cod3', 'cod4', 'waw', 'black-ops', 'mw3']);
  assert.equal(hasGameAccess(grant(), 1000), true);
  assert.equal(hasGameAccess(grant(), 2000), false);
  for (const title of REQUIRED_TITLES) { const value = grant(); delete value.access.titles[title]; assert.equal(hasGameAccess(value, 1000), false); }
  for (const mutate of [v => v.accountVerified = false, v => v.identity.sessionShared = false, v => v.access.status = 'locked', v => v.access.expiresAt = Infinity, v => v.access.titles.cod3.provider = 'browser']) { const v = grant(); mutate(v); assert.equal(hasGameAccess(v, 1000), false); }
  assert.equal(hasGameAccess({ accountVerified: true, discs: [{ source: 'SC7E52', status: 'recognized-header' }] }), false);
  assert.equal(channelAccessible('customize', null), false);
  assert.equal(channelAccessible('info', null), true);
  assert.equal(channelAccessible('licenses', null), true);
  const discGrant = grant();
  for (const title of REQUIRED_TITLES) discGrant.access.titles[title].provider = 'disc';
  assert.equal(hasGameAccess(discGrant, 1000), true);
  for (const mode of ['multiplayer', 'zombies', 'survival', 'coop', 'unknown']) assert.equal(channelAccessible(mode, accessStatus()), false);
});

test('customizations persist safely without accounts, credentials or entitlements', () => {
  const data = new Map(), storage = { setItem: (key, value) => data.set(key, value), getItem: key => data.get(key) };
  const v = normalizeCustomization({ model: 'zombie', hue: 499, saturation: -1, lightness: NaN, outfit: 'invalid', skin: 'gold', accountVerified: true, token: 'secret', emblem: { background: '<script>', layers: Array.from({ length: 70 }, () => ({ shape: 'star', color: '#badbad', x: Infinity, rotation: -999 })) } });
  assert.equal(v.hue, 360); assert.equal(v.saturation, 0); assert.equal(v.lightness, 50); assert.equal(v.outfit, 'vest'); assert.equal(v.emblem.layers.length, 64); assert.equal(v.emblem.layers[0].rotation, -180);
  assert.deepEqual(saveCustomization(storage, v), readCustomization(storage));
  assert.doesNotMatch(data.get(CUSTOMIZATION_KEY), /script|token|secret|accountVerified/);
  assert.equal(readCustomization({ getItem() { throw Error('Blocked'); } }).model, 'c_usa_cia_mp_body_camo');
});

test('emblem SVG sanitizes imported layers and preserves transform order, rotation and colors', () => {
  const svg = emblemSVG({ emblem: { background: '#123456', layers: [{ shape: 'square', color: '#abcdef', x: 20, y: 40, size: 35, rotation: 15 }, { shape: '<script>', color: 'url(javascript:1)' }] } });
  assert.match(svg, /translate\(20 40\) rotate\(15\) scale\(35\)/); assert.match(svg, /#abcdef/);
  assert.doesNotMatch(svg, /script|javascript|undefined|NaN/);
  assert.match(svg, /aria-label="Custom player emblem"/);
});

test('iLL sign-in contains only three retro-styled provider buttons and an accessible close/status', () => {
  const html = retroSignInMarkup();
  for (const id of ['steam', 'xbox', 'psn']) assert.match(html, new RegExp('id="' + id + '-signin"'));
  for (const file of ['steam-valve-official-wordmark.svg', 'windows-live.png', 'psn.png']) assert.ok(html.includes('/web/assets/signin/'+file));
  assert.match(html, /PlayStation Network/);
  assert.match(html,/Sign in with/); assert.match(html,/Games for Windows/);
  assert.doesNotMatch(html, /<input|<form|<h[1-6]|<svg|password|Content cloud/);
});

test('account settings require a shared verified session, independently of game entitlements', () => {
  assert.equal(hasVerifiedAccount({ schema: 1, accountVerified: true, identity: { sessionShared: true } }), true);
  assert.equal(hasGameAccess({ schema: 1, accountVerified: true, identity: { sessionShared: true } }), false);
  for (const value of [null, accessStatus(), { schema: 1, accountVerified: true }, { schema: 1, accountVerified: 'true', identity: { sessionShared: true } }, { schema: 1, accountVerified: true, identity: { sessionShared: false } }, { ...grant(), schema: 2 }]) assert.equal(hasVerifiedAccount(value), false);
});

test('saved cosmetics are isolated match snapshots, never a progression-weapon loadout or title grant', () => {
  const appearance = normalizeCustomization({ model: 'zombie', weaponSkins: { m1911_zm: 'gold', ak47_zm: 'woodland' } });
  for (const mode of ['multiplayer', 'zombies', 'survival', 'coop']) {
    const match = createMatchConfig({ mode, mapId: 'zombie_theater', source: 'SC7E52', appearance, profile: { xp: 4500 } });
    assert.equal(match.player.appearance.weaponSkins.m1911_zm, 'gold');
    assert.equal(match.player.appearance.weaponSkins.ak47_zm, 'woodland');
    if (mode === 'zombies' || mode === 'survival') assert.equal(match.player.loadout, null);
    match.player.appearance.weaponSkins.m1911_zm = 'urban';
    assert.equal(appearance.weaponSkins.m1911_zm, 'gold');
    assert.equal(hasGameAccess(match), false);
  }
});
test('new shared weapon/finish IDs persist per gun without hardcoded donor lists or account progress',()=>{
  const appearance=normalizeCustomization({weapon:'famas_upgraded_zm',weaponSkins:{famas_upgraded_zm:'pack-a-punch',future_waw_gun:'solid_camo_red',bad:'https://bad'},xp:9999,coins:9999});
  assert.equal(appearance.skin,'pack-a-punch');assert.equal(appearance.weaponSkins.future_waw_gun,'solid_camo_red');assert.equal(appearance.weaponSkins.bad,undefined);assert.equal(appearance.xp,undefined);assert.equal(appearance.coins,undefined);
  const match=createMatchConfig({mode:'zombies',mapId:'zombie_theater',source:'SC7E52',appearance,profile:{xp:4500}});assert.equal(match.player.appearance.weaponSkins.famas_upgraded_zm,'pack-a-punch');assert.equal(match.player.loadout,null);
});
