import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import { T4_XMODEL_LAYOUT, T5_XMODEL_LAYOUT } from '../web/runtime/native-xmodel.mjs';
import { describeViewmodelSkeleton, inferViewmodelActions, readViewmodelSkeleton, viewmodelClipRole } from '../web/runtime/wii-viewmodel.mjs';
import { fingerCurl, createViewmodelGrip } from '../web/game/viewmodel-grip.mjs';
import { presentedViewmodelFov, viewmodelConsolePresentation } from '../web/game/viewmodel-framing.mjs';
import { repairViewmodelNormals, tuneViewmodelMaterial, VIEWMODEL_NEAR, VIEWMODEL_FAR } from '../web/game/viewmodel-shading.mjs';

const NAMES = ['tag_view', 'j_shoulder_ri', 'j_elbow_ri', 'j_wrist_ri', 'j_index_ri_0', 'j_index_ri_1', 'j_index_ri_2', 'j_thumb_ri_0', 'tag_weapon', 'tag_flash'];

function memoryOf(bytes) {
  return { view(address, length) {
    if (!Number.isInteger(address) || address < 0 || address + length > bytes.length) throw new Error('viewmodel memory range');
    return bytes.subarray(address, address + length);
  } };
}

function putViewmodel(layout) {
  const bytes = new Uint8Array(4096);
  const data = new DataView(bytes.buffer);
  const nameAt = 256, idsAt = 320, parentsAt = 360, bindAt = 400;
  const name = 'viewhands_usmc';
  data.setUint32(0, nameAt);
  bytes[4] = NAMES.length; bytes[5] = 1; bytes[6] = 2;
  data.setUint32(8, idsAt);
  data.setUint32(12, parentsAt);
  data.setUint32(28, bindAt);
  for (let i = 0; i < name.length; i++) bytes[nameAt + i] = name.charCodeAt(i);
  NAMES.forEach((_, index) => data.setUint16(idsAt + index * 2, index + 1));
  // Parent distance 1 chains each bone to the previous one, except tag_weapon and tag_flash hang off the wrist.
  for (let index = 1; index < NAMES.length; index++) {
    const distance = NAMES[index] === 'tag_weapon' || NAMES[index] === 'tag_flash' ? index - 3 : 1;
    bytes[parentsAt + index - 1] = distance;
  }
  for (let bone = 0; bone < NAMES.length; bone++) {
    data.setFloat32(bindAt + bone * 32 + 12, 1); // quat w
    data.setFloat32(bindAt + bone * 32 + 16, bone);
    data.setFloat32(bindAt + bone * 32 + 28, 1);
  }
  return memoryOf(bytes);
}

test('retail Wii viewmodel skeletons keep finger chains and the weapon/view tags', () => {
  for (const layout of [T5_XMODEL_LAYOUT, T4_XMODEL_LAYOUT]) {
    const rig = readViewmodelSkeleton(putViewmodel(layout), 0, id => NAMES[id - 1], layout);
    assert.equal(rig.name, 'viewhands_usmc');
    assert.equal(rig.layout, layout.id);
    assert.equal(rig.surfaceStride, layout.surfaceStride);
    assert.deepEqual(rig.chains.ri.index, [4, 5, 6]);
    assert.deepEqual(rig.chains.ri.thumb, [7]);
    assert.equal(rig.tagWeapon.name, 'tag_weapon');
    assert.equal(rig.tagView.name, 'tag_view');
    assert.equal(rig.tagFlash.name, 'tag_flash');
    assert.equal(rig.hierarchy[4], 3);
    assert.equal(rig.hierarchy[rig.tagWeapon.index], 3);
    assert.equal(rig.fingerCount, 4);
  }
});

test('WaW and Black Ops viewmodel clip names map onto the weapon actions', () => {
  assert.equal(viewmodelClipRole('viewmodel_garand_reload_empty'), 'reload_empty');
  assert.equal(viewmodelClipRole('viewmodel_colt1911_sw_ads_up_zm'), 'ads_up');
  assert.equal(viewmodelClipRole('viewmodel_mp40_sprint_loop'), 'sprint');
  assert.equal(viewmodelClipRole('viewmodel_bar_pullout'), 'pullout');
  assert.equal(viewmodelClipRole('viewmodel_bar_putaway'), 'putaway');
  assert.equal(viewmodelClipRole('viewmodel_thompson_ads_fire'), 'ads_fire');
  const actions = inferViewmodelActions(['viewmodel_garand_idle', 'viewmodel_garand_fire', 'viewmodel_garand_reload', 'viewmodel_garand_ads_up', 'viewmodel_garand_sprint']);
  assert.equal(actions.idle, 'viewmodel_garand_idle');
  assert.equal(actions.fire, 'viewmodel_garand_fire');
  assert.equal(actions.ads_up, 'viewmodel_garand_ads_up');
  assert.equal(describeViewmodelSkeleton({ boneNames: ['tag_weapon_right', 'j_wrist_ri'], parents: [1], numRootBones: 1 }).tagWeapon.name, 'tag_weapon_right');
});

test('viewmodel cvars offset, mirror, hide and scale the authored FOV', () => {
  const left = viewmodelConsolePresentation({ viewmodel_fov: 60, viewmodel_offset_x: 1, viewmodel_offset_y: 2, viewmodel_offset_z: -1, cl_righthand: 0, r_drawviewmodel: 0 });
  assert.equal(left.hidden, true);
  assert.equal(left.rightHand, false);
  assert.deepEqual(left.offset, [1, -2, -1]);
  assert.equal(presentedViewmodelFov(60, 72), 60);
  assert.equal(presentedViewmodelFov(60, 65), 53);
  assert.equal(presentedViewmodelFov(undefined, 79), 79);
  assert.equal(VIEWMODEL_NEAR < 0.2 && VIEWMODEL_FAR > 400, true);
});

test('a viewmodel whose near faces point away from the camera is flipped, and its material receives the room', () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-2, 0, 0, -2, 1, 0, -2, 0, 1, 4, 0, 0, 4, 1, 0, 4, 0, 1], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0], 3));
  assert.equal(repairViewmodelNormals(geometry), true);
  assert.ok(geometry.attributes.normal.getX(0) < 0);
  const material = new THREE.MeshStandardMaterial({ color: 0x886644, metalness: 0.15, roughness: 0.78 });
  const env = new THREE.Texture();
  tuneViewmodelMaterial(material, env);
  assert.equal(material.envMap, env);
  assert.equal(material.userData.viewmodelTuned, true);
  tuneViewmodelMaterial(material, env);
  material.dispose(); env.dispose(); geometry.dispose();
});

test('fallback hands are a gloved finger chain that closes when the weapon fires', () => {
  const grip = createViewmodelGrip(THREE);
  const names = [];
  grip.root.traverse(node => { if (node.name) names.push(node.name); });
  for (const bone of ['j_wrist_ri', 'j_elbow_ri', 'j_index_ri_0', 'j_index_ri_1', 'j_index_ri_2', 'j_thumb_le_1', 'j_pinky_ri_2', 'tag_weapon']) assert.ok(names.includes(bone), bone);
  const view = new THREE.Group();
  grip.setAim(0, [], view, [10, -3.4, -3.9], [], { action: 'idle', clipTime: 0 });
  const at = name => grip.root.getObjectByName(name).getWorldPosition(new THREE.Vector3());
  const root = at('j_index_ri_0'), mid = at('j_index_ri_1'), tip = at('j_index_ri_2');
  assert.ok(Math.abs(root.distanceTo(mid) - 0.64) < 0.08, `proximal ${root.distanceTo(mid)}`);
  assert.ok(Math.abs(mid.distanceTo(tip) - 0.5) < 0.08, `middle ${mid.distanceTo(tip)}`);
  assert.equal(grip.root.getObjectByName('j_index_ri_1').parent, grip.root.getObjectByName('j_index_ri_0'));
  assert.ok(fingerCurl('fire', 0, 0, 'right') > fingerCurl('idle', 0, 0, 'right'));
  assert.ok(grip.root.userData.curl.right > fingerCurl('reload', 0, 0, 'left'));
  let pieces = 0;
  grip.root.traverse(node => { if (node.isMesh) pieces++; });
  assert.ok(pieces > 20, 'separate finger segments');
  grip.setAim(1, [], view, [10, -3.4, -3.9], [], { action: 'ads_up', clipTime: 0.1 });
  assert.equal(grip.root.userData.curl.action, 'ads_up');
  grip.dispose();
});
