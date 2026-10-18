import test from 'node:test';
import assert from 'node:assert/strict';
import { createNuketownMannequins } from '../web/game/nuketown-mannequins.mjs';
import { tracePenetratingShot } from '../web/game/bullet-penetration.mjs';

test('Nuketown mannequin shots are occluded by the map and spawn timed head/arm debris', async () => {
  const body = { classname: 'script_model', model: 'dest_mp_nuked_male_01_d0', origin: '0 0 0', angles: '0 0 0' };
  const visualCalls = [], parts = [], events = [];
  const fakeVisual = { setPose: (...args) => visualCalls.push(args) };
  const instance = createNuketownMannequins({ entities: [body], placed: new Map([[body, fakeVisual]]),
    session: { loadProp: name => ({ name, surfaces: [], images: new Map() }) },
    renderer: { addProp: model => { const part = { name: model.name, poses: [], removed: false, setPose(...args) { this.poses.push(args); }, remove() { this.removed = true; } }; parts.push(part); return part; } },
    onBreak: event => events.push(event),
  });
  assert.equal(instance.count, 1);
  const request = { start: [-100, 0, 40], end: [100, 0, 40] };
  const blocked = instance.trace(request, { fraction: .1, startSolid: false });
  assert.equal(blocked.entity, undefined);
  const hit = instance.trace(request, { fraction: 1, startSolid: false });
  assert.equal(hit.entity, 'mannequin:0');
  assert.ok(hit.fraction < 1);
  const impacts = tracePenetratingShot({ trace: r => instance.trace(r, { fraction: 1, startSolid: false }), start: request.start, dir: [1, 0, 0], range: 200, mask: 0x2802831, weapon: 'ak47' });
  assert.equal(impacts[0].entity, 'mannequin:0');
  assert.equal(impacts[0].cosmetic, false);
  assert.equal(instance.hit({ ...hit, point: [-17, 0, 40], cosmetic: false }), true);
  assert.equal(instance.hit(hit), false);
  assert.equal(visualCalls.at(-1)[2], false);
  assert.equal(events.length, 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(parts.map(p => p.name), ['dest_mp_nuked_male_01_head', 'dest_mp_nuked_male_01_arm_left', 'dest_mp_nuked_male_01_arm_right']);
  for (let i = 0; i < 51; i++) instance.step(.1);
  assert.ok(parts.every(p => p.removed));
  assert.equal(instance.trace(request, { fraction: 1 }).entity, undefined);
  instance.dispose();
});
