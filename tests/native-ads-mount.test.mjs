import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from '../web/vendor/three/three.module.js';
import { createWeaponRig } from '../web/game/weapon-rig.mjs';
import { createMotionSampler, viewmodelActions } from '../web/game/viewmodel-motion.mjs';
import { handViewOrigin } from '../web/game/viewmodel-hands.mjs';
import { posedSightPoints, measurePosedSights, weaponAdsProfile, applyQuat } from '../web/game/sight-alignment.mjs';

const asset = (route, ext) => new URL('../.runtime/customization/' + route.split('/').pop() + ext, import.meta.url);
const motion = async entry => {
  const pack = JSON.parse(await readFile(asset(entry.route, '.json'))), bytes = await readFile(asset(entry.dataRoute, '.bin'));
  const data = Float32Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readFloatLE(i * 4));
  return { pack, actions: viewmodelActions(pack), sample: createMotionSampler(pack, data) };
};
test('native pistol, rifle, SMG, shotgun, LMG, wonder-weapon and optic ADS mounts stay in frame', async t => {
  let catalog;
  try { catalog = JSON.parse(await readFile(new URL('../.runtime/customization/catalog.json', import.meta.url))); }
  catch (e) { if (e.code === 'ENOENT') return t.skip('Build the local verified armory first.'); throw e; }
  for (const id of ['m1911_zm', 'm1911_upgraded_zm', 'm14_zm', 'm16_zm', 'ak74u_zm', 'mp5k_zm', 'mp40_zm', 'mpl_zm', 'pm63_zm', 'cz75dw_zm', 'ithaca_zm', 'spas_zm', 'aug_acog_zm', 'galil_zm', 'commando_zm', 'hk21_zm', 'ray_gun_zm', 'thundergun_zm']) {
    const entry = catalog.weapons.find(w => w.id === id);
    assert.ok(entry?.motion && entry?.handMotion, id + ' native tracks');
    const [hands, weapon, bundle] = await Promise.all([motion(entry.handMotion), motion(entry.motion), readFile(asset(entry.route, '.json')).then(JSON.parse)]);
    const material = new THREE.MeshBasicMaterial(), rig = createWeaponRig(THREE, bundle, material), root = new THREE.Group();
    rig.bones.forEach((bone, i) => { bone.name = weapon.pack.boneNames[i]; });
    try {
      const aimed = hands.pack.clips.find(c => c.name === hands.actions.ads_up);
      const idle = hands.sample.sample(hands.actions.idle, 0).slice();
      const pose = hands.sample.sample(aimed.name, aimed.duration), tag = hands.pack.boneNames.indexOf('tag_weapon');
      root.position.set(...handViewOrigin(id, idle.slice(tag * 8 + 4, tag * 8 + 7), 1)); root.add(rig.root);
      rig.root.matrixAutoUpdate = false;
      rig.root.matrix.compose(new THREE.Vector3().fromArray(pose, tag * 8 + 4), new THREE.Quaternion().fromArray(pose, tag * 8).normalize(), new THREE.Vector3(1, 1, 1));
      const ads = weapon.pack.clips.find(c => c.name === weapon.actions.ads_up);
      rig.applyPose(weapon.sample.sample(ads.name, ads.duration));
      const points = posedSightPoints(THREE, root, rig.meshes);
      assert.ok(points.length > 8, id + ' posed vertices');
      const optic = !!weaponAdsProfile(id)?.optic;
      const measured = measurePosedSights(THREE, root, rig.meshes, [3.4, 3.9], { optic, cameraX: -10 }), fix = measured.fix;
      assert.ok(fix, id + ' has a bounded sight correction');
      assert.ok([...fix.q, ...fix.t].every(Number.isFinite));
      const rearX = applyQuat(fix.q, measured.anchor)[0] + fix.t[0] + 10;
      assert.ok(rearX >= 6 - 1e-5, id + ' selected rear sight stays in front of the camera');
      t.diagnostic(id + ': ' + measured.source + ', mount correction ' + fix.t.map(n => n.toFixed(3)).join(', '));
    } finally { rig.dispose(); material.dispose(); }
  }
});
