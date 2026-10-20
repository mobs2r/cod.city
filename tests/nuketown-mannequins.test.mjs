import test from 'node:test';
import assert from 'node:assert/strict';
import { createNuketownMannequins } from '../web/game/nuketown-mannequins.mjs';
import { tracePenetratingShot } from '../web/game/bullet-penetration.mjs';

test('Nuketown mannequin head and arms detach independently while body and legs remain', async () => {
  const body = { classname: 'script_model', model: 'dest_mp_nuked_male_01_d0', origin: '0 0 0', angles: '0 0 0' };
  const visualCalls = [], parts = [], events = [];
  const surface = (min, max) => ({ visible: true, geometry: { attributes: { position: {} }, computeBoundingBox() {}, boundingBox: { min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] } } } });
  const [torso, head, left, right] = [surface([-6, -7, 0], [6, 7, 64]), surface([-3, -3, 62], [5, 3, 72]), surface([-3, 4, 37], [15, 10, 60]), surface([-3, -12, 41], [17, -6, 60])];
  const fakeVisual = { group: { children: [torso, head, left, right] }, setPose: (...args) => visualCalls.push(args) };
  const instance = createNuketownMannequins({ entities: [body], placed: new Map([[body, fakeVisual]]),
    session: { loadProp: name => ({ name, surfaces: [], images: new Map() }) },
    renderer: { addProp: model => { const part = { name: model.name, poses: [], removed: false, setPose(...args) { this.poses.push(args); }, remove() { this.removed = true; } }; parts.push(part); return part; } },
    onBreak: event => events.push(event),
  });
  assert.equal(instance.count, 1);
  const request = { start: [-100, 0, 70], end: [100, 0, 70] };
  const blocked = instance.trace(request, { fraction: .1, startSolid: false });
  assert.equal(blocked.entity, undefined);
  const hit = instance.trace(request, { fraction: 1, startSolid: false });
  assert.equal(hit.entity, 'mannequin:0');
  assert.equal(hit.part, 'head');
  assert.ok(hit.fraction < 1);
  const impacts = tracePenetratingShot({ trace: r => instance.trace(r, { fraction: 1, startSolid: false }), start: request.start, dir: [1, 0, 0], range: 200, mask: 0x2802831, weapon: 'ak47' });
  assert.equal(impacts[0].entity, 'mannequin:0');
  assert.equal(impacts[0].cosmetic, false);
  assert.equal(instance.hit({ ...hit, point: [-7, 0, 70], cosmetic: false }), true);
  assert.equal(instance.hit(hit), false);
  assert.equal(head.visible, false); assert.equal(torso.visible, true); assert.equal(left.visible, true); assert.equal(right.visible, true);
  assert.equal(events.length, 1);
  const leftHit = instance.trace({ start: [-100, 8, 50], end: [100, 8, 50] }, { fraction: 1 });
  assert.equal(leftHit.part, 'arm_left'); assert.equal(instance.hit(leftHit), true);
  assert.equal(left.visible, false); assert.equal(right.visible, true);
  const bodyHit = instance.trace({ start: [-100, 0, 20], end: [100, 0, 20] }, { fraction: 1 });
  assert.equal(bodyHit.part, 'body'); assert.equal(instance.hit(bodyHit), false); assert.equal(torso.visible, true);
  const rightHit = instance.trace({ start: [-100, -9, 50], end: [100, -9, 50] }, { fraction: 1 });
  assert.equal(rightHit.part, 'arm_right'); assert.equal(instance.hit(rightHit), true);
  assert.equal(right.visible, false); assert.equal(torso.visible, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(parts.map(p => p.name), ['dest_mp_nuked_male_01_head', 'dest_mp_nuked_male_01_arm_left', 'dest_mp_nuked_male_01_arm_right']);
  for (let i = 0; i < 51; i++) instance.step(.1);
  assert.ok(parts.every(p => p.removed));
  assert.equal(instance.trace(request, { fraction: 1 }).entity, undefined);
  assert.equal(torso.visible, true);
  instance.dispose();
});

test('female mannequin head uses its original low head surface, not the male hitbox', () => {
  const entity = { classname: 'script_model', model: 'dest_mp_nuked_female_02_d0', origin: '0 0 0', angles: '0 0 0' };
  const surface = (low, high) => ({ visible: true, geometry: { attributes: { position: {} }, computeBoundingBox() {}, boundingBox: {
    min: { x: low[0], y: low[1], z: low[2] }, max: { x: high[0], y: high[1], z: high[2] },
  } } });
  const [body, left, right, head] = [surface([-9, -7, 0], [5, 6, 59]), surface([-3, 4, 40], [15, 8, 57]),
    surface([-4, -9, 34], [6, -4, 56]), surface([-4, -4, 58], [6, 4, 68])];
  const system = createNuketownMannequins({ entities: [entity], placed: new Map([[entity, { group: { children: [body, left, right, head] } }]]),
    session: { loadProp: async () => ({ name: 'head', surfaces: [], images: new Map() }) },
    renderer: { addProp: () => ({ setPose() {}, remove() {} }) } });
  const shot = system.trace({ start: [-100, 0, 59], end: [100, 0, 59] }, { fraction: 1, startSolid: false });
  assert.equal(shot.part, 'head');
  assert.equal(system.hit({ ...shot, point: [-5, 0, 59] }), true);
  assert.equal(head.visible, false);
  assert.equal(body.visible, true);
  system.dispose();
});

test('crouched mannequin variants detach a low head and arm while retaining their body', () => {
  const entity = { classname: 'script_model', model: 'dest_mp_nuked_male_02_d0', origin: '0 0 0', angles: '0 0 0' };
  const surface = (low, high) => ({ visible: true, geometry: { attributes: { position: {} }, computeBoundingBox() {}, boundingBox: {
    min: { x: low[0], y: low[1], z: low[2] }, max: { x: high[0], y: high[1], z: high[2] },
  } } });
  const [body, head, left, right] = [surface([-13, -9, 0], [16, 9, 47]), surface([-11, -3, 45], [-3, 3, 55]),
    surface([-11, 5, 20], [7, 10, 43]), surface([-11, -10, 23], [10, -4, 43])];
  const system = createNuketownMannequins({ entities: [entity], placed: new Map([[entity, { group: { children: [body, head, left, right] } }]]),
    session: { loadProp: async () => ({ name: 'part', surfaces: [], images: new Map() }) },
    renderer: { addProp: () => ({ setPose() {}, remove() {} }) } });
  const headHit = system.trace({ start: [-100, 0, 50], end: [100, 0, 50] }, { fraction: 1, startSolid: false });
  assert.equal(headHit.part, 'head');
  assert.equal(system.hit(headHit), true);
  const armHit = system.trace({ start: [0, 100, 38], end: [0, -100, 38] }, { fraction: 1, startSolid: false });
  assert.equal(armHit.part, 'arm_left');
  assert.equal(system.hit(armHit), true);
  assert.equal(head.visible, false);
  assert.equal(left.visible, false);
  assert.equal(body.visible, true);
  assert.equal(right.visible, true);
  system.dispose();
});
