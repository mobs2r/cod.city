import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { HEAD_COSMETICS } from '../web/cosmetics/heads/catalog.mjs';
import { KAYKIT_SKINS, KAYKIT_PROPS } from '../web/cosmetics/kaykit/catalog.mjs';
import { TEXTURE_FINISHES } from '../web/finishes/catalog.mjs';
import { OPEN_SOURCE_LICENSES } from '../web/public-channels.mjs';
import { normalizeCustomization } from '../web/customization.mjs';
import { BACKPACK_CHARMS } from '../web/player-backpack.mjs';
import { bubbleFrameName } from '../web/emote-bubbles.mjs';
import { cc0ShotId, cc0ReloadId, cueCityGunshot, cueCityReload } from '../web/game/cc0-gun-sfx.mjs';
import { OPERATOR_EMOTES } from '../web/operator-emotes.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root));
const ACK = 'The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.';

test('CMU clips join the emote wheel, breakdance is dropped, and the acknowledgement is exact', async () => {
  const packed = JSON.parse(await read('web/motion/cmu-emotes.json'));
  assert.equal(packed.license, 'CMU-mocap');
  assert.equal(packed.project, 'Illicit / cod.city');
  assert.equal(packed.acknowledgement, ACK);
  assert.equal(packed.clips.length, 15);
  assert.deepEqual(packed.dropped.map(item => item.id), ['cmu-breakdance']);
  assert.match(packed.dropped[0].reason, /head clips through the floor/);
  assert.equal(await read('web/motion/CMU-ACKNOWLEDGEMENT.txt').then(b => b.toString().trim()), ACK);
  const listed = OPEN_SOURCE_LICENSES.find(entry => entry.license === 'CMU-mocap');
  assert.equal(listed.note, ACK);
  for (const clip of packed.clips) {
    const emote = OPERATOR_EMOTES.find(item => item.id === clip.id);
    assert.equal(emote.seconds, clip.playback);
    assert.equal(emote.name, clip.name);
  }
  assert.equal(OPERATOR_EMOTES.some(item => item.id === 'cmu-breakdance'), false);
});

test('placeholder gun clips stay behind retail banks', async () => {
  const manifest = JSON.parse(await read('web/audio/cc0-guns.json'));
  assert.equal(manifest.files.length, 27);
  assert.equal(manifest.license, 'CC0-1.0');
  assert.equal(manifest.project, 'Illicit / cod.city');
  for (const file of manifest.files) assert.equal(hash(await read('web/audio/cc0-guns/' + file.file)), file.sha256, file.id);
  const retail = { has: () => true, play() { retail.played = true; } };
  assert.equal(cueCityGunshot({ retailAudio: retail, alias: 'wpn_m16_fire', gunAudio: {}, weapon: 'm16_mp' }), 'retail');
  assert.equal(retail.played, true);
  assert.equal(cueCityReload({ retailAudio: retail, alias: 'wpn_m16_reload', gunAudio: {}, weapon: 'm16_mp' }), 'retail');
  assert.equal(cueCityGunshot({ weapon: 'm16_mp' }), 'synth');
  assert.equal(cueCityReload({ weapon: 'ithaca_mp' }), 'synth');
  assert.equal(cc0ShotId('ray_gun_zm'), null);
  assert.equal(cc0ShotId('m16_mp', { suppressed: true }), null);
  assert.equal(cc0ShotId('m1911_mp'), 'shot_pistol_1911');
  assert.equal(cc0ShotId('ak74u_mp'), 'shot_smg_m45');
  assert.equal(cc0ShotId('m16_mp', { distant: true }), 'shot_rifle_ar15_distant');
  assert.equal(cc0ShotId('olympia_mp'), 'shot_shotgun_pump_model12');
  assert.equal(cc0ReloadId('ray_gun'), null);
  assert.equal(cc0ReloadId('spas_mp'), 'shotgun_pump_cock');
  assert.equal(cc0ReloadId('ak47_mp'), 'reload_rifle_assault');
  assert.equal(cc0ReloadId('m1911_mp'), 'reload_gun');
  for (const file of ['web/game/gun-audio.mjs', 'web/game/kino-audio.mjs', 'web/game/cue-sounds.mjs', 'web/game/campaign-adapter.mjs']) {
    assert.doesNotMatch(await read(file).then(b => b.toString()), /cc0-gun-sfx/);
  }
});

test('hats are rare, hair tints, KayKit stays optional, and Metal032 is not replaced', async () => {
  assert.equal(HEAD_COSMETICS.filter(item => item.kind === 'hat').length, 9);
  assert.equal(HEAD_COSMETICS.filter(item => item.kind === 'hair').length, 6);
  for (const hat of HEAD_COSMETICS.filter(item => item.kind === 'hat')) assert.equal(hat.rarity, 'Rare');
  for (const hair of HEAD_COSMETICS.filter(item => item.kind === 'hair')) assert.equal(hair.tint, true);
  for (const item of [...HEAD_COSMETICS, ...KAYKIT_SKINS, ...KAYKIT_PROPS]) assert.equal(hash(await read(item.route.slice(1))), item.sha256, item.id);
  assert.equal(KAYKIT_SKINS.length, 6);
  assert.equal(KAYKIT_PROPS.length, 10);
  assert.equal(normalizeCustomization().model, 'c_usa_cia_mp_body_camo');
  assert.equal(normalizeCustomization().operatorSkin, 'default');
  assert.equal(normalizeCustomization({ operatorSkin: 'kaykit-knight' }).operatorSkin, 'kaykit-knight');
  assert.ok(normalizeCustomization().accessoryColors.hair);
  for (const prop of KAYKIT_PROPS) assert.equal(BACKPACK_CHARMS.find(item => item.id === prop.id)?.textured, true);
  const added = ['city-scuffed-metal', 'city-dark-iron', 'city-worn-plate', 'city-galvanized', 'city-painted-panel', 'city-painted-steel', 'city-field-cloth'];
  for (const id of added) assert.equal(TEXTURE_FINISHES.filter(finish => finish.id === id).length, 1);
  assert.equal(TEXTURE_FINISHES.filter(finish => finish.set === 'Metal032').length, 1);
  assert.equal(TEXTURE_FINISHES.find(finish => finish.set === 'Metal032').id, 'city-mill-metal');
  const license = await read('web/cosmetics/kaykit/LICENSE-KayKit.txt').then(b => b.toString());
  assert.match(license, /Illicit \/ cod\.city/);
  assert.doesNotMatch(license, /Lousberg|kaylousberg/i);
  assert.equal(bubbleFrameName('cmu-wave'), 'bubble_faceHappy');
  assert.equal(bubbleFrameName('cmu-angry'), 'bubble_anger');
  assert.equal(bubbleFrameName('block'), 'bubble_dots1');
});
