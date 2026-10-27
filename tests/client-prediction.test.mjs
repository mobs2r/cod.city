import test from 'node:test';
import assert from 'node:assert/strict';
import { createClientPrediction, predictionMovementCommand } from '../web/game/client-prediction.mjs';
import { DEDICATED_DT, DEDICATED_HZ, RECONCILE_SMOOTH_MS, RECONCILE_SNAP_DISTANCE } from '../web/game/net-clock.mjs';
import { DEDICATED_HZ as matchHz } from '../runtime/dedicated/match.mjs';
import { createKinoPmove } from '../web/game/kino-pmove.mjs';
import { accelerateCoD, clipVelocityCoD } from '../web/game/cod-mechanics.mjs';
import { commandFor, idleInput } from '../runtime/dedicated/input.mjs';
import { dedicatedCommand } from '../web/game/dedicated-client.mjs';

const stepOf = 190 * DEDICATED_DT;

function body() {
  let x = 0;
  return {
    step(command) { x += (command.moveY ?? 0) * stepOf; },
    capture() { return { position: [x, 0, 0] }; },
    restore(server) { x = server.position[0]; },
    get x() { return x; },
  };
}

test('dedicated prediction uses the server tick, not the 120 Hz controller default', () => {
  assert.equal(DEDICATED_HZ, 60);
  assert.equal(matchHz, DEDICATED_HZ);
  assert.equal(DEDICATED_DT, 1 / 60);
});

test('reconciliation drops acknowledged commands and replays the rest', () => {
  const sim = body();
  const prediction = createClientPrediction({ step: command => sim.step(command), capture: () => sim.capture(), restore: server => sim.restore(server), blockReplay: () => false });
  for (let seq = 0; seq < 5; seq++) prediction.push(seq, { moveY: 1 });
  assert.equal(sim.x, 5 * stepOf);
  prediction.reconcile({ seq: 2, position: [3 * stepOf, 0, 0], health: 100 }, 0, 10);
  assert.equal(prediction.pending, 2);
  assert.ok(Math.abs(sim.x - 5 * stepOf) < 1e-9);
  assert.deepEqual(prediction.offset(0), [0, 0, 0]);
});

test('small misses ease out over about 100 ms and large ones snap', () => {
  const sim = body();
  const prediction = createClientPrediction({ step: command => sim.step(command), capture: () => sim.capture(), restore: server => sim.restore(server), blockReplay: () => false });
  for (let seq = 0; seq < 4; seq++) prediction.push(seq, { moveY: 1 });
  prediction.reconcile({ seq: 3, position: [4 * stepOf + 2, 0, 0], health: 100 }, 1000, 4);
  const offset = prediction.offset(1000);
  assert.ok(Math.abs(offset[0] + 2) < 1e-6);
  assert.deepEqual(prediction.offset(1000 + RECONCILE_SMOOTH_MS), [0, 0, 0]);
  assert.ok(Math.abs(prediction.offset(1000 + RECONCILE_SMOOTH_MS / 2)[0] + 1) < 1e-6);

  prediction.reconcile({ seq: 3, position: [4 * stepOf + RECONCILE_SNAP_DISTANCE + 5, 0, 0], health: 100 }, 2000, 8);
  assert.deepEqual(prediction.offset(2000), [0, 0, 0]);
});

test('replaying unacked movement does not drop or pick up a second time', () => {
  const applied = [];
  const sim = body();
  const prediction = createClientPrediction({
    step(command) { applied.push(command); sim.step(command); },
    capture: () => sim.capture(),
    restore: server => sim.restore(server),
    blockReplay: () => false,
  });
  const thrown = { moveY: 1, drop: true, pickup: true, pressed: { drop: true, pickup: true, fire: true } };
  prediction.push(0, predictionMovementCommand(thrown));
  prediction.push(1, predictionMovementCommand({ moveY: 1, pressed: { fire: false, drop: false, pickup: false } }));
  assert.equal(thrown.drop, true);
  assert.equal(thrown.pressed.pickup, true);
  prediction.reconcile({ seq: -1, position: [0, 0, 0], health: 100 }, 0, 4);
  assert.equal(applied.length, 4);
  for (const command of applied) {
    assert.equal(command.drop, false);
    assert.equal(command.pickup, false);
    assert.equal(command.pressed?.drop, false);
    assert.equal(command.pressed?.pickup, false);
  }
  assert.equal(applied[0].pressed.fire, true);
  assert.equal(applied[2].pressed.fire, true);
  assert.ok(Math.abs(sim.x - 2 * stepOf) < 1e-9);
});

test('a downed player stops replaying inputs until the server says they are up', () => {
  const sim = body();
  const prediction = createClientPrediction({ step: command => sim.step(command), capture: () => sim.capture(), restore: server => sim.restore(server) });
  prediction.push(0, { moveY: 1 });
  prediction.reconcile({ seq: 0, position: [0, 0, 0], health: 0, downed: true }, 0, 1);
  assert.equal(prediction.held, true);
  assert.equal(prediction.push(1, { moveY: 1 }), false);
  assert.equal(sim.x, 0);
  prediction.reconcile({ seq: 1, position: [80, 0, 0], health: 100, downed: false }, 50, 2);
  assert.equal(prediction.held, false);
  assert.equal(sim.x, 80);
  assert.deepEqual(prediction.offset(50), [0, 0, 0]);
});

function floorTrace({ start, end, mins = [0, 0, 0], maxs = [0, 0, 0] }) {
  const boxes = [{ min: [-5000, -5000, -64], max: [5000, 5000, 0] }];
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
      fraction = Math.max(0, enter - .125 / Math.hypot(...d)); normal = [0, 0, 0]; normal[axis] = sign;
    }
  }
  return { fraction: startSolid ? 0 : fraction, normal, startSolid, allSolid: startSolid && fraction === 1, contents: fraction < 1 ? 1 : 0, surfaceFlags: 0 };
}

test('a JSON checkpoint replayed at the server step matches a live body', () => {
  const make = () => createKinoPmove({ trace: floorTrace, accelerate: accelerateCoD, clipVelocity: clipVelocityCoD, spawn: { origin: [0, 0, 40], angles: [0, 0, 0] } });
  const live = make(), resumed = make();
  let previous = idleInput();
  const commands = [];
  for (let seq = 0; seq < 20; seq++) {
    const wire = dedicatedCommand({ moveY: 1, yaw: seq < 10 ? 0 : 0.4, sprint: true, jump: seq === 4 }, seq);
    const command = commandFor(wire, previous);
    previous = wire;
    commands.push(command);
    live.step(command, DEDICATED_DT);
  }
  const packed = JSON.parse(JSON.stringify(live.checkpoint()));
  resumed.restore(packed);
  for (let seq = 20; seq < 35; seq++) {
    const wire = dedicatedCommand({ moveY: 1, yaw: 0.4, sprint: true }, seq);
    const command = commandFor(wire, previous);
    previous = wire;
    live.step(command, DEDICATED_DT);
    resumed.step(command, DEDICATED_DT);
  }
  const a = live.getState(), b = resumed.getState();
  assert.deepEqual(a.position, b.position);
  assert.deepEqual(a.velocity, b.velocity);
  assert.equal(a.stance, b.stance);
  assert.equal(a.dive, b.dive);
  assert.ok(commands.length === 20);
});
