import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceSnowflake, createMapSnow } from '../web/game/map-snow.mjs';

test('snow drifts with wind, falls under gravity and respects traced roofs', () => {
  const flake = advanceSnowflake({ x: 0, y: 0, z: 100, vx: 0, vy: 2, vz: -40 }, .1, 20);
  assert.ok(flake.x > 0 && flake.y > 0 && flake.z < 100 && flake.vz < -40);
  const scene = { add() {}, remove() {} }, geometry = [], traces = [];
  class BufferGeometry { setAttribute(_, value) { this.attribute = value; geometry.push(this); } dispose() {} }
  class BufferAttribute { constructor(array) { this.array = array; } setUsage() {} }
  class PointsMaterial { dispose() {} }
  class Points { constructor(g) { this.geometry = g; } }
  const snow = createMapSnow({ THREE: { BufferGeometry, BufferAttribute, PointsMaterial, Points, DynamicDrawUsage: 1 }, scene,
    trace: request => { traces.push(request); return { fraction: .5, startSolid: false }; }, random: () => .5, count: 2 });
  snow.step(.1, [0, 0, 0]);
  assert.equal(traces.length, 2);
  assert.ok(geometry[0].attribute.array[2] >= 150, 'flake is above traced roof');
  snow.dispose();
});
