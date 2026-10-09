import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDoors } from '../web/game/kino-doors.mjs';
import { createKinoPower } from '../web/game/kino-pap.mjs';
import { createKinoEconomy } from '../web/game/kino-economy.mjs';
import { createEntityCollision } from '../web/game/kino-entity-collision.mjs';
import { anglesToAxis } from '../web/game/kino-renderer.mjs';

// Shapes from build/kino-map.json (original MapEnts).
const DOORS = [
  { target: 'dining_room_door', triggers: [{ origin: [1444, 904, 41], model: 34, cost: 1250, kind: 'default', flags: ['dining_to_dressing'] }],
    pieces: [{ model: 32, origin: [1390, 902, 37], angles: [0, 0, 0], kind: 'rotate', scriptAngles: [0, 260, 0], scriptVector: null, time: 1 }, { model: 33, origin: [1498, 902, 37], angles: [0, 0, 0], kind: 'rotate', scriptAngles: [0, 165, 0], scriptVector: null, time: 1 }] },
  { target: 'backstage_door', triggers: [{ origin: [-830, 1274, 35], model: 15, cost: 1250, kind: 'default', flags: ['magic_box_west_balcony2'] }, { origin: [-1155, 1430, 222], model: 16, cost: 1250, kind: 'default', flags: ['magic_box_west_balcony2'] }],
    pieces: [{ model: 29, origin: [-842, 1242, 36], angles: [0, 0, 0], kind: 'rotate', scriptAngles: [0, 105, 0], scriptVector: null, time: 1 }, { model: 36, origin: [-836, 1274, 36], angles: [0, 0, 0], kind: 'clip', scriptAngles: null, scriptVector: null, time: 1 }] },
  { target: 'theater_to_foyer_door', triggers: [{ origin: [1, -515, 122], model: 31, cost: 750, kind: 'electric_door', flags: [] }],
    pieces: [{ model: 46, origin: [60, -194, 44], angles: [0, 0, 0], kind: 'rotate', scriptAngles: [0, 103, 0], scriptVector: null, time: 1 }] },
];
const MAP = { power: { origin: [0, 0, 0], handle: { origin: [0, 0, 0], angles: [0, 0, 0] } } };
const run = (d, s, touching) => { for (let t = 0; t < s; t += 1 / 60) d.step(1 / 60, { touching }); };

test('door_buy pays the MapEnts cost, rotates pieces by the shortest delta and sets zone flags', () => {
  const doors = createDoors({ doors: DOORS }), economy = createKinoEconomy({ start: 1000 });
  const trig = doors.interactables.find(i => i.label.includes('dining'));
  assert.match(trig.hint(), /\[Cost: 1250\]/);
  assert.equal(trig.use({ economy }).reason, 'no_money');
  economy.add(500); assert.equal(trig.use({ economy }).bought, true); assert.equal(economy.points, 250);
  assert.ok(doors.flags.has('dining_to_dressing'));
  run(doors, .5, () => true);
  const g = doors.groups.find(x => x.target === 'dining_room_door');
  assert.ok(Math.abs(g.pieces[0].pose.angles[1] - -50) < 2.5, 'RotateTo 260 from 0 goes -100 over 1 s');
  assert.equal(g.pieces[0].solid, false, 'NotSolid while moving');
  run(doors, 1, () => true); assert.equal(g.pieces[0].solid, false, 'door_solid_thread waits while the player touches it');
  run(doors, 1.1, () => false); assert.equal(g.pieces[0].solid, true);
  assert.ok(Math.abs(g.pieces[1].pose.angles[1] - 165) < 1e-6);
  assert.equal(trig.enabled(), false);
});

test('triggers sharing a target open together; clips never become solid again', () => {
  const doors = createDoors({ doors: DOORS }), economy = createKinoEconomy({ start: 5000 });
  const [a, b] = doors.interactables.filter(i => i.label.includes('backstage'));
  a.use({ economy }); run(doors, 2.5, () => false);
  assert.equal(b.enabled(), false, 'all_trigs trigger_off');
  const g = doors.groups.find(x => x.target === 'backstage_door');
  assert.deepEqual(g.pieces.map(p => [p.kind, p.solid]), [['rotate', true], ['clip', false]]);
  assert.equal(economy.points, 3750);
});

test('electric doors need power and open at power_on', () => {
  const power = createKinoPower(MAP), doors = createDoors({ doors: DOORS, power }), economy = createKinoEconomy({ start: 5000 });
  const trig = doors.interactables.find(i => i.label.includes('theater_to_foyer'));
  assert.equal(trig.use({ economy }).reason, 'need_power'); assert.equal(economy.points, 5000);
  power.interactable.use();
  assert.equal(doors.groups.find(x => x.target === 'theater_to_foyer_door').open, true);
});

test('entity clipping combines world and brush entity traces like SV_ClipMoveToEntities', () => {
  const calls = [];
  const clip = createEntityCollision({
    traceWorld: () => ({ fraction: .9, normal: [0, 0, 1], startSolid: false, allSolid: false }),
    traceModel: r => { calls.push(r.model); return r.model === 46 ? { fraction: .5, normal: [0, -1, 0], startSolid: false, allSolid: false } : { fraction: 1, normal: [0, 0, 0], startSolid: false, allSolid: false }; },
    brushModels: [{ index: 46, mins: [-60, -2, -52], maxs: [60, 2, 52] }, { index: 99, mins: [-10, -10, -10], maxs: [10, 10, 10] }], anglesToAxis });
  clip.add('door', { model: 46, origin: [60, -194, 44] }); clip.add('far', { model: 99, origin: [5000, 5000, 0] });
  const hit = clip.trace({ start: [60, -260, 60], end: [60, -130, 60], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 1 });
  assert.equal(hit.fraction, .5); assert.equal(hit.entity, 'door'); assert.deepEqual(calls, [46], 'broadphase skips entities outside the sweep');
  clip.set('door', { solid: false });
  assert.equal(clip.trace({ start: [60, -260, 60], end: [60, -130, 60] }).fraction, .9);
});
