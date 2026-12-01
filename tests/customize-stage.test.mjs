import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { channelPreview } from '../web/channel-art.mjs';
import { normalizeCustomization } from '../web/customization.mjs';
import { resolveCustomizeStage, stageCaption, customizePreviewBudget, editDistance } from '../web/customize-favorites.mjs';
import { customizeSections, composeCustomizeSections, detectCustomizePlugins } from '../web/customize-sections.mjs';

const firing = { id: 'SC7E52:mp_firingrange', mapId: 'mp_firingrange', name: 'Firing Range' };
const kino = { id: 'SC7E52:zombie_theater', mapId: 'zombie_theater', name: 'Kino der Toten' };
const guns = [{ id: 'mp5k_zm', name: 'MP5K' }, { id: 'ak47_zm', name: 'AK-47' }, { id: 'm1911_zm', name: 'M1911' }];

test('a player with no stats stands in Firing Range holding the MP5K', () => {
  const stage = resolveCustomizeStage({ profile: {}, maps: [kino, firing], weapons: guns, weaponsKnown: true });
  assert.equal(stage.map.mapId, 'mp_firingrange');
  assert.equal(stage.weapon.id, 'mp5k_zm');
  assert.equal(stage.mapSource, 'default');
  assert.equal(stage.weaponSource, 'default');
  assert.deepEqual(stage.notes, []);
  assert.equal(stageCaption(stage), 'Firing Range · MP5K');
});

test('favorites follow most-played map and most kills, then weapon xp', () => {
  const profile = {
    career: { weapons: { ak47_zm: { kills: 2, xp: 10 }, mp5k_zm: { kills: 9, xp: 1 }, m1911_zm: { kills: 0, xp: 500 } } },
    zombieRecords: [
      { map: 'Kino der Toten', seconds: 100 },
      { map: 'Kino der Toten', seconds: 400 },
      { map: 'Firing Range', seconds: 10 },
    ],
  };
  const played = resolveCustomizeStage({ profile, maps: [firing, kino], weapons: guns, weaponsKnown: true });
  assert.equal(played.map.name, 'Kino der Toten');
  assert.equal(played.mapSource, 'stats');
  assert.equal(played.weapon.id, 'mp5k_zm');
  assert.equal(played.weaponSource, 'kills');
  const used = resolveCustomizeStage({
    profile: { career: { weapons: { ak47_zm: { kills: 0, xp: 50 }, mp5k_zm: { kills: 0, xp: 10 } } } },
    maps: [firing], weapons: guns, weaponsKnown: true,
  });
  assert.equal(used.weapon.id, 'ak47_zm');
  assert.equal(used.weaponSource, 'used');
  assert.equal(used.map.mapId, 'mp_firingrange');
});

test('missing Firing Range and MP5K pick the closest loaded stand-in and say so', () => {
  const stage = resolveCustomizeStage({
    profile: {},
    maps: [kino, { id: 'SC7E52:mp_nuketown', mapId: 'mp_nuketown', name: 'Nuketown' }],
    weapons: [{ id: 'ak47_zm', name: 'AK-47' }, { id: 'm1911_zm', name: 'M1911' }],
    weaponsKnown: true,
  });
  assert.notEqual(stage.map.mapId, 'mp_firingrange');
  assert.ok(stage.notes.some(note => note.startsWith('Firing Range is not in the loaded maps. Showing ')));
  assert.ok(stage.notes.some(note => note.startsWith('MP5K is not in the loaded weapons. Showing ')));
  assert.match(stageCaption(stage), /AK-47|M1911/);
  assert.ok(editDistance('mp5k', 'ak47') > 0);
});

test('an empty map list keeps the Firing Range default without claiming it is missing', () => {
  const stage = resolveCustomizeStage({ profile: {}, maps: [], weapons: [], weaponsKnown: false });
  assert.equal(stage.map.name, 'Firing Range');
  assert.equal(stage.weapon.name, 'MP5K');
  assert.deepEqual(stage.notes, []);
});

test('preview budget stays still for low quality, Wii, and a reduced-motion tile', () => {
  assert.equal(customizePreviewBudget({ quality: 0, surface: 'menu' }).mode, 'still');
  assert.equal(customizePreviewBudget({ quality: 2, userAgent: 'Nintendo Wii', surface: 'menu' }).mode, 'still');
  assert.match(customizePreviewBudget({ quality: 2, userAgent: 'DolphinBar', surface: 'tile' }).reason, /Wii/);
  assert.equal(customizePreviewBudget({ quality: 1, reducedMotion: true, surface: 'tile' }).mode, 'still');
  assert.equal(customizePreviewBudget({ quality: 1, reducedMotion: true, surface: 'menu' }).mode, 'live');
  assert.equal(customizePreviewBudget({ quality: 1, surface: 'tile' }).mode, 'live');
});

test('saved player colour and skin tone round-trip inside the customization blob', () => {
  const value = normalizeCustomization({ playerColor: '#AABBCC', skinTone: '#C68642' });
  assert.equal(value.playerColor, '#aabbcc');
  assert.equal(value.skinTone, '#c68642');
  const cleared = normalizeCustomization({ playerColor: 'red', skinTone: 'nope' });
  assert.equal(cleared.playerColor, null);
  assert.equal(cleared.skinTone, null);
});

test('customize sections register, replace builtins, and ignore missing plugins', async () => {
  customizeSections.clear();
  const unregister = customizeSections.register({ id: 'demo', title: 'Demo', order: 5, mount() { return () => {}; } });
  assert.equal(customizeSections.list()[0].id, 'demo');
  unregister();
  assert.equal(customizeSections.list().length, 0);
  assert.throws(() => customizeSections.register({ id: 'Bad Id', mount() {} }));
  const builtins = [{ id: 'character', title: 'Character', order: 10, mount() {} }];
  customizeSections.register({ id: 'character', title: 'Plugin character', order: 10, mount() {} });
  const sections = composeCustomizeSections(builtins, { skinTone: { customizeSection: { id: 'skin', title: 'Skin', order: 15, mount() {} } } });
  assert.equal(sections.find(section => section.id === 'character').title, 'Plugin character');
  assert.equal(sections.find(section => section.id === 'skin').title, 'Skin');
  customizeSections.clear();
  const plugins = await detectCustomizePlugins();
  assert.equal(plugins.cape, null);
  if (plugins.skinTone) assert.equal(typeof plugins.skinTone.skinToneHex, 'function');
  if (plugins.crosshairEditor) assert.equal(typeof plugins.crosshairEditor.mountCrosshairEditor, 'function');
  if (plugins.playerColor) assert.equal(typeof plugins.playerColor.paintPlayerColor, 'function');
});

test('the customize tile uses the shared Back and Start shell without a scrollbar', async () => {
  const html = channelPreview('customize', new Set());
  assert.match(html, /id="customize-tile-preview"/);
  assert.match(html, /id="channel-back"/);
  assert.match(html, /id="channel-start"/);
  assert.match(html, /customize-tile-art/);
  assert.doesNotMatch(html, /overflow:\s*auto/);
  const css = await readFile(new URL('../web/customize-menu.css', import.meta.url), 'utf8');
  assert.match(css, /customize-tile-dialog[\s\S]*overflow:\s*hidden/);
  assert.match(css, /pointer-events:\s*none/);
  assert.doesNotMatch(css, /(?<![a-z-])transform\s*:/);
});
