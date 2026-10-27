import test from 'node:test';
import assert from 'node:assert/strict';
import { stepOnStairs, treadHeight, densifyRoute, shouldSkipNode, noteStuck, SV_STEPSIZE } from '../web/game/ai/stair-move.mjs';

function boxTrace(boxes) {
  return ({ start, end, mins = [0, 0, 0], maxs = [0, 0, 0] }) => {
    let fraction = 1, normal = [0, 0, 0], startSolid = false;
    const d = [0, 1, 2].map(i => end[i] - start[i]);
    for (const box of boxes) {
      const lo = box.min.map((n, i) => n - maxs[i]), hi = box.max.map((n, i) => n - mins[i]);
      if ([0, 1, 2].every(i => start[i] > lo[i] && start[i] < hi[i])) { startSolid = true; continue; }
      let enter = -Infinity, exit = Infinity, axis = -1, sign = 0;
      for (let i = 0; i < 3; i++) {
        if (Math.abs(d[i]) < 1e-12) { if (start[i] <= lo[i] || start[i] >= hi[i]) { enter = Infinity; break; } continue; }
        let t0 = (lo[i] - start[i]) / d[i], t1 = (hi[i] - start[i]) / d[i], s = -1;
        if (t0 > t1) { [t0, t1] = [t1, t0]; s = 1; }
        if (t0 > enter) { enter = t0; axis = i; sign = s; }
        exit = Math.min(exit, t1);
      }
      if (enter < exit && enter >= 0 && enter < fraction && axis >= 0) {
        fraction = Math.max(0, enter - 0.125 / Math.max(1e-6, Math.hypot(...d)));
        normal = [0, 0, 0]; normal[axis] = sign;
      }
    }
    return { fraction: startSolid ? 0 : fraction, normal, startSolid, allSolid: startSolid && fraction === 1 };
  };
}

test('a walker stays on stair treads instead of the chord through the riser', () => {
  const anchor = [0, 0, 0], goal = [96, 0, 48];
  const treads = [];
  for (let i = 0; i < 6; i++) treads.push({ min: [i * 16, -20, -40], max: [(i + 1) * 16, 20, (i + 1) * 8] });
  const trace = boxTrace(treads);
  let pos = [0.5, 0, 0];
  let traces = 0;
  const counting = req => { traces++; return trace(req); };
  for (let i = 0; i < 90; i++) {
    const stepped = stepOnStairs(pos, goal, { speed: 140, dt: 1 / 60, anchor, trace: counting, stepSize: SV_STEPSIZE });
    pos = stepped.pos;
    const surface = (Math.min(5, Math.max(0, Math.floor((pos[0] - 0.01) / 16))) + 1) * 8;
    assert.ok(pos[2] >= surface - 1.5, `sunk ${pos[2]} under ${surface} at x ${pos[0]}`);
    assert.ok(pos[2] <= surface + SV_STEPSIZE, `floated ${pos[2]} over ${surface}`);
  }
  assert.ok(pos[0] > 80, `climbed to ${pos}`);
  assert.ok(traces < 400, `trace count ${traces}`);
  let down = [96, 0, 48];
  for (let i = 0; i < 90; i++) {
    down = stepOnStairs(down, anchor, { speed: 140, dt: 1 / 60, anchor: goal, trace, stepSize: SV_STEPSIZE }).pos;
    const surface = (Math.min(5, Math.max(0, Math.floor((down[0] - 0.01) / 16))) + 1) * 8;
    assert.ok(down[2] >= surface - SV_STEPSIZE - 1, `dropped through ${down}`);
  }
  assert.ok(down[0] < 20, `descended to ${down}`);
});

test('geometric steps do not sink when traces are unavailable', () => {
  const anchor = [0, 0, 0], goal = [96, 0, 48];
  let pos = [0, 0, 0];
  for (let i = 0; i < 80; i++) {
    pos = stepOnStairs(pos, goal, { speed: 160, dt: 1 / 60, anchor }).pos;
    const expect = treadHeight(anchor, goal, pos[0], pos[1]);
    assert.ok(Math.abs(pos[2] - expect) <= SV_STEPSIZE + 0.01, `${pos[2]} vs tread ${expect}`);
    assert.ok(pos[2] >= expect - 0.01);
  }
});

test('a spiral route bulges onto the curve instead of the chord', () => {
  const points = [0, 1, 2, 3].map(i => {
    const a = i * Math.PI / 2;
    return [Math.cos(a) * 80, Math.sin(a) * 80, i * 24];
  });
  const route = densifyRoute(points, { spacing: 20 });
  assert.ok(route.length > points.length + 4, `samples ${route.length}`);
  const bulge = route.some(p => Math.hypot(p[0] - 40, p[1] - 40) > 8 && Math.hypot(p[0], p[1]) > 70);
  assert.equal(bulge, true);
  const corner = [80, 0, 0], next = [0, 80, 24];
  assert.equal(shouldSkipNode([70, 20, 0], corner, next), false);
  assert.equal(shouldSkipNode([15, 0, 0], [0, 0, 0], [20, 0, 0]), true);
  assert.equal(shouldSkipNode([15, 0, 0], [0, 0, 0], [20, 0, 16]), false);
});

test('a blocked chord detours and a banister stops the step', () => {
  const wall = [{ min: [28, -6, 0], max: [36, 6, 90] }];
  const trace = boxTrace(wall);
  const route = densifyRoute([[0, 0, 0], [80, 0, 16]], { spacing: 20, trace });
  assert.ok(route.some(p => Math.abs(p[1]) > 12), `detour ${route.map(p => p.map(n => n.toFixed(1)))}`);
  let pos = [0, 0, 0], blocked = false;
  for (let i = 0; i < 30 && !blocked; i++) {
    const hit = stepOnStairs(pos, [80, 0, 0], { speed: 200, dt: 1 / 20, trace, stepSize: SV_STEPSIZE });
    pos = hit.pos; blocked = hit.blocked;
  }
  assert.equal(blocked, true);
  assert.ok(pos[0] < 28, `crossed the rail at ${pos[0]}`);
});

test('stuck actors get one sideways nudge and a repath', () => {
  const actor = { yaw: 90, stuck: 0 };
  let fired = null;
  for (let i = 0; i < 40 && !fired; i++) fired = noteStuck(actor, 0.2, 1 / 60);
  assert.equal(fired.repath, true);
  assert.ok(Math.hypot(fired.offset[0], fired.offset[1]) > 10);
  assert.equal(noteStuck(actor, 5, 1 / 60), null);
});
