import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBarriers, rebuildCap, BOARD_REPAIR_SECONDS } from '../web/game/kino-barriers.mjs';
import { createKinoEconomy } from '../web/game/kino-economy.mjs';

// One window in the shape of build/kino-map.json (pf28_auto1 from MapEnts).
const WINDOW = { name: 'pf28_auto1', origin: [-673, -1016, 106], angles: [0, 90, 0], cost: 10, clip: 101, trigger: { origin: [-673, -968, 102], radius: 36, height: 64 },
  chunks: [[102, -670, -973, 162, '1'], [103, -682, -971, 133, '2'], [104, -656, -971, 136, '3'], [105, -672, -967, 121, '6'], [106, -674, -967, 148, '5'], [107, -674, -967, 160, '4']]
    .map(([model, x, y, z, noteworthy]) => ({ model, origin: [x, y, z], angles: [0, 0, 0], noteworthy, parameters: 'board' })) };
const floor = () => ({ fraction: 0, normal: [0, 0, 1] }); // groundpos = the struct origin
const run = (b, ctx, s) => { for (let t = 0; t < s; t += 1 / 60) b.step(1 / 60, ctx); };

test('windows start repaired and only offer a rebuild once a board is destroyed', () => {
  const b = createBarriers({ windows: [WINDOW], trace: floor, random: () => .5 });
  const player = { position: [-673, -968, 106] }, economy = createKinoEconomy({ start: 500 });
  assert.equal(b.hint(player), ''); assert.equal(b.windows[0].triggerPos[2], 106);
  assert.equal(b.tear(0, 2), 2);
  run(b, { player, holdingUse: false, economy }, 3);
  assert.deepEqual(b.windows[0].chunks.map(c => c.state).filter(s => s === 'destroyed').length, 2);
  const torn = b.windows[0].chunks.find(c => c.state === 'destroyed');
  assert.ok(Math.hypot(torn.tornOrigin[0] - torn.origin[0], torn.tornOrigin[1] - torn.origin[1]) >= 100, 'remove_chunk throws the board 100-200 units');
  assert.equal(b.hint(player), 'Hold E to Rebuild Barrier');
  assert.equal(b.hint({ position: [-673, -900, 106] }), '', 'outside the 36-unit trigger radius');
});

test('holding use rebuilds one board per second for 10 points under the per-round cap', () => {
  assert.equal(rebuildCap(1), 50); assert.equal(rebuildCap(20), 500);
  const b = createBarriers({ windows: [WINDOW], trace: floor, random: () => .3 });
  const player = { position: [-673, -968, 106] }, economy = createKinoEconomy({ start: 0 });
  b.tear(0, 6); run(b, { player, holdingUse: false, economy }, 3);
  assert.equal(b.state.destroyed, 6);
  run(b, { player, holdingUse: true, economy }, 1.05);
  assert.equal(economy.points, 10); assert.equal(b.state.rebuilding.boards, 1);
  run(b, { player, holdingUse: true, economy }, 6);
  assert.equal(b.state.destroyed, 0);
  run(b, { player, holdingUse: false, economy }, BOARD_REPAIR_SECONDS);
  assert.ok(b.windows[0].chunks.every(c => c.state === 'repaired' && c.pose.origin.every((v, i) => Math.abs(v - c.origin[i]) < 1e-9)));
  // reward < cap: 10, 20, 30, 40 pay; the fifth reaches 50 and the sixth exceeds it.
  assert.equal(economy.points, 40); assert.equal(b.state.rebuildReward, 60);
});

test('co-op repair reward limits belong to each survivor, not the window', () => {
  const b = createBarriers({ windows: [WINDOW], trace: floor, random: () => .3 });
  const a = { player: { id: 'a', position: [-673, -968, 106] }, holdingUse: true, economy: createKinoEconomy({ start: 0 }) };
  const other = { ...a, player: { ...a.player, id: 'b' }, economy: createKinoEconomy({ start: 0 }) };
  for (const context of [a, other, a]) {
    b.tear(0, 6); run(b, {}, 3); run(b, context, 8);
  }
  assert.equal(a.economy.points, 40); assert.equal(other.economy.points, 40);
  b.resetRound(); b.tear(0, 1); run(b, {}, 3); run(b, a, 2);
  assert.equal(a.economy.points, 50, 'new round restores each reward allowance');
});

test('a player standing on the real floor (feet below groundpos + 4) can rebuild', () => {
  // Playtest: windows were never repairable. trigger_pos = groundpos + 4 = 84
  // while the foyer floor (and the player's feet) sit at 80.125.
  const ground = r => ({ fraction: (r.start[2] - 80) / (r.start[2] - r.end[2]), normal: [0, 0, 1] });
  const b = createBarriers({ windows: [WINDOW], trace: ground, random: () => .4 });
  assert.equal(b.windows[0].triggerPos[2], 84);
  const player = { position: [-673, -968, 80.125] }, economy = createKinoEconomy({ start: 0 });
  b.tear(0, 6); run(b, { player, holdingUse: false, economy }, 3);
  assert.equal(b.hint(player), 'Hold E to Rebuild Barrier');
  run(b, { player, holdingUse: true, economy }, 7);
  assert.equal(b.state.destroyed, 0); assert.equal(economy.points, 40);
  // Standing at the boards (inside the window, 30 units past the trigger centre) still counts.
  assert.equal(b.tear(0, 1), 1); run(b, { player, holdingUse: false, economy }, 3);
  assert.equal(b.hint({ position: [-673, -1000, 80.125] }), 'Hold E to Rebuild Barrier');
});

test('the rebuild reward cap follows the round and resets at round start', () => {
  let round = 1;
  const b = createBarriers({ windows: [WINDOW], trace: floor, random: () => .2, round: () => round });
  const player = { position: [-673, -968, 106] }, economy = createKinoEconomy({ start: 0 });
  b.tear(0, 6); run(b, { player, holdingUse: false, economy }, 3); run(b, { player, holdingUse: true, economy }, 7);
  assert.equal(economy.points, 40);
  round = 2; b.resetRound();
  b.tear(0, 6); run(b, { player, holdingUse: false, economy }, 3); run(b, { player, holdingUse: true, economy }, 7);
  assert.equal(economy.points, 100, 'six more boards pay 60 under the round-2 cap of 100');
});

test('releasing use or leaving the trigger stops the rebuild', () => {
  const b = createBarriers({ windows: [WINDOW], trace: floor, random: () => .7 });
  const player = { position: [-673, -968, 106] }, economy = createKinoEconomy({ start: 0 });
  b.tear(0, 3); run(b, { player, holdingUse: false, economy }, 3);
  run(b, { player, holdingUse: true, economy }, .5); run(b, { player, holdingUse: false, economy }, 2);
  assert.equal(economy.points, 10, 'a started board still finishes its wait and pays');
  run(b, { player: { position: [0, 0, 0] }, holdingUse: true, economy }, 3);
  assert.equal(b.state.destroyed, 2);
});
