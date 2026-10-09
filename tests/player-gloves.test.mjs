import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import { GLOVE_STYLES, HAND_BONE, retargetGloveParts } from '../web/player-gloves.mjs';
import { splitPlayerParts } from '../web/player-parts.mjs';
import { normalizeCustomization, readCustomization, saveCustomization } from '../web/customization.mjs';

const bind = x => [0, 0, 0, 1, x, 0, 0];
const part = { part: 'gloves', material: 'sc/mtl_mp_cia_std', textureIndex: 0, positions: [1,0,0, 1,1,0, 1,0,1], normals: [0,0,1,0,0,1,0,0,1], uvs: [0,0,0,1,1,1], skinIndex: [0,1,0,0,0,1,0,0,0,1,0,0], skinWeight: [.75,.25,0,0,.75,.25,0,0,.75,.25,0,0] };

test('glove choices omit duplicate armor variants and do not treat forearms as hands', () => {
  assert.equal(GLOVE_STYLES.length, 3); assert.equal(new Set(GLOVE_STYLES.map(g => g.id)).size, 3);
  assert.ok(HAND_BONE.test('j_wrist_ri')); assert.ok(HAND_BONE.test('j_thumb_le_1'));
  assert.equal(HAND_BONE.test('j_wristtwist_le'), false); assert.equal(HAND_BONE.test('j_head'), false);
  const bundle = { bones: ['j_head','j_wristtwist_ri'], surfaces: [part] };
  assert.equal(splitPlayerParts(bundle).some(s => s.part === 'gloves'), false);
  assert.equal(splitPlayerParts({ bones: ['j_wrist_ri','j_thumb_ri_1'], surfaces: [{...part, material:'unverified_body'}] }).some(s=>s.part==='gloves'), false);
});

test('gloves remap indices and weighted bind pose without mutating source arrays', () => {
  const donor = { bones: ['j_wrist_ri','j_thumb_ri_1'], bind: [bind(1),bind(2)] };
  const target = { bones: ['j_head','j_thumb_ri_1','j_wrist_ri'], bind: [bind(100),bind(6),bind(3)] };
  const copy = JSON.stringify(part), [out] = retargetGloveParts(THREE, [part], donor, target);
  assert.deepEqual(out.skinIndex.slice(0,4), [2,1,0,0]); assert.equal(out.positions[0], 3.5);
  assert.deepEqual(out.uvs, part.uvs); assert.deepEqual(out.skinWeight, part.skinWeight); assert.equal(JSON.stringify(part), copy);
  assert.throws(()=>retargetGloveParts(THREE,[part],donor,{bones:['j_wrist_ri'],bind:[bind(1)]}), /does not match/);
});

test('glove style and palette persist independently without hiding hands or changing outfit', () => {
  let saved; const storage = {setItem:(_,v)=>saved=v,getItem:()=>saved};
  const a=saveCustomization(storage,{model:'c_usa_cia_mp_body_standard',gloves:GLOVE_STYLES[1].id,tint:'#112233',accessories:{gloves:false},accessoryColors:{gloves:{tint:'#123ABC'}}});
  assert.deepEqual(readCustomization(storage),a); assert.equal(a.gloves,GLOVE_STYLES[1].id); assert.equal(a.accessoryColors.gloves.tint,'#123abc');
  assert.equal(a.tint,'#112233'); assert.equal(a.accessories.gloves,undefined);
  assert.equal(normalizeCustomization().gloves,'outfit'); assert.equal(normalizeCustomization({gloves:'<script>'}).gloves,'outfit');
});
