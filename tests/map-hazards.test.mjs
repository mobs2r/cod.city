import test from 'node:test';
import assert from 'node:assert/strict';
import { createMapTriggers } from '../web/game/map-triggers.mjs';
import { createMapHazards } from '../web/game/map-hazards.mjs';

test('retail hurt volume kills on entry, not every frame, then rearms after exit', () => {
  const entities = [
    { classname: 'worldspawn' },
    { classname: 'trigger_hurt', model: '*1', origin: '0 0 -100', dmg: '3000', script_noteworthy: 'ragdoll_now' },
    { classname: 'trigger_multiple', model: '*2', origin: '0 0 0' },
  ];
  const brushModels = [null, { mins: [-100, -100, -100], maxs: [100, 100, 100] }, { mins: [-10, -10, -10], maxs: [10, 10, 10] }];
  const hits = [], triggers = createMapTriggers({ entities, brushModels });
  const hazards = createMapHazards({ triggers, entities, onHurt: hit => hits.push(hit) });
  assert.equal(hazards.count, 1);
  hazards.step([0, 0, 20]); hazards.step([0, 0, -50]); hazards.step([0, 0, -60]);
  assert.deepEqual(hits, [{ entity: 1, damage: 3000, position: [0, 0, -50], noteworthy: 'ragdoll_now' }]);
  hazards.step([0, 0, 20]); hazards.step([0, 0, -50]);
  assert.equal(hits.length, 2);
  hazards.reset(); hazards.step([0, 0, -50]);
  assert.equal(hits.length, 3);
});
