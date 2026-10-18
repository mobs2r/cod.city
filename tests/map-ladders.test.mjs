import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLadderVolumes, resolveLadderVolumes, withLadderVolumes, LADDER_CONTENTS } from '../web/game/map-ladders.mjs';

test('entity ladders respect model bounds and rotation', () => {
  const [box] = detectLadderVolumes({ entities: [{ model: 'tower_ladder', origin: '100 200 0', angles: '0 90 0' }], modelBounds: () => ({ mins: [-2, -10, 0], maxs: [2, 10, 100] }) });
  assert.deepEqual(box.mins, [74, 182, -8]);
  assert.deepEqual(box.maxs, [126, 218, 108]);
});

test('ladder volumes affect probes without making new solid walls', () => {
  const clear = { fraction: 1, normal: [0, 0, 1], startSolid: false, allSolid: false, contents: 0 };
  const trace = withLadderVolumes(() => clear, [{ mins: [-5, -5, 0], maxs: [5, 5, 100] }]);
  const query = { start: [-20, 0, 50], end: [20, 0, 50], mask: 1 };
  assert.equal(trace(query), clear);
  const hit = trace({ ...query, mask: LADDER_CONTENTS });
  assert.equal(hit.contents & LADDER_CONTENTS, LADDER_CONTENTS);
  assert.equal(hit.fraction, .375);
  assert.deepEqual(hit.normal, [-1, 0, 0]);
});

test('native ladder hits are retained and absent maps get no invented climb', () => {
  const hit = { fraction: .1, normal: [1, 0, 0], contents: LADDER_CONTENTS };
  const trace = withLadderVolumes(() => hit, [{ mins: [-5, -5, 0], maxs: [5, 5, 100] }]);
  assert.equal(trace({ start: [-20, 0, 50], end: [20, 0, 50], mask: LADDER_CONTENTS }).fraction, .1);
  assert.deepEqual(resolveLadderVolumes({ map: 'mp_nuked' }).volumes, []);
});
