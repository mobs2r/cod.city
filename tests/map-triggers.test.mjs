import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMapTriggers } from '../web/game/map-triggers.mjs';

const brushModels = [{ mins: [-1e4, -1e4, -1e4], maxs: [1e4, 1e4, 1e4] }, { mins: [-50, -20, 0], maxs: [50, 20, 100] }];
const entities = [
  { classname: 'worldspawn' },
  { classname: 'trigger_multiple', targetname: 'beach_trig', model: '*1', origin: '1000 0 10' },
  { classname: 'trigger_multiple', targetname: 'turned', model: '*1', origin: '0 0 0', angles: '0 90 0' },
  { classname: 'trigger_radius', targetname: 'mortar', origin: '0 500 0', radius: '64', height: '128' },
  { classname: 'trigger_use', targetname: 'beach_trig', model: '*1', origin: '-1000 0 0' },
  { classname: 'script_model', targetname: 'beach_trig', model: 'prop' },
];

test('trigger bounds come from the brush model at the entity origin', () => {
  const t = createMapTriggers({ entities, brushModels });
  assert.equal(t.count, 4);
  const b = t.get('beach_trig');
  assert.deepEqual([b.mins, b.maxs, b.kind, b.model, b.index], [[950, -20, 10], [1050, 20, 110], 'brush', 1, 1]);
  assert.equal(t.getAll('beach_trig').length, 2, 'both triggers with that name, not the script_model');
  assert.deepEqual(t.get(4).classname, 'trigger_use');
  const r = t.get('turned'); assert.ok(Math.abs(r.mins[0] + 20) < 1e-9 && Math.abs(r.maxs[1] - 50) < 1e-9, 'rotated 90 degrees');
  assert.equal(t.containsPoint('beach_trig', [1000, 0, 50]), true); assert.equal(t.containsPoint('beach_trig', [-1000, 0, 50]), true);
  assert.equal(t.containsPoint('beach_trig', [0, 0, 50]), false); assert.equal(t.containsPoint('nope', [0, 0, 0]), false);
  assert.equal(t.containsPoint('mortar', [30, 530, 64]), true); assert.equal(t.containsPoint('mortar', [0, 500, 200]), false);
  assert.equal(t.all('trigger_radius').length, 1); assert.equal(t.get('missing'), null);
});
