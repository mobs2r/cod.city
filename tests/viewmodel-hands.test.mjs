import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handSource, handAimBlend, attachViewmodelHands, shellGloves, filterHandTriangles } from '../web/game/viewmodel-hands.mjs';
import { CLASS_WEAPONS, loadoutForMode } from '../web/profile.mjs';

test('hands use the selected donor glove and preserve its color independently of the soldier', () => {
  const catalog = { players:[{ id:'c_usa_cia_mp_body_standard' }, { id:'c_rus_spet_mp_body_standard' }] };
  const a = handSource(catalog, { gloves:catalog.players[1].id, accessoryColors:{ gloves:{ tint:'#ff70bb' } } });
  assert.equal(a.outfit, catalog.players[0]); assert.equal(a.gloves, catalog.players[1]);
  assert.equal(a.appearance.accessoryColors.gloves.tint, '#ff70bb');
  assert.equal(handSource(catalog, { model:catalog.players[1].id, gloves:'outfit' }).gloves, catalog.players[1]);
});
test('older asset packs remain playable without native hand tracks', async () => {
  assert.equal(await attachViewmodelHands({ entry:{} }), null);
});
test('retail fingers and customized sleeves occupy separate triangles', () => {
  const bones = ['j_wrist_le', 'j_elbow_le'];
  const part = { part: 'skin', positions: Array.from({ length: 18 }, (_, i) => i), normals: Array(18).fill(0), uvs: Array(12).fill(0), skinIndex: [0,0,0,0, 0,0,0,0, 0,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0], skinWeight: Array.from({ length: 6 }, () => [1,0,0,0]).flat() };
  assert.equal(filterHandTriangles(part, bones, true).positions.length, 9);
  assert.equal(filterHandTriangles(part, bones, false).positions.length, 9);
  assert.deepEqual(filterHandTriangles(part, bones, false).positions, part.positions.slice(9));
});
test('hand framing transitions continuously into the original centered ADS origin', () => {
  assert.equal(handAimBlend({ action:'ads_up', ads:true, clipTime:.25 }, 1), .25);
  assert.equal(handAimBlend({ action:'ads_down', ads:false, clipTime:.25 }, 1), .75);
  assert.equal(handAimBlend({ action:'fire', ads:true, clipTime:0 }, 1), 1);
  assert.equal(handAimBlend({ action:'idle', ads:false, clipTime:0 }, 1), 0);
});
test('gloves are a shell over a solid hand and do not share the same surface', () => {
  const glove = { part: 'gloves', positions: [0, 0, 1, 1, 0, 1], normals: [0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 1], skinIndex: [0, 0, 0, 0, 1, 0, 0, 0], skinWeight: [1, 0, 0, 0, 1, 0, 0, 0] };
  const shelled = shellGloves([{ ...glove, positions: glove.positions.slice(), normals: glove.normals.slice(), uvs: glove.uvs.slice(), skinIndex: glove.skinIndex.slice(), skinWeight: glove.skinWeight.slice() }]);
  assert.equal(shelled.length, 2);
  const shell = shelled.find(part => part.part === 'gloves'), hand = shelled.find(part => part.gloveFill);
  assert.ok(hand && hand.part === 'skin');
  assert.deepEqual(hand.uvs, glove.uvs);
  assert.ok(hand.positions[2] < glove.positions[2], 'the hand sits inside the glove');
  assert.ok(shell.positions[2] > glove.positions[2], 'the glove is pushed out along its normal');
  const skinned = shellGloves([
    { part: 'skin', positions: [0, 0, 0], normals: [0, 0, 1] },
    { ...glove, positions: glove.positions.slice(), normals: glove.normals.slice(), uvs: glove.uvs.slice(), skinIndex: glove.skinIndex.slice(), skinWeight: glove.skinWeight.slice() },
  ]);
  assert.equal(skinned.filter(part => part.gloveFill).length, 0);
  assert.ok(skinned.find(part => part.part === 'gloves').positions[2] > 1);
});
test('every class weapon can be selected at rank one and after prestige', () => {
  assert.ok(CLASS_WEAPONS.length > 20);
  for (const weapon of CLASS_WEAPONS) assert.equal(loadoutForMode({ classes:[{ primary:weapon.id }] }, 'multiplayer', 1).primary, weapon.id);
});
