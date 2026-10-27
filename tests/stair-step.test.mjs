import test from 'node:test';
import assert from 'node:assert/strict';
import { stepOnStairs, advanceStairBake, stairCandidate, stairTraceTurn, noteActorStuck, ACTOR_STEP_SIZE } from '../web/game/ai/stair-step.mjs';

function boxTrace(boxes) {
  return ({ start, end, mins = [0, 0, 0], maxs = [0, 0, 0] }) => {
    let fraction = 1, normal = [0, 0, 0], startSolid = false;
    const d = [0, 1, 2].map(i => end[i] - start[i]);
    for (const box of boxes) {
      const lo = box.min.map((n, i) => n - maxs[i]), hi = box.max.map((n, i) => n - mins[i]);
      if ([0, 1, 2].every(i => start[i] > lo[i] && start[i] < hi[i])) { startSolid = true; continue; }
      let enter = -Infinity, exit = Infinity, axis = -1, sign = 0;
      for (let i = 0; i < 3; i++) {
        if (Math.abs(d[i]) < 1e-9) { if (start[i] <= lo[i] || start[i] >= hi[i]) { enter = Infinity; break; } continue; }
        let t0 = (lo[i] - start[i]) / d[i], t1 = (hi[i] - start[i]) / d[i], s = -1;
        if (t0 > t1) { [t0, t1] = [t1, t0]; s = 1; }
        if (t0 > enter) { enter = t0; axis = i; sign = s; }
        exit = Math.min(exit, t1);
      }
      if (enter < exit && enter >= 0 && enter < fraction && axis >= 0) { fraction = enter; normal = [0, 0, 0]; normal[axis] = sign; }
    }
    return { fraction: startSolid ? 0 : fraction, normal, startSolid, allSolid: startSolid && fraction === 1 };
  };
}

const STEP_X = 48;
function flight(steps = 6, rise = 12, run = 16) {
  const boxes = [{ min: [-200, -200, -16], max: [STEP_X, 200, 0] }];
  for (let i = 0; i < steps; i++) boxes.push({ min: [STEP_X + i * run, -200, -16], max: [STEP_X + (i + 1) * run, 200, (i + 1) * rise] });
  boxes.push({ min: [STEP_X + steps * run, -200, -16], max: [400, 200, steps * rise] });
  return boxes;
}

const treadAt = (x, rise = 12, run = 16) => {
  if (x < STEP_X) return 0;
  const i = Math.floor((x - STEP_X) / run);
  return Math.min(6, i + 1) * rise;
};

test('an actor steps up and down a flight without entering a riser', () => {
  const boxes = flight();
  let traces = 0;
  const trace = query => { traces++; return boxTrace(boxes)(query); };
  let pos = [0, 0, 0];
  let maxTraces = 0;
  for (let i = 0; i < 80; i++) {
    const before = traces;
    const moved = stepOnStairs(trace, pos, [200, 0, 72], { stepSize: ACTOR_STEP_SIZE, distance: 8 });
    maxTraces = Math.max(maxTraces, traces - before);
    assert.equal(moved.blocked, false);
    const here = treadAt(moved.position[0]), ahead = treadAt(moved.position[0] + 12);
    assert.ok(Math.abs(moved.position[2] - here) < 2 || Math.abs(moved.position[2] - ahead) < 2, `feet ${moved.position} treads ${here}/${ahead}`);
    assert.ok(moved.position[2] >= here - 1, `inside the riser ${moved.position}`);
    pos = moved.position;
  }
  assert.ok(pos[2] > 60, `climbed ${pos}`);
  assert.ok(maxTraces <= 2, `traces per step ${maxTraces}`);
  for (let i = 0; i < 80 && pos[0] > 2; i++) {
    const moved = stepOnStairs(trace, pos, [0, 0, 0], { stepSize: ACTOR_STEP_SIZE, distance: 8 });
    assert.equal(moved.blocked, false);
    const here = treadAt(pos[0]), feet = moved.position[2];
    assert.ok(feet >= treadAt(moved.position[0]) - 2 && feet <= here + 2, `down ${moved.position} from tread ${here}`);
    pos = moved.position;
  }
  assert.ok(pos[2] < 2, `descended ${pos}`);
});

test('a drop deeper than one step does not walk into the well', () => {
  const trace = () => ({ fraction: 1, normal: [0, 0, 1], startSolid: false });
  const moved = stepOnStairs(trace, [0, 0, 40], [30, 0, -80], { distance: 10 });
  assert.equal(moved.blocked, true);
  assert.deepEqual(moved.position, [0, 0, 40]);
  assert.equal(stepOnStairs(null, [0, 0, 0], [1, 0, 0]), null);
});

test('a spiral chord bakes onto the treads instead of the open well', () => {
  // Half turn, radius 100, rise 96. The straight chord crosses the well.
  const floorZ = (x, y) => {
    const radius = Math.hypot(x, y);
    if (radius < 70 || radius > 140) return null;
    let ang = Math.atan2(y, x);
    if (ang < -0.15 || ang > Math.PI + 0.05) return null;
    if (ang < 0) ang = 0;
    return (ang / Math.PI) * 96;
  };
  const trace = ({ start, end }) => {
    const z = floorZ(start[0], start[1]);
    if (z === null) return { fraction: 1, normal: [0, 0, 1], startSolid: false };
    const dz = end[2] - start[2];
    if (Math.abs(dz) < 1e-8) return { fraction: 1, normal: [0, 0, 1], startSolid: false };
    const t = (z - start[2]) / dz;
    if (t < 0 || t > 1) return { fraction: 1, normal: [0, 0, 1], startSolid: false };
    return { fraction: t, normal: [0, 0, 1], startSolid: false };
  };
  const from = [100, 0, 0], to = [-100, 0, 96];
  assert.ok(stairCandidate(from, to));
  const mid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
  assert.equal(floorZ(mid[0], mid[1]), null, 'the chord midpoint is the well');
  const link = { to: 1, dist: 200, negotiation: false };
  let guard = 0, probes = 0;
  const counted = query => { probes++; return trace(query); };
  while (link.steps === undefined && guard++ < 40) {
    const before = probes;
    advanceStairBake(counted, link, from, to, ACTOR_STEP_SIZE);
    assert.ok(probes - before <= 3, `bake spent ${probes - before} traces`);
  }
  assert.ok(Array.isArray(link.steps), 'spiral samples found a tread');
  for (const point of link.steps) {
    const radius = Math.hypot(point[0], point[1]);
    assert.ok(radius > 60, `sample fell into the well ${point}`);
  }
  let pos = from.slice();
  for (const point of link.steps) {
    for (let i = 0; i < 40 && Math.hypot(point[0] - pos[0], point[1] - pos[1]) > 6; i++) {
      const moved = stepOnStairs(trace, pos, point, { distance: 10 });
      assert.equal(moved.blocked, false, `stuck at ${pos} toward ${point}`);
      assert.ok(Math.hypot(moved.position[0], moved.position[1]) > 60, `left the stair ${moved.position}`);
      const floor = floorZ(moved.position[0], moved.position[1]);
      if (floor !== null) assert.ok(Math.abs(moved.position[2] - floor) < 3, `feet ${moved.position} floor ${floor}`);
      pos = moved.position;
    }
  }
  assert.ok(pos[2] > 70, `climbed the spiral ${pos}`);
});

test('stair traces stay bounded for a crowd, and a stuck actor can drop its link', () => {
  let turns = 0;
  for (let id = 0; id < 24; id++) if (stairTraceTurn(id, 3)) turns++;
  assert.equal(turns, 6);
  for (let tick = 0; tick < 4; tick++) {
    let n = 0;
    for (let id = 0; id < 24; id++) if (stairTraceTurn(id, tick)) n++;
    assert.equal(n, 6);
  }
  const actor = { pos: [0, 0, 0] };
  assert.equal(noteActorStuck(actor, 0), false);
  assert.equal(noteActorStuck(actor, 0.4), false);
  assert.equal(noteActorStuck(actor, 0.6), true);
  actor.pos = [20, 0, 0];
  assert.equal(noteActorStuck(actor, 1.2), false);
});
