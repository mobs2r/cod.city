import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import { acceptHeadId, characterHeadOptions, classifyHeadModel, enumerateHeads, headAllowsSkinTone } from '../web/game/head-models.mjs';
import { attachRetailHead, retargetPlayerHead } from '../web/player-heads.mjs';

const bind = z => [0, 0, 0, 1, 0, 0, z];
const skin = (z, part = 'skin') => ({ part, positions: [0, 0, z, 1, 0, z, 0, 1, z + 1], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 0, 0, 1], skinIndex: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], skinWeight: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] });

test('Ultimis bodies and heads land in Zombies with names, and baked skin is not tinted', () => {
  const assets = [
    { name: 'c_jap_takeo_fb', file: 'common_zombie.ff' },
    { name: 'c_rus_nikolai_fb', file: 'common_zombie.ff' },
    { name: 'c_usa_dempsey_fb', file: 'common_zombie.ff' },
    { name: 'c_ger_richtofen_head', file: 'common_zombie.ff' },
    { name: 'c_ger_richtofen_zombie_body', file: 'common_zombie.ff' },
    { name: 'c_ger_zombie_head1', file: 'common_zombie.ff' },
    { name: 'c_zom_quad_head', file: 'common_zombie.ff' },
    { name: 'c_usa_cia_mp_body_standard', file: 'common_mp.ff' },
    { name: 'charw_usa_raider_head', file: 'mak.ff', game: 'waw' },
    { name: 'viewhands_usmc', file: 'common.ff' },
    { name: 'c_takeo_headshot', file: 'common_zombie.ff' },
    { name: 'not_a_head', file: 'common.ff' },
  ];
  const { heads, byGame, crew } = enumerateHeads(assets);
  assert.deepEqual(byGame, { 'Black Ops': 1, 'World at War': 1, Zombies: 7 });
  assert.deepEqual(crew.takeo.map(row => row.id), ['c_jap_takeo_fb']);
  assert.deepEqual(crew.nikolai.map(row => row.id), ['c_rus_nikolai_fb']);
  assert.deepEqual(crew.dempsey.map(row => row.id), ['c_usa_dempsey_fb']);
  assert.deepEqual(crew.richtofen.map(row => row.id), ['c_ger_richtofen_head', 'c_ger_richtofen_zombie_body']);
  assert.equal(classifyHeadModel({ name: 'c_jap_takeo_fb' }).name, 'Takeo (body)');
  assert.equal(classifyHeadModel({ name: 'c_ger_richtofen_head' }).name, 'Richtofen (head)');
  assert.equal(classifyHeadModel({ name: 'c_ger_zombie_head2' }).name, 'Zombie head 2');
  assert.equal(headAllowsSkinTone('c_usa_dempsey_fb'), false);
  assert.equal(headAllowsSkinTone('c_ger_zombie_head1'), false);
  assert.equal(headAllowsSkinTone('c_usa_cia_mp_body_standard'), true);
  assert.equal(headAllowsSkinTone('hat-antlers'), true);
  assert.equal(acceptHeadId('c_jap_takeo_fb'), 'c_jap_takeo_fb');
  assert.equal(acceptHeadId('outfit'), 'outfit');
  assert.equal(acceptHeadId('C_USA_DEMPSEY_FB'), 'c_usa_dempsey_fb');
  assert.equal(acceptHeadId('<script>'), null);
  assert.equal(acceptHeadId('viewhands_usmc'), null);
  assert.equal(heads.some(row => row.id === 'c_takeo_headshot'), false);
  const groups = characterHeadOptions(assets);
  assert.equal(groups.Zombies.some(row => row.name === 'Takeo (body)'), true);
  assert.equal(groups['World at War'][0].id, 'charw_usa_raider_head');
  assert.equal(groups['Black Ops'][0].name, 'CIA');
});

test('a head attaches to the neck when the donor has no j_head, then fits the face', () => {
  const donor = { bones: ['j_neck'], bind: [bind(60)] };
  const target = { bones: ['j_head'], bind: [bind(62)] };
  const placed = retargetPlayerHead(THREE, [skin(60)], donor, target);
  assert.equal(placed[0].positions[2], 62);
  const body = [skin(70), skin(40, 'uniform')];
  const fitted = attachRetailHead(THREE, [skin(60)], { bones: ['j_head'], bind: [bind(60)] }, { bones: ['j_head'], bind: [bind(60)] }, body);
  assert.ok(Math.abs(fitted[0].positions[2] - 70.5) < 1);
  assert.throws(() => retargetPlayerHead(THREE, [skin(0)], { bones: ['j_spine4'], bind: [bind(0)] }, target), /neck/);
});
