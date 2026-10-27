import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { HEAD_COSMETICS } from '../web/cosmetics/heads/catalog.mjs';
import { HALLOWEEN_CHARMS } from '../web/cosmetics/halloween/catalog.mjs';
import { TEXTURE_FINISHES } from '../web/finishes/catalog.mjs';
import { BACKPACK_CHARMS } from '../web/player-backpack.mjs';
import { OPEN_SOURCE_LICENSES } from '../web/public-channels.mjs';
import { EMBLEM_SHAPE_GROUPS, EMBLEM_SHAPE_LIBRARY, shapeMarkup } from '../web/emblem/emblem-shapes.mjs';
import { GRAFFITI_EMBLEMS } from '../web/emblem/graffiti/catalog.mjs';
import { IMPACT_POOLS, strikeClipId, cueCityStrike } from '../web/game/cc0-impact-sfx.mjs';
import { cosmeticPrimitives } from '../web/cosmetic-glb.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root));
const zero = () => 0;

test('impact placeholders stay behind retail banks and cover every clip', async () => {
  const manifest = JSON.parse(await read('web/audio/cc0-impacts.json'));
  assert.equal(manifest.files.length, 16);
  assert.equal(manifest.license, 'CC0-1.0');
  assert.equal(manifest.project, 'Illicit / cod.city');
  assert.match(manifest.credit, /Still North Media \(Ben Jaszczak, Brian Nelson\) via OpenGameArt, CC0/);
  for (const file of manifest.files) assert.equal(hash(await read('web/audio/cc0-impacts/' + file.file)), file.sha256, file.id);
  const used = new Set(Object.values(IMPACT_POOLS).flat());
  assert.equal(used.size, 16);
  for (const file of manifest.files) assert.equal(used.has(file.id), true, file.id);
  const retail = { has(alias) { return alias === 'wpn_melee_whoosh_plr'; }, play() { retail.played = true; } };
  assert.equal(cueCityStrike({ retailAudio: retail, sounds: { meleeSwipeSoundPlayer: 'wpn_melee_whoosh_plr' }, hit: { melee: true, weapon: 'knife_zm', point: [0, 0, 0] } }), 'retail');
  assert.equal(retail.played, true);
  const bullet = { has(alias) { return alias === 'bullet_impact_metal'; }, play(alias) { bullet.alias = alias; } };
  assert.equal(cueCityStrike({ retailAudio: bullet, hit: { weapon: 'm16_mp', surface: 'sheet-metal', point: [1, 2, 3] } }), 'retail');
  assert.equal(bullet.alias, 'bullet_impact_metal');
  assert.equal(strikeClipId({ melee: true, weapon: 'knife_zm', surface: 'wood', random: zero }), 'knife_hit_wood');
  assert.equal(strikeClipId({ melee: true, weapon: 'knife_zm', surface: 'metal', random: zero }), 'knife_clash_1');
  assert.equal(strikeClipId({ melee: true, weapon: 'bowie_knife_zm', random: zero }), 'knife_clash_1');
  assert.equal(strikeClipId({ weapon: 'm16_mp', surface: 'wood', random: zero }), 'wood_clack_1');
  assert.equal(strikeClipId({ weapon: 'm16_mp', surface: 'sheet-metal', random: zero }), 'metal_clang_heavy_1');
  assert.equal(strikeClipId({ weapon: 'm16_mp', actor: true, surface: 'flesh' }), null);
  assert.equal(cueCityStrike({ hit: { weapon: 'm16_mp', actor: { id: 1 }, surface: 'flesh' } }), 'silent');
  assert.equal(cueCityStrike({ hit: { weapon: 'm16_mp', surface: 'wood', point: [0, 0, 0] } }), 'silent');
  const license = await read('web/audio/cc0-impacts/LICENSE-OpenGameArt.txt').then(b => b.toString());
  assert.match(license, /Illicit \/ cod\.city/);
  assert.match(license, /Still North Media \(Ben Jaszczak, Brian Nelson\) via OpenGameArt, CC0/);
  for (const file of ['web/game/gun-audio.mjs', 'web/game/kino-audio.mjs', 'web/game/cue-sounds.mjs', 'web/game/campaign-adapter.mjs']) {
    assert.doesNotMatch(await read(file).then(b => b.toString()), /cc0-impact-sfx/);
  }
});

test('batch 3b hats, pumpkin basket, finishes and graffiti stay credited and hashed', async () => {
  const hats = ['hat-cloche', 'hat-construction', 'hat-graduation', 'hat-snapback', 'hat-top'];
  for (const id of hats) {
    const hat = HEAD_COSMETICS.find(item => item.id === id);
    assert.equal(hat.kind, 'hat');
    assert.equal(hat.rarity, 'Rare');
    assert.equal(hat.credit, 'Teh_Bucket');
    const bytes = await read(hat.route.slice(1));
    assert.equal(hash(bytes), hat.sha256, id);
    assert.ok(cosmeticPrimitives(bytes).some(primitive => primitive.texture?.bytes?.length), id);
  }
  const pumpkin = HALLOWEEN_CHARMS.find(item => item.id === 'pumpkin-basket');
  assert.equal(pumpkin.name, 'Pumpkin Basket');
  assert.equal(pumpkin.textured, true);
  assert.equal(pumpkin.credit, 'Teh_Bucket');
  assert.equal(hash(await read(pumpkin.route.slice(1))), pumpkin.sha256);
  assert.equal(BACKPACK_CHARMS.find(item => item.id === 'pumpkin-basket')?.textured, true);
  const added = ['city-diamond-plate', 'city-chipped-enamel', 'city-panel-paint', 'city-field-weave', 'city-rough-hide', 'city-creased-leather', 'city-flat-coat'];
  for (const id of added) assert.equal(TEXTURE_FINISHES.filter(finish => finish.id === id).length, 1, id);
  assert.equal(TEXTURE_FINISHES.filter(finish => finish.set === 'Leather037').length, 1);
  assert.equal(TEXTURE_FINISHES.find(finish => finish.set === 'Leather037').id, 'city-old-leather');
  assert.equal(GRAFFITI_EMBLEMS.length, 16);
  const groups = EMBLEM_SHAPE_GROUPS.map(([id]) => id);
  assert.equal(groups[groups.indexOf('icons') + 1], 'graffiti');
  assert.equal(EMBLEM_SHAPE_GROUPS.find(([id]) => id === 'graffiti')[1], 'Graffiti');
  for (const tag of GRAFFITI_EMBLEMS) {
    assert.equal(hash(await read(tag.route.slice(1))), tag.sha256, tag.id);
    assert.equal(EMBLEM_SHAPE_LIBRARY[tag.id].group, 'graffiti');
    assert.match(shapeMarkup(tag.id, 'g' + tag.id.replace(/[^a-z0-9]/g, ''), tag.ink), /mask-type="alpha"/);
  }
  const listed = OPEN_SOURCE_LICENSES.find(entry => entry.name === 'Still North Media weapon impacts');
  assert.match(listed.note, /Ben Jaszczak, Brian Nelson/);
  assert.match(await read('web/cosmetics/heads/LICENSE-TehBucket.txt').then(b => b.toString()), /Illicit \/ cod\.city/);
  assert.match(await read('web/emblem/graffiti/LICENSE-ambientCG.txt').then(b => b.toString()), /ambientCG, CC0/);
});
