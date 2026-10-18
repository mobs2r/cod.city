import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignSightLine, applyQuat, posedSightPoints, measurePosedSights, sightLineFromPoints, weaponAdsProfile, applyAdsProfile } from '../web/game/sight-alignment.mjs';
import * as THREE from '../web/vendor/three/three.module.js';
import { viewmodelFov } from '../web/game/viewmodel-framing.mjs';

test('a tilted sight line rotates onto +X and the camera ray', () => {
  const rear = [1, 2, -1], front = [11, 3.5, 1];
  const fix = alignSightLine(rear, front, [3.4, 3.9]);
  assert.ok(fix);
  const delta = [front[0] - rear[0], front[1] - rear[1], front[2] - rear[2]];
  const spun = applyQuat(fix.q, delta);
  const len = Math.hypot(...delta);
  assert.ok(Math.abs(spun[0] - len) < 1e-4, `forward ${spun}`);
  assert.ok(Math.abs(spun[1]) < 1e-4 && Math.abs(spun[2]) < 1e-4);
  const placed = applyQuat(fix.q, rear).map((n, i) => n + fix.t[i]);
  assert.ok(Math.abs(placed[1] - 3.4) < 1e-4 && Math.abs(placed[2] - 3.9) < 1e-4, `ray ${placed}`);
});

test('sight points come from the high rear and the high front of the mesh', () => {
  const points = [];
  for (let x = 0; x <= 12; x += 1) points.push([x, 0, 0.2]);
  points.push([1, 0.4, 5], [11, -0.2, 3.5]);
  const fix = sightLineFromPoints(points, [3.4, 3.9]);
  assert.ok(fix);
  const rear = applyQuat(fix.q, [1, 0.4, 5]).map((n, i) => n + fix.t[i]);
  const front = applyQuat(fix.q, [11, -0.2, 3.5]).map((n, i) => n + fix.t[i]);
  assert.ok(Math.abs(rear[1] - 3.4) < 1e-3 && Math.abs(front[1] - 3.4) < 1e-3);
  assert.ok(Math.abs(rear[2] - 3.9) < 1e-3 && Math.abs(front[2] - 3.9) < 1e-3);
  assert.ok(front[0] > rear[0]);
});

test('a sight correction that would spin the weapon is rejected', () => {
  assert.equal(alignSightLine([0, 0, 0], [0, 8, 0], [0, 0]), null);
  assert.equal(sightLineFromPoints([[0, 0, 0], [1, 0, 0]], [0, 0]), null);
});

test('ADS measurement includes the weapon tag and hand origin, but excludes the outer camera mount', () => {
  const scene = new THREE.Group(), mount = new THREE.Group(), root = new THREE.Group(), tag = new THREE.Group();
  scene.position.set(200, 100, 50); scene.rotation.z = .4;
  mount.position.set(10, -3.4, -3.9); mount.rotation.y = .1;
  root.position.set(-10, 3.4, 3.9); tag.position.set(12, -2, -4);
  scene.add(mount); mount.add(root); root.add(tag);
  const geometry = new THREE.BufferGeometry(), source = [];
  for (let x = 0; x <= 12; x++) source.push(x, 0, 0);
  source.push(1, 0, 2, 11, 0, 2);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(source, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(source.length / 3 * 4).fill(0), 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: source.length / 3 * 4 }, (_, i) => i % 4 === 0 ? 1 : 0), 4));
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial()), bone = new THREE.Bone();
  mesh.add(bone); mesh.bind(new THREE.Skeleton([bone])); tag.add(mesh);
  const points = posedSightPoints(THREE, root, [mesh]);
  assert.ok(Math.abs(points.at(-1)[1] - 1.4) < 1e-5);
  assert.ok(Math.abs(points.at(-1)[2] - 1.9) < 1e-5);
  const fix = sightLineFromPoints(points, [3.4, 3.9]);
  assert.ok(fix);
  for (const point of points.slice(-2)) {
    const aligned = applyQuat(fix.q, point).map((n, i) => n + fix.t[i]);
    assert.ok(Math.abs(aligned[1] - 3.4) < 1e-5);
    assert.ok(Math.abs(aligned[2] - 3.9) < 1e-5);
  }
  mesh.skeleton.dispose(); geometry.dispose(); mesh.material.dispose();
});

test('optic and bulky-gun framing blend smoothly and reject invalid blend inputs', () => {
  assert.equal(weaponAdsProfile('aug_acog_zm').optic, true);
  assert.equal(viewmodelFov('aug_acog_zm', 1), 50);
  assert.equal(viewmodelFov('ray_gun_zm', 0), 84);
  assert.equal(viewmodelFov('mp5k_zm', 0), 79);
  assert.equal(viewmodelFov('mp5k_zm', .5), 72);
  assert.equal(viewmodelFov('mp5k_zm', NaN), 79);
  assert.equal(viewmodelFov('m1911_zm', 2), 65);
});

test('native sight attachments exclude a high stock and hidden optic from iron alignment', () => {
  const root = new THREE.Group(), geometry = new THREE.BufferGeometry();
  const points = Array.from({ length: 13 }, (_, x) => [x, 0, 2]);
  points.push([0, 0, 9], [12, 0, 7]); // Gun body must not become the sight line.
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(points.flatMap((_, i) => [i < 13 ? 1 : 0, 0, 0, 0]), 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(points.flatMap(() => [1, 0, 0, 0]), 4));
  const body = new THREE.Bone(), sight = new THREE.Bone(); sight.name = 'tag_iron_sights'; body.add(sight);
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
  mesh.add(body); mesh.bind(new THREE.Skeleton([body, sight])); root.add(mesh);
  try {
    const measured = measurePosedSights(THREE, root, [mesh], [0, 0]);
    assert.equal(measured.source, 'native-sight-geometry'); assert.equal(measured.points, 13);
    assert.deepEqual(measured.fix.q, [0, 0, 0, 1]); assert.deepEqual(measured.fix.t, [0, 0, -2]);
    assert.equal(measurePosedSights(THREE, root, [mesh], [0, 0], { cameraX: 0 }).fix.t[0], 6);
    assert.equal(measurePosedSights(THREE, root, [mesh], [0, 0], { cameraX: 100 }).fix, null, 'excessive forward corrections fail closed');
    mesh.visible = false;
    assert.equal(measurePosedSights(THREE, root, [mesh], [0, 0]).fix, null);
    mesh.visible = true; sight.name = 'j_gun';
    assert.equal(measurePosedSights(THREE, root, [mesh], [0, 0]).source, 'mesh-fallback');
  } finally { mesh.skeleton.dispose(); geometry.dispose(); mesh.material.dispose(); }
});

test('an optional profile nudge never mutates a shared sight measurement', () => {
  const fix = { q: [0, 0, 0, 1], t: [0, 1, 2] };
  const adjusted = applyAdsProfile(fix, { nudge: [.5, 1] });
  assert.deepEqual(adjusted.t, [0, 1.5, 3]);
  assert.deepEqual(fix.t, [0, 1, 2]);
  assert.equal(applyAdsProfile(null, {}), null);
});
