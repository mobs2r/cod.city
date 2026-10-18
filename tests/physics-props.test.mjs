import test from 'node:test';
import assert from 'node:assert/strict';
import { isLooseProp, createLooseProps } from '../web/game/physics-props.mjs';

function floorTrace(request) {
  const start = request.start, end = request.end;
  if (end[0] > 30) return { fraction: Math.max(0, (30 - start[0]) / (end[0] - start[0] || 1)), startSolid: start[0] > 30, normal: [-1, 0, 0] };
  if (end[2] >= start[2]) return { fraction: 1, startSolid: false, normal: [0, 0, 1] };
  const ground = 0;
  if (start[2] <= ground) return { fraction: 0, startSolid: true, normal: [0, 0, 1] };
  const fraction = (start[2] - ground) / (start[2] - end[2]);
  return { fraction: fraction >= 0 && fraction <= 1 ? fraction : 1, startSolid: false, normal: [0, 0, 1] };
}

test('only loose set dressing is simulated', () => {
  assert.equal(isLooseProp({ name: 'com_plastic_crate', scale: 1 }), true);
  assert.equal(isLooseProp({ name: 'furniture_chair_metal' }), true);
  assert.equal(isLooseProp({ name: 'com_barrel_blue' }), true);
  assert.equal(isLooseProp({ name: 'com_trashcan_metal' }), true);
  assert.equal(isLooseProp({ model: 'lawnchair_01' }), true);
  assert.equal(isLooseProp({ name: 'vehicle_truck' }), false);
  assert.equal(isLooseProp({ name: 'mp_nuked_house' }), false);
  assert.equal(isLooseProp({ name: 'fence_chain' }), false);
  assert.equal(isLooseProp({ name: 'com_plastic_crate', scale: 12 }), false);
});

test('a nuketown crate falls to the floor, stays there, and slides when a player shoves it', () => {
  const placed = [];
  const props = createLooseProps({
    trace: floorTrace,
    placements: [
      { name: 'com_plastic_crate', origin: [0, 0, 40], place: origin => placed.push(origin.slice()) },
      { name: 'vehicle_bus_nuketown', origin: [80, 0, 0] },
      { name: 'mp_nuked_house_yellow', origin: [0, 200, 0] },
    ],
  });
  assert.equal(props.count, 1);
  for (let i = 0; i < 180; i++) props.step(1 / 60, []);
  const crate = props.bodies[0];
  assert.ok(crate.origin[2] < 1, `crate still floating at ${crate.origin[2]}`);
  assert.equal(crate.asleep, true);
  assert.ok(placed.length > 0);
  const before = crate.origin[0];
  props.step(1 / 60, [{ position: [0, 0, 0] }]);
  for (let i = 0; i < 30; i++) props.step(1 / 60, []);
  assert.ok(crate.origin[0] > before + 1, 'player shove should move the crate');
  assert.ok(crate.origin[0] < 30, 'the crate should stop on the wall');
});
