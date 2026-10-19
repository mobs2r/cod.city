import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import { clusterStaticPlacements, createStaticPropBatch } from '../web/game/static-prop-batches.mjs';
import { staticPlacementMatrix } from '../web/game/kino-renderer.mjs';
import { placeNativeStaticModels } from '../web/game/native-scene-props.mjs';
const placement = (x, axis = [[2, 0, 0], [0, 2, 0], [0, 0, 2]]) => ({ name: 'test', origin: [x, 0, 0], axis, scale: 2 });

test('static prop clusters are spatially bounded, capped and exclude mirrors', () => {
  const mirrored = placement(8, [[-1, 0, 0], [0, 1, 0], [0, 0, 1]]), invalid = placement(NaN);
  const { batches, singles } = clusterStaticPlacements([...Array.from({ length: 130 }, (_, i) => placement(i)), placement(2000), mirrored, invalid]);
  assert.deepEqual(batches.map(b => b.length), [64, 64, 2]);
  assert.equal(singles.length, 3); assert.ok(singles.includes(mirrored)); assert.ok(singles.includes(invalid));
});

test('instanced matrices retain authored scale once and blending stays unbatched', () => {
  const g = new THREE.BoxGeometry(), m = new THREE.MeshLambertMaterial(), p = [placement(0), placement(30)];
  try {
    const batch = createStaticPropBatch(THREE, [{ g, m }], p, staticPlacementMatrix), matrix = new THREE.Matrix4();
    assert.equal(batch.count, 2); batch.group.children[0].getMatrixAt(1, matrix);
    assert.deepEqual(matrix.elements, new THREE.Matrix4().set(...staticPlacementMatrix(p[1].origin, p[1].axis)).elements);
    assert.ok(batch.group.children[0].boundingSphere.containsPoint(new THREE.Vector3(30, 0, 0)));
    batch.dispose(); m.transparent = true;
    assert.equal(createStaticPropBatch(THREE, [{ g, m }], p, staticPlacementMatrix), null);
    m.transparent = false; m.depthWrite = false;
    assert.equal(createStaticPropBatch(THREE, [{ g, m }], p, staticPlacementMatrix), null);
  } finally { g.dispose(); m.dispose(); }
});

test('loose props keep movable ordinary instances, never immutable batches', async () => {
  const moved = [], grouped = [], renderer = { stats: {}, addProp() { return { setPlacement(origin) { moved.push(origin); } }; }, addStaticProps(_model, placements) { grouped.push(...placements); return { instances: [], batches: [{ count: placements.length }] }; } };
  const world = { staticModels: [placement(0), placement(10), placement(20)] };
  const result = await placeNativeStaticModels({ renderer, world, session: { loadCharacter() { return { name: 'test', surfaces: [] }; } }, loose: p => p.origin[0] === 10 });
  assert.equal(result.loose.length, 1); assert.equal(grouped.length, 2); assert.equal(renderer.stats.staticModelPlacements, 3);
  result.loose[0].place([15, 0, 0]); assert.deepEqual(moved.at(-1), [15, 0, 0]);
});

test('streamed static models load with bounded concurrency and retain placement order', async () => {
  const waiting = [], placed = [], world = { staticModels: Array.from({ length: 6 }, (_, i) => ({ ...placement(i), name: `prop_${i}` })) };
  const session = {
    loadCharacter() { throw new Error('streamed'); },
    loadProp(name) { return new Promise(resolve => waiting.push({ name, resolve })); },
  };
  const renderer = { stats: {}, addStaticProps(model, entries) { placed.push(model.name); return { instances: [], batches: [] }; } };
  const pending = placeNativeStaticModels({ renderer, session, world });
  assert.equal(waiting.length, 4, 'first four streams begin without waiting on each other');
  waiting.splice(0, 4).forEach(({ name, resolve }) => resolve({ name, surfaces: [] }));
  await Promise.resolve();
  assert.equal(waiting.length, 2, 'remaining streams begin as slots are released');
  waiting.splice(0).forEach(({ name, resolve }) => resolve({ name, surfaces: [] }));
  const report = await pending;
  assert.equal(report.placements, 6);
  assert.deepEqual(placed, world.staticModels.map(model => model.name));
});
