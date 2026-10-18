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
test('six native gun and optic ADS measurements remain in the animated mount frame', async t => {
  let catalog;
  try { catalog = JSON.parse(await readFile(new URL('../.runtime/customization/catalog.json', import.meta.url))); }
  catch (e) { if (e.code === 'ENOENT') return t.skip('Build the local verified armory first.'); throw e; }
  for (const id of ['m1911_zm', 'mp5k_zm', 'mp40_zm', 'ray_gun_zm', 'galil_zm', 'aug_acog_zm']) {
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
      const selected = measured.source === 'mesh-fallback' ? points : posedSightPoints(THREE, root, rig.meshes, { part: optic ? 'optic' : 'iron' });
      const rearX = selected.reduce((min, p) => Math.min(min, applyQuat(fix.q, p)[0] + fix.t[0] + 10), Infinity);
      assert.ok(rearX >= 6 - 1e-5, id + ' sight geometry stays in front of the camera');
      t.diagnostic(id + ': ' + measured.source + ', mount correction ' + fix.t.map(n => n.toFixed(3)).join(', '));
    } finally { rig.dispose(); material.dispose(); }
  }
});
