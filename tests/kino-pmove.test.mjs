import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKinoPmove, projectVelocity, STANCE_HULL } from '../web/game/kino-pmove.mjs';
import { accelerateCoD, clipVelocityCoD } from '../web/game/cod-mechanics.mjs';
import { FPSController } from '../web/game/fps-controller.mjs';
import { createInventory } from '../web/game/kino-weapon.mjs';

// Analytic swept-AABB world for controller tests. The browser adapter uses the
// original CM_BoxTrace; this fixture only exercises the Pmove orchestration.
function boxWorld(boxes) {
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
        const length = Math.hypot(...d);
        fraction = Math.max(0, enter - .125 / length); normal = [0, 0, 0]; normal[axis] = sign;
      }
    }
    return { fraction: startSolid ? 0 : fraction, normal, startSolid, allSolid: startSolid && fraction === 1, contents: fraction < 1 ? 1 : 0, surfaceFlags: 0 };
  };
}
const FLOOR = { min: [-5000, -5000, -64], max: [5000, 5000, 0] };
const accelerate = input => accelerateCoD(input);
const yaw0 = { yaw: 0, forward: [1, 0, 0], right: [0, -1, 0] };
const packet = (o = {}) => ({ moveX: 0, moveY: 0, pitch: 0, stance: 'stand', sprint: false, jumpRequested: false, pressed: {}, ...yaw0, ...o });
const make = (boxes, origin = [0, 0, 40]) => createKinoPmove({ trace: boxWorld(boxes), accelerate, clipVelocity: clipVelocityCoD, spawn: { origin, angles: [0, 0, 0] } });

test('mantle lifts onto a reachable ledge, blocks weapons, and clears safely', () => {
  const pm = make([FLOOR, { min: [35, -100, 0], max: [200, 100, 48] }]);
  let s = pm.step(packet({ moveY: 1, jumpRequested: true }), 1 / 60);
  assert.equal(s.mantling, true); assert.equal(s.adsAllowed, false);
  for (let i = 0; i < 40; i++) s = pm.step(packet(), 1 / 60);
  assert.equal(s.mantling, false); assert.ok(s.position[0] > 35 && s.position[2] >= 48);
  assert.ok(s.grounded);
});

test('mantle refuses tall walls, missing headroom and newly blocked trajectories', () => {
  for (const boxes of [
    [{ min: [35, -100, 0], max: [200, 100, 100] }],
    [{ min: [35, -100, 0], max: [200, 100, 48] }, { min: [-100, -100, 85], max: [200, 100, 100] }],
  ]) assert.equal(make([FLOOR, ...boxes], [0, 0, 1]).step(packet({ moveY: 1, jumpRequested: true }), 1 / 60).mantling, false);
  const boxes = [FLOOR, { min: [35, -100, 0], max: [200, 100, 48] }], pm = make(boxes);
  assert.equal(pm.step(packet({ moveY: 1, jumpRequested: true }), 1 / 60).mantling, true);
  boxes.push({ min: [-20, -100, 80], max: [200, 100, 100] });
  let s; for (let i = 0; i < 60; i++) s = pm.step(packet(), 1 / 60);
  assert.equal(s.mantling, false); assert.ok(s.position[0] < 20, 'must abort before crossing the new obstruction');
});

test('ADS applies the PC 0.4 factor before the original weapon multiplier', () => {
  for (const [hip, ads] of [[1, 2], [1.1, 2.2], [.95, 1]]) {
    const run = command => {
      const pm = createKinoPmove({ trace: boxWorld([FLOOR]), accelerate, clipVelocity: clipVelocityCoD, spawn: { origin: [0,0,40] }, weaponSpeedScale: aiming => aiming ? ads : hip });
      let s; for (let i=0;i<120;i++) s=pm.step(packet({ moveY:1, ...command }),1/60);
      return Math.hypot(...s.velocity.slice(0,2));
    };
    const aiming = run({ ads:true }), walking = run({}), sprinting = run({ sprint:true });
    assert.ok(aiming < walking && walking < sprinting, `${aiming} < ${walking} < ${sprinting}`);
    assert.ok(Math.abs(aiming - 190 * .4 * ads) < 1);
    assert.ok(Math.abs(run({ ads:true, sprint:true }) - aiming) < 1);
  }
});

test('dolphin dive carries sprint momentum, lands prone, recovers and respects walls', () => {
  const pm = make([FLOOR, { min:[220,-500,0], max:[250,500,200] }]);
  for (let i=0;i<30;i++) pm.step(packet({ moveY:1, sprint:true }),1/60);
  let s=pm.step(packet({ moveY:1, stance:'prone', diveRequested:true }),1/60);
  assert.equal(s.dive,'start'); assert.equal(s.adsAllowed,false); assert.ok(s.velocity[2]>0);
  const states = new Set([s.dive]); let high=s.position[2];
  for (let i=0;i<100;i++) { s=pm.step(packet({ moveY:1, stance:'stand', ads:true, jumpRequested:true }),1/60); states.add(s.dive); high=Math.max(high,s.position[2]); assert.ok(s.position[0]<=205.01); }
  assert.ok(states.has('airborne') && states.has('recover')); assert.ok(high>20);
  assert.equal(s.dive,'none');
});
test('dive is refused from idle or ADS', () => {
  const pm=make([FLOOR]);
  assert.equal(pm.step(packet({ moveY:1, sprint:true, diveRequested:true }),1/60).dive,'none');
  for(let i=0;i<40;i++) pm.step(packet({ moveY:1, sprint:true }),1/60);
  assert.equal(pm.step(packet({ moveY:1, ads:true, diveRequested:true }),1/60).dive,'none');
});

test('FPS sprint-crouch input dives and suppresses fire until recovery finishes', () => {
  const pm = make([FLOOR]);
  const inventory = createInventory({ stats: { test: { clipSize: 30, startRounds: 120, maxRounds: 120, damage: 30, fireTime: 100, fireType: 0, raiseTime: 100 } }, trace: boxWorld([FLOOR]) });
  inventory.give('test');
  const movement = {
    step(packet, dt) { const p = pm.step(packet, dt); return { ...p, ...inventory.step(packet, dt, p) }; },
    getState: () => pm.getState(), resetInput: () => pm.resetInput(),
  };
  const controller = new FPSController({ movement });
  for (let i = 0; i < 40; i++) controller.advance({ moveY: 1, sprint: true }, 1 / 60);
  let frame = controller.advance({ moveY: 1, sprint: true, crouch: true, fire: true }, 1 / 60);
  assert.equal(frame.state.dive, 'start');
  assert.equal(inventory.state.clip, 30);
  let recovered = false;
  for (let i = 0; i < 120; i++) {
    frame = controller.advance({ moveY: 1, fire: true, ads: true }, 1 / 60);
    if (frame.state.dive === 'none') { recovered = true; break; }
    assert.equal(inventory.state.clip, 30);
    assert.equal(frame.viewmodel.command.ads, false);
  }
  assert.equal(recovered, true); assert.equal(frame.state.stance, 'prone');
  for (let i = 0; i < 30; i++) controller.advance({ fire: true }, 1 / 60);
  assert.ok(inventory.state.clip < 30, 'weapon resumes after landing recovery');
});

test('original spawn is dropped onto collision like placeSpawnpoint', () => {
  const pm = make([FLOOR]);
  assert.ok(Math.abs(pm.spawn.placedOrigin[2] - .125) < .01);
  assert.equal(pm.getState().dive, 'none');
  assert.throws(() => make([], [0, 0, 40]), /did not land on collision/);
});

test('debug teleport drops to the floor, also from inside solid, and refuses only with no floor', () => {
  const crate = { min: [500, -50, 0], max: [600, 50, 48] }, pm = make([FLOOR, crate]);
  assert.ok(Math.abs(pm.teleport([0, 0, 300])[2] - .125) < .01, 'falls up to 512 units to the floor');
  assert.ok(Math.abs(pm.teleport([550, 0, 10])[2] - 48.125) < .01, 'a spot inside a crate lands on its top');
  assert.throws(() => pm.teleport([0, 0, 900]), /No collision floor within 512 units/);
});

test('walking reaches g_speed, sprint scales it, backwards uses backSpeedScale and friction stops', () => {
  const pm = make([FLOOR]);
  let s; for (let i = 0; i < 90; i++) s = pm.step(packet({ moveY: 1 }), 1 / 60);
  assert.ok(Math.abs(Math.hypot(s.velocity[0], s.velocity[1]) - 190) < 1, `walk ${s.velocity}`);
  assert.ok(s.grounded && s.position[0] > 200);
  for (let i = 0; i < 90; i++) s = pm.step(packet({ moveY: 1, sprint: true }), 1 / 60);
  assert.equal(s.sprint, true); assert.ok(Math.abs(s.velocity[0] - 285) < 2, `sprint ${s.velocity}`);
  for (let i = 0; i < 120; i++) s = pm.step(packet({ moveY: -1 }), 1 / 60);
  assert.ok(Math.abs(s.velocity[0] + 133) < 2, `back ${s.velocity}`);
  for (let i = 0; i < 60; i++) s = pm.step(packet(), 1 / 60);
  assert.deepEqual(s.velocity, [0, 0, 0]);
});

test('walls stop the hull and sliding keeps the tangential component', () => {
  const pm = make([FLOOR, { min: [100, -1000, 0], max: [140, 1000, 200] }]);
  let s; for (let i = 0; i < 120; i++) s = pm.step(packet({ moveY: 1, moveX: 1 }), 1 / 60);
  assert.ok(s.position[0] <= 85.01, `penetrated wall: ${s.position}`);
  assert.ok(s.position[1] < -150, 'should slide along the wall');
});

test('steps up to 18 units, refuses taller ledges and jumps 39 units', () => {
  const step = make([FLOOR, { min: [60, -500, 0], max: [500, 500, 16] }]);
  let s; for (let i = 0; i < 90; i++) s = step.step(packet({ moveY: 1 }), 1 / 60);
  assert.ok(s.position[2] > 15.9 && s.position[0] > 100, `step: ${s.position}`);
  const ledge = make([FLOOR, { min: [60, -500, 0], max: [500, 500, 30] }]);
  for (let i = 0; i < 90; i++) s = ledge.step(packet({ moveY: 1 }), 1 / 60);
  assert.ok(s.position[0] < 46, `ledge: ${s.position}`);
  const jump = make([FLOOR]); let peak = 0;
  for (let i = 0; i < 80; i++) { s = jump.step(packet({ jumpRequested: i === 0 }), 1 / 60); peak = Math.max(peak, s.position[2]); }
  assert.ok(peak > 36 && peak < 41, `peak ${peak}`); assert.ok(s.grounded);
});

test('stances change hull/eye height and standing up needs clearance', () => {
  const pm = make([FLOOR, { min: [100, -500, 55], max: [900, 500, 80] }]);
  let s = pm.step(packet({ stance: 'crouch' }), 1 / 60);
  assert.equal(s.stance, 'crouch'); assert.equal(s.eyeHeight, STANCE_HULL.crouch.view);
  for (let i = 0; i < 120; i++) s = pm.step(packet({ stance: 'crouch', moveY: 1 }), 1 / 60);
  assert.ok(Math.abs(s.velocity[0] - 190 * .65) < 1 && s.position[0] > 150, `crouch ${s.position} ${s.velocity}`);
  for (let i = 0; i < 30; i++) s = pm.step(packet({ stance: 'crouch' }), 1 / 60);
  s = pm.step(packet({ stance: 'stand' }), 1 / 60);
  assert.equal(s.stance, 'crouch', 'ceiling at 55 must block standing');
  s = pm.step(packet({ stance: 'prone' }), 1 / 60); assert.equal(s.eyeHeight, 11);
  for (let i = 0; i < 90; i++) s = pm.step(packet({ stance: 'prone', moveY: 1 }), 1 / 60);
  assert.ok(Math.abs(s.velocity[0] - 190 * .15) < 1, `prone ${s.velocity}`);
});

test('ProjectVelocity follows KisakBlack ramp projection', () => {
  const n = [0, -Math.SQRT1_2, Math.SQRT1_2];
  const v = projectVelocity([0, 100, 0], n);
  assert.ok(Math.abs(Math.hypot(...v) - 100) < 1e-6 && v[2] > 0);
  assert.deepEqual(projectVelocity([5, 5, 5], [1, 0, 0]), [5, 5, 5]);
});
