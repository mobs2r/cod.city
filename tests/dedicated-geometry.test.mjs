import test from 'node:test';
import assert from 'node:assert/strict';
import { hitPlayerHulls } from '../runtime/dedicated/player-hulls.mjs';
import { readDedicatedBrushBounds, brushAxis } from '../runtime/dedicated/brush-bounds.mjs';
import { anglesToAxis } from '../web/game/kino-renderer.mjs';

test('dedicated player traces select nearest live supplied hull and respect server stance', () => {
  const p = (id, x, stance = 'stand') => ({ id, position: [x, 0, 0], stance });
  const ray = { start: [0, 0, 60], end: [1000, 0, 60] };
  const hit = hitPlayerHulls(ray, [p('far', 300), p('near', 100)]);
  assert.equal(hit.actorId, 'near'); assert.equal(hit.hitLocation, 'head'); assert.equal(hit.fraction, .085);
  assert.equal(hitPlayerHulls(ray, [p('ducked', 100, 'crouch')]), null);
  assert.equal(hitPlayerHulls({ start: [0, 0, 35], end: [1000, 0, 35] }, [p('prone', 100, 'prone')]), null);
  assert.equal(hitPlayerHulls({ start: [0, 100, 60], end: [1000, 100, 60] }, [p('miss', 100)]), null);
  assert.equal(hitPlayerHulls(ray, [p('behind', -100)]), null);
});

test('headless brush axes match the renderer for rotated collision entities', () => {
  for (const a of [[0, 0, 0], [0, 103, 0], [45, -90, 30], [180, 45, 270]]) assert.deepEqual(brushAxis(a), anglesToAxis(a));
});

test('resident brush bounds reader rejects invalid native data', () => {
  const bytes = new Uint8Array(1024), v = new DataView(bytes.buffer);
  const memory = { view: (start, size) => bytes.subarray(start, start + size) };
  v.setUint32(464, 1); v.setUint32(468, 512);
  for (let i = 0; i < 3; i++) { v.setFloat32(512 + 24 + i * 4, -10); v.setFloat32(512 + 36 + i * 4, 10); }
  assert.deepEqual(readDedicatedBrushBounds(memory, 0), [{ index: 0, mins: [-10, -10, -10], maxs: [10, 10, 10] }]);
  v.setFloat32(512 + 24, NaN); assert.throws(() => readDedicatedBrushBounds(memory, 0), /bounds/);
  v.setUint32(464, 5000); assert.throws(() => readDedicatedBrushBounds(memory, 0), /count/);
});
