import test from 'node:test';
import assert from 'node:assert/strict';
import { createHullHistory } from '../runtime/dedicated/hull-history.mjs';
import { createDedicatedMatch } from '../runtime/dedicated/match.mjs';
import { dedicatedInput } from '../runtime/dedicated/input.mjs';
import { hitPlayerHulls } from '../runtime/dedicated/player-hulls.mjs';
import { createDedicatedClient } from '../web/game/dedicated-client.mjs';
import { HULL_HISTORY_MS, LAG_COMP_MS, DEDICATED_HZ } from '../web/game/net-clock.mjs';
import { stats, players } from './helpers/dedicated-fixture.mjs';

test('viewTick is an optional render time and not a position or a clock override', () => {
  const input = dedicatedInput({ seq: 3, fire: true, viewTick: 12.5 });
  assert.equal(input.viewTick, 12.5);
  assert.equal(input.fire, true);
  for (const viewTick of [-1, NaN, Infinity, '4', 1e10]) assert.equal(dedicatedInput({ seq: 0, viewTick }), null);
  assert.equal(dedicatedInput({ seq: 0, position: [1, 0, 0], viewTick: 1 }), null);
});

test('hull history keeps about a second and will not rewind further than 200 ms', () => {
  const history = createHullHistory();
  assert.equal(history.depth, Math.ceil(HULL_HISTORY_MS / 1000 * DEDICATED_HZ));
  assert.equal(LAG_COMP_MS, 200);
  for (let tick = 1; tick <= 90; tick++) {
    history.record(tick, [
      { id: 'p2', position: [100, tick < 5 ? 0 : 200, 0], velocity: [0, 0, 0], stance: 'stand', health: 100 },
    ]);
  }
  assert.equal(history.length, 60);
  const now = history.targets({ tick: 90, viewTick: 90, skipId: 'p1' });
  assert.equal(now[0].position[1], 200);
  const capped = history.targets({ tick: 90, viewTick: 1, skipId: 'p1' });
  assert.equal(capped[0].position[1], 200);
  const midway = createHullHistory();
  midway.record(0, [{ id: 'p2', position: [0, 0, 0], velocity: [0, 0, 0], stance: 'stand', health: 100 }]);
  midway.record(4, [{ id: 'p2', position: [40, 0, 0], velocity: [0, 0, 0], stance: 'crouch', health: 100 }]);
  const blended = midway.targets({ tick: 4, viewTick: 2, skipId: 'p1' });
  assert.equal(blended[0].position[0], 20);
  assert.equal(midway.targets({ tick: 4, viewTick: 1, skipId: 'p1' })[0].stance, 'stand');
  assert.equal(midway.targets({ tick: 4, viewTick: 3, skipId: 'p1' })[0].stance, 'crouch');
  midway.record(5, [{ id: 'p2', position: [40, 0, 0], velocity: [0, 0, 0], stance: 'stand', health: 0, downed: true }]);
  assert.equal(midway.targets({ tick: 5, viewTick: 5, skipId: 'p1' }).length, 0);
});

test('a dropped gun is not stored as a rewind hull, even with a fake health value', () => {
  const history = createHullHistory();
  history.record(1, [
    { id: 'p2', position: [0, 0, 0], velocity: [0, 0, 0], stance: 'stand', health: 100 },
    { id: 'g1', position: [80, 0, 0], origin: [80, 0, 0], velocity: [0, 0, 0], health: 100, weapon: 'test_rifle', clip: 10, stock: 20 },
  ]);
  assert.deepEqual(history.targets({ tick: 1, viewTick: 1, skipId: 'p1' }).map(body => body.id), ['p2']);
});

function movingArena({ wall = false, hold = false } = {}) {
  const positions = new Map([['p1', [0, 0, 0]], ['p2', [100, 0, 0]]]);
  let moved = 0;
  const arena = {
    competitiveReady: false,
    createMovement(player) {
      const state = () => ({ position: positions.get(player.id).slice(), velocity: [0, 0, 0], eyeHeight: 60, stance: 'stand', dive: 'none', sprint: false, grounded: true });
      return {
        getState: state,
        step() {
          if (player.id === 'p2' && !hold) { moved++; positions.get('p2')[1] = moved >= 5 ? 200 : 0; }
          return state();
        },
      };
    },
    trace: () => ({ fraction: wall ? 0.005 : 1, startSolid: false, allSolid: false, normal: [1, 0, 0] }),
    hitPlayers: hitPlayerHulls,
  };
  return arena;
}

const shoot = async (arena, steps, input) => {
  const match = await createDedicatedMatch({ mode: 'tdm', mapId: 'test_map', players, arena, stats, weapon: 'test_rifle', random: () => 0.5 });
  for (let i = 0; i < steps; i++) match.step();
  match.input('p1', input);
  match.step();
  return match.snapshot().players.find(p => p.id === 'p2').health;
};

test('a shot rewinds other hulls to the rendered tick and tests the world as it is now', async () => {
  assert.equal(await shoot(movingArena(), 8, { seq: 0, fire: true, viewTick: 2 }), 0);
  assert.equal(await shoot(movingArena(), 8, { seq: 0, fire: true }), 100);
  assert.equal(await shoot(movingArena(), 40, { seq: 0, fire: true, viewTick: 1 }), 100);
  assert.equal(await shoot(movingArena({ wall: true, hold: true }), 3, { seq: 0, fire: true, viewTick: 1 }), 100);
  assert.equal(await shoot(movingArena({ hold: true }), 3, { seq: 0, fire: true, viewTick: 1 }), 0);
});

test('the client attaches the render tick it was drawing to a fire input', () => {
  const snapshot = { schema: 1, matchId: 'm', tick: 0, phase: 'active', players: [{ id: 'a', position: [0, 0, 0] }] };
  const sent = [];
  let onMessage;
  const client = createDedicatedClient({
    initial: { type: 'dedicated_ready', matchId: 'm', you: 'a', snapshot },
    send: message => sent.push(message),
    subscribe: fn => { onMessage = fn; return () => {}; },
    now: () => 0,
  });
  client.ready();
  onMessage({ type: 'dedicated_start', matchId: 'm' });
  client.setViewTick(4.25);
  assert.equal(client.input({ fire: true, yaw: 0 }), 0);
  assert.equal(sent.at(-1).input.viewTick, 4.25);
  assert.equal(sent.at(-1).input.fire, true);
  assert.equal('position' in sent.at(-1).input, false);
  client.dispose();
});
