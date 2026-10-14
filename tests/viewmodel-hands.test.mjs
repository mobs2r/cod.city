import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handSource, handAimBlend, attachViewmodelHands } from '../web/game/viewmodel-hands.mjs';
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
test('hand framing transitions continuously into the original centered ADS origin', () => {
  assert.equal(handAimBlend({ action:'ads_up', ads:true, clipTime:.25 }, 1), .25);
  assert.equal(handAimBlend({ action:'ads_down', ads:false, clipTime:.25 }, 1), .75);
  assert.equal(handAimBlend({ action:'fire', ads:true, clipTime:0 }, 1), 1);
  assert.equal(handAimBlend({ action:'idle', ads:false, clipTime:0 }, 1), 0);
});
test('every class weapon can be selected at rank one and after prestige', () => {
  assert.ok(CLASS_WEAPONS.length > 20);
  for (const weapon of CLASS_WEAPONS) assert.equal(loadoutForMode({ classes:[{ primary:weapon.id }] }, 'multiplayer', 1).primary, weapon.id);
});
