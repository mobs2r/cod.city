import test from 'node:test';
import assert from 'node:assert/strict';
import { createFiringRangeTargets } from '../web/game/firing-range-targets.mjs';

test('retail Firing Range targets animate draw and collision together and reset after a hit', () => {
  const poses = [], clips = [], events = [];
  const targets = createFiringRangeTargets({
    entities: [{ classname: 'script_brushmodel', targetname: 'fieldTarget_FrontLeft', model: '*15', origin: '369 -1020 -119', angles: '0 0 0' }, { classname: 'script_brushmodel', model: '*16', origin: '0 0 0' }],
    visuals: new Map([[15, { setPose: (...args) => poses.push(args) }]]),
    clip: { set: (...args) => clips.push(args) },
    onHit: event => events.push(event),
  });
  assert.equal(targets.count, 1);
  targets.step(.1);
  assert.deepEqual(poses.at(-1)[0].slice(1), [-1020, -119]);
  assert.equal(clips.at(-1)[1].solid, true);
  assert.equal(targets.hit({ entity: 'brush:15', point: [370, -1020, -100], normal: [0, 0, 1] }), true);
  assert.equal(targets.hit({ entity: 'brush:15' }), false);
  assert.equal(events.length, 1);
  targets.step(.1);
  assert.equal(clips.at(-1)[1].solid, false);
  for (let i = 0; i < 10; i++) targets.step(.1);
  assert.equal(clips.at(-1)[1].solid, true);
  assert.equal(poses.at(-1)[1][0], 0);
  assert.equal(targets.hit({ entity: 'brush:15', cosmetic: true }), true, 'a penetrating rifle round still trips the target');
});
