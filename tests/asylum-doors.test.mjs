import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAsylumDoors, traceSlab, doorSlabs } from '../web/game/asylum-doors.mjs';
import { createKinoEconomy } from '../web/game/kino-economy.mjs';

const nodes = [{ origin: [0, 0, 0] }, { origin: [200, 0, 0] }, { origin: [0, 40, 0] }, { origin: [200, 40, 0] }, { origin: [0, 600, 0] }, { origin: [200, 600, 0] }];
const blockers = { blockers: [{ id: 'door:enter_area2_zone', links: [[0, 1], [2, 3], [4, 5]] }] };
const doors = [{ flag: 'enter_area2_zone', zone: 'area2_zone', cost: 750, origin: [100, 0, 0], links: 3 }];
const open = { fraction: 1, startSolid: false, allSolid: false, normal: [0, 0, 1] };
const hull = { mins: [-15, -15, 0], maxs: [15, 15, 70] };

test('asylum doors: one slab per crossing (close ones merged) that blocks the player until bought', () => {
  assert.equal(doorSlabs(blockers.blockers[0].links, nodes).length, 2);
  const opened = [], d = createAsylumDoors({ doors, blockers, nodes, onOpen: x => opened.push(x.flag) });
  const walk = d.trace({ start: [40, 0, 1], end: [160, 0, 1], ...hull }, open);
  assert.ok(walk.fraction < .5 && walk.fraction > 0, `stopped at ${walk.fraction}`);
  assert.ok(Math.abs(walk.normal[0] + 1) < 1e-6, 'pushes back toward the start');
  assert.equal(d.trace({ start: [40, 300, 1], end: [160, 300, 1], ...hull }, open).fraction, 1, 'nothing between crossings');
  const economy = createKinoEconomy({ start: 500 });
  assert.equal(d.interactables[0].use({ economy }).reason, 'no_money');
  economy.add(500);
  assert.equal(d.interactables[1].use({ economy }).bought, true, 'any crossing sells the door');
  assert.deepEqual([...d.flags], ['enter_area2_zone']); assert.deepEqual(opened, ['enter_area2_zone']); assert.equal(economy.points, 250);
  assert.equal(d.trace({ start: [40, 0, 1], end: [160, 0, 1], ...hull }, open).fraction, 1, 'open door lets the player through');
  assert.equal(d.interactables.every(i => !i.enabled()), true);
});

test('slab trace: starting inside is solid, passing over the top is clear', () => {
  const slab = { origin: [0, 0, 0], yaw: Math.PI / 2, width: 112, depth: 16, height: 104 };
  assert.equal(traceSlab({ start: [0, 0, 10], end: [0, 0, 20], ...hull }, slab).startSolid, true);
  assert.equal(traceSlab({ start: [0, -100, 200], end: [0, 100, 200], ...hull }, slab), null);
  const r = traceSlab({ start: [0, -100, 10], end: [0, 100, 10], ...hull }, slab);
  assert.ok(r && Math.abs(r.normal[1] + 1) < 1e-6, JSON.stringify(r));
});
