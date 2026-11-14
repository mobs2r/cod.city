import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKinoPmove, projectVelocity, STANCE_HULL, PMOVE_RETAIL, PMOVE_ARCADE, PMOVE_DEFAULTS } from '../web/game/kino-pmove.mjs';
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
// Retail parity checks run on PMOVE_RETAIL; arcade tests opt into the default.
const make = (boxes, origin = [0, 0, 40], constants = PMOVE_RETAIL) => createKinoPmove({ trace: boxWorld(boxes), accelerate, clipVelocity: clipVelocityCoD, spawn: { origin, angles: [0, 0, 0] }, constants });
const arcade = (boxes, origin) => make(boxes, origin, PMOVE_ARCADE);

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
      const pm = createKinoPmove({ trace: boxWorld([FLOOR]), accelerate, clipVelocity: clipVelocityCoD, spawn: { origin: [0,0,40] }, constants: PMOVE_RETAIL, weaponSpeedScale: aiming => aiming ? ads : hip });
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
  for (let i=0;i<100;i++) { s=pm.step(packet({ moveY:1, stance:'stand', ads:true, jumpRequested:true }),1/60); states.add(s.dive); high=Math.max(high,s.position[2]); assert.ok(s.position[0]<=210.6, `dive hull still stops at the wall, at ${s.position[0]}`); }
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
  let frame = controller.advance({ moveY: 1, sprint: true, prone: true, pressed: { prone: true }, fire: true }, 1 / 60);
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
  assert.ok(Math.abs(s.velocity[2]) < 1, `step hop ${s.velocity}`);
  assert.ok(Math.hypot(s.velocity[0], s.velocity[1]) > 180, `step kept speed ${s.velocity}`);
  const ledge = make([FLOOR, { min: [60, -500, 0], max: [500, 500, 30] }]);
  for (let i = 0; i < 90; i++) s = ledge.step(packet({ moveY: 1 }), 1 / 60);
  assert.ok(s.position[0] < 46, `ledge: ${s.position}`);
  const jump = make([FLOOR]); let peak = 0;
  for (let i = 0; i < 80; i++) { s = jump.step(packet({ jumpRequested: i === 0 }), 1 / 60); peak = Math.max(peak, s.position[2]); }
  assert.ok(peak > 36 && peak < 41, `peak ${peak}`); assert.ok(s.grounded);
});

test('crouch uses the full step, prone stays short, and a stair flight does not hop', () => {
  const boxes = [FLOOR, { min: [50, -500, 0], max: [500, 500, 16] }];
  const crouch = make(boxes);
  let s;
  for (let i = 0; i < 140; i++) s = crouch.step(packet({ stance: 'crouch', moveY: 1 }), 1 / 60);
  assert.ok(s.position[2] > 15.9 && s.position[0] > 80, `crouch step ${s.position}`);
  const proneLow = make([FLOOR, { min: [30, -500, 0], max: [500, 500, 8] }]);
  for (let i = 0; i < 360; i++) s = proneLow.step(packet({ stance: 'prone', moveY: 1 }), 1 / 60);
  assert.ok(s.position[2] > 7.5 && s.position[0] > 50, `prone low ${s.position}`);
  const proneHigh = make([FLOOR, { min: [30, -500, 0], max: [500, 500, 16] }]);
  for (let i = 0; i < 360; i++) s = proneHigh.step(packet({ stance: 'prone', moveY: 1 }), 1 / 60);
  assert.ok(s.position[0] < 20 && s.position[2] < 2, `prone high ${s.position}`);
  const stairs = [FLOOR];
  for (let i = 0; i < 4; i++) stairs.push({ min: [40 + i * 16, -500, 0], max: [56 + i * 16, 500, (i + 1) * 12] });
  stairs.push({ min: [104, -500, 0], max: [500, 500, 48] });
  const flight = make(stairs);
  let hopped = false;
  for (let i = 0; i < 160; i++) {
    s = flight.step(packet({ moveY: 1 }), 1 / 60);
    if (s.velocity[2] > 30) hopped = true;
  }
  assert.equal(hopped, false);
  assert.ok(s.grounded && s.position[2] > 47 && s.position[0] > 140, `flight ${s.position}`);
  assert.ok(Math.abs(s.velocity[2]) < 1 && Math.hypot(s.velocity[0], s.velocity[1]) > 180);
});

test('stepping down stairs stays grounded and a taller cliff is a fall', () => {
  const stairs = [{ min: [-5000, -5000, -64], max: [0, 5000, 0] }];
  for (let i = 0; i < 4; i++) stairs.push({ min: [i * 12, -400, -80], max: [(i + 1) * 12, 400, -8 * (i + 1)] });
  stairs.push({ min: [48, -400, -120], max: [400, 400, -32] });
  const down = make(stairs);
  let s, hop = false;
  for (let i = 0; i < 120; i++) {
    s = down.step(packet({ moveY: 1 }), 1 / 60);
    if (s.position[0] > 20 && s.position[0] < 70 && !s.grounded) hop = true;
  }
  assert.equal(hop, false);
  assert.ok(s.position[2] < -30 && s.position[2] > -36 && s.grounded, `down ${s.position}`);
  assert.ok(Math.abs(s.velocity[2]) < 1);
  const cliff = make([
    { min: [-5000, -5000, -64], max: [24, 5000, 0] },
    { min: [24, -5000, -400], max: [800, 5000, -40] },
  ]);
  let fell = false;
  for (let i = 0; i < 90; i++) {
    s = cliff.step(packet({ moveY: 1 }), 1 / 60);
    if (!s.grounded && s.position[2] < -20) fell = true;
  }
  assert.equal(fell, true);
  assert.ok(s.grounded && s.position[2] < -35 && s.position[2] > -45, `cliff landing ${s.position}`);
});

test('a face steeper than the walk slope is not a stair', () => {
  const boxes = [
    { min: [-5000, -5000, -64], max: [36, 5000, 0] },
    { min: [36, -5000, -80], max: [400, 5000, -12] },
  ];
  const base = boxWorld(boxes);
  const pm = createKinoPmove({
    trace: query => {
      const hit = base(query);
      if (hit.fraction < 1 && hit.normal[2] > 0 && query.start[0] > 50) return { ...hit, normal: [0.866, 0, 0.5] };
      return hit;
    },
    accelerate, clipVelocity: clipVelocityCoD, spawn: { origin: [0, 0, 40], angles: [0, 0, 0] }, constants: PMOVE_RETAIL,
  });
  let s, stuck = 0;
  for (let i = 0; i < 100; i++) {
    s = pm.step(packet({ moveY: 1 }), 1 / 60);
    if (s.grounded && s.position[0] > 55) stuck++;
  }
  assert.equal(stuck, 0);
  assert.equal(s.grounded, false);
});

test('a grounded slide climbs a curb instead of stopping on it', () => {
  const pm = arcade([FLOOR, { min: [200, -400, 0], max: [500, 400, 12] }]);
  let s = sprintUp(pm, 25);
  assert.ok(s.position[0] < 180 && s.position[2] < 2, `still on the floor ${s.position}`);
  s = pm.step(packet({ moveY: 1, slideRequested: true, stance: 'crouch' }), 1 / 60);
  assert.equal(s.slide, 'slide');
  let climbed = false;
  for (let i = 0; i < 50; i++) {
    s = pm.step(packet({ moveY: 1, stance: 'crouch' }), 1 / 60);
    if (s.slide === 'slide' && s.position[2] > 11 && s.position[0] > 215) climbed = true;
    assert.ok(s.velocity[2] < 30, `slide hop ${s.velocity}`);
  }
  assert.equal(climbed, true);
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

const hspeed = s => Math.hypot(s.velocity[0], s.velocity[1]);
const sprintUp = (pm, ticks = 60) => { let s; for (let i = 0; i < ticks; i++) s = pm.step(packet({ moveY: 1, sprint: true }), 1 / 60); return s; };

test('arcade tuning is the default and is faster than retail', () => {
  assert.equal(PMOVE_DEFAULTS, PMOVE_ARCADE);
  const walk = constants => { const pm = make([FLOOR], undefined, constants); let s; for (let i = 0; i < 90; i++) s = pm.step(packet({ moveY: 1 }), 1 / 60); return hspeed(s); };
  assert.ok(Math.abs(walk(PMOVE_ARCADE) - PMOVE_ARCADE.speed) < 1 && walk(PMOVE_ARCADE) > walk(PMOVE_RETAIL));
  const sprint = hspeed(sprintUp(arcade([FLOOR]), 90));
  assert.ok(Math.abs(sprint - PMOVE_ARCADE.speed * PMOVE_ARCADE.sprintSpeedScale) < 2, `sprint ${sprint}`);
  // Snappy: 80% of walk speed within 0.1 s (retail takes noticeably longer).
  const quick = constants => { const pm = make([FLOOR], undefined, constants); let s; for (let i = 0; i < 6; i++) s = pm.step(packet({ moveY: 1 }), 1 / 60); return hspeed(s) / constants.speed; };
  assert.ok(quick(PMOVE_ARCADE) > .8 && quick(PMOVE_ARCADE) > quick(PMOVE_RETAIL), `${quick(PMOVE_ARCADE)} vs ${quick(PMOVE_RETAIL)}`);
});

test('bunnyhopping keeps sprint speed with no landing penalty, and holding jump re-hops', () => {
  const pm = arcade([FLOOR]); let s = sprintUp(pm); const start = hspeed(s);
  let landings = 0, min = Infinity, wasGrounded = true;
  for (let i = 0; i < 240; i++) {
    s = pm.step(packet({ moveY: 1, sprint: true, jump: true, jumpRequested: i === 0 }), 1 / 60);
    if (s.grounded && !wasGrounded) landings++; wasGrounded = s.grounded; min = Math.min(min, hspeed(s));
  }
  assert.ok(landings >= 3, `landings ${landings}`);
  assert.ok(min > start * .9, `bhop lost speed: ${min} of ${start}`);
  // Retail applies Jump_ActivateSlowdown on the landing tick.
  const retail = make([FLOOR]); s = sprintUp(retail); let retailMin = Infinity;
  for (let i = 0; i < 120; i++) { s = retail.step(packet({ moveY: 1, jumpRequested: i % 40 === 0 }), 1 / 60); if (s.grounded) retailMin = Math.min(retailMin, hspeed(s)); }
  assert.ok(retailMin < 190 * .7, `retail ${retailMin}`);
});

test('a jump pressed just before landing is buffered', () => {
  const pm = arcade([FLOOR]); let s = pm.step(packet({ jumpRequested: true }), 1 / 60);
  while (s.velocity[2] > -200) s = pm.step(packet(), 1 / 60);
  let hopped = false;
  for (let i = 0; i < 40 && !hopped; i++) { s = pm.step(packet({ jumpRequested: i === 0 }), 1 / 60); if (i > 0 && s.velocity[2] > 100) hopped = true; }
  assert.ok(hopped, 'early press must fire on landing');
});

test('air strafing turns and gains speed without an arcade speed cap', () => {
  const pm = arcade([FLOOR]); let s = sprintUp(pm, 30); const start = hspeed(s);
  let yaw = 0;
  s = pm.step(packet({ moveY: 1, jumpRequested: true }), 1 / 60);
  for (let i = 0; i < 30; i++) {
    yaw += .03; s = pm.step(packet({ moveX: -1, yaw, forward: [Math.cos(yaw), Math.sin(yaw), 0], right: [Math.sin(yaw), -Math.cos(yaw), 0] }), 1 / 60);
  }
  assert.ok(hspeed(s) > start, `strafe ${hspeed(s)} from ${start}`);
  assert.ok(Math.atan2(s.velocity[1], s.velocity[0]) > .3, 'velocity follows the view');
  assert.equal(PMOVE_ARCADE.airSpeedCap, 0);
});

test('holding jump auto-hops but never starts a new mantle until released and pressed again', () => {
  const ledge = { min: [35, -100, 0], max: [200, 100, 48] };
  const pm = arcade([FLOOR, ledge]);
  for (let i = 0; i < 5; i++) assert.equal(pm.step(packet({ moveY: 1, jump: true, jumpRequested: false }), 1 / 60).mantling, false);
  pm.step(packet({ moveY: 1, jump: false, jumpRequested: false }), 1 / 60);
  assert.equal(pm.step(packet({ moveY: 1, jump: true, jumpRequested: true }), 1 / 60).mantling, true);
});

test('holding space auto-hops from crouch without forcing stand or mantling',()=>{
  const pm=arcade([FLOOR],[0,0,0]);let s,peaks=0,wasGrounded=true;
  for(let i=0;i<150;i++){
    s=pm.step(packet({stance:'crouch',jump:true,jumpRequested:false}),1/60);
    if(wasGrounded&&!s.grounded)peaks++;
    wasGrounded=s.grounded;
    assert.equal(s.mantling,false);
    assert.equal(s.stance,'crouch');
  }
  assert.ok(peaks>=2,`expected repeat crouched hops, got ${peaks}`);
});

test('arcade mantle reaches a head-height ledge and a raised window sill',()=>{
  const ledge=arcade([FLOOR,{min:[42,-100,0],max:[220,100,70]}],[0,0,0]);
  assert.equal(ledge.step(packet({moveY:1,jumpRequested:true}),1/60).mantling,true);
  const window=arcade(windowFrame({sill:54,header:106}),[0,0,0]);
  assert.equal(window.step(packet({moveY:1,jumpRequested:true}),1/60).mantling,true);
});

test('arcade dive launches faster, slides on landing, and sprints out into another dive', () => {
  const pm = arcade([FLOOR]); let s = sprintUp(pm); const sprint = hspeed(s);
  s = pm.step(packet({ moveY: 1, stance: 'prone', diveRequested: true }), 1 / 60);
  assert.equal(s.dive, 'start'); assert.ok(hspeed(s) > sprint + 50, `launch ${hspeed(s)}`);
  while (s.dive !== 'recover') s = pm.step(packet({ moveY: 1, stance: 'prone' }), 1 / 60);
  assert.ok(hspeed(s) > sprint * .9, `touchdown ${hspeed(s)}`);
  let ticks = 0;
  while (s.dive !== 'none' && ticks++ < 60) s = pm.step(packet({ moveY: 1, stance: 'prone', sprintHeld: true }), 1 / 60);
  assert.equal(s.dive, 'none'); assert.equal(s.stance, 'stand'); assert.ok(ticks * 1000 / 60 < 150, `pop-up ${ticks} ticks`);
  assert.ok(hspeed(s) > sprint * .8, `exit speed ${hspeed(s)}`);
  s = pm.step(packet({ moveY: 1, sprint: true }), 1 / 60); assert.equal(s.sprint, true);
  s = pm.step(packet({ moveY: 1, sprint: true, stance: 'prone', diveRequested: true }), 1 / 60);
  assert.equal(s.dive, 'start', 'chained dive');
});

test('jumping out of a dive slide stands up and hops; without input the dive still ends prone', () => {
  const pm = arcade([FLOOR]); let s = sprintUp(pm);
  s = pm.step(packet({ moveY: 1, stance: 'prone', diveRequested: true }), 1 / 60);
  while (s.dive !== 'recover') s = pm.step(packet({ moveY: 1, stance: 'prone' }), 1 / 60);
  for (let i = 0; i < 6; i++) s = pm.step(packet({ moveY: 1, stance: 'prone', jumpRequested: i === 5 }), 1 / 60);
  assert.equal(s.stance, 'stand'); assert.ok(s.velocity[2] > 100 && !s.grounded, 'hopped out');
  const still = arcade([FLOOR]); s = sprintUp(still);
  s = still.step(packet({ moveY: 1, stance: 'prone', diveRequested: true }), 1 / 60);
  for (let i = 0; i < 120; i++) s = still.step(packet({ stance: 'prone' }), 1 / 60);
  assert.equal(s.dive, 'none'); assert.equal(s.stance, 'prone');
});

test('FPS controller: sprint out of a dive stays standing and can chain the next dive', () => {
  const pm = arcade([FLOOR]);
  const controller = new FPSController({ movement: pm, fixedStep: 1 / 60 });
  let frame; for (let i = 0; i < 40; i++) frame = controller.advance({ moveY: 1, sprint: true }, 1 / 60);
  assert.ok(frame.camera.fov > controller.hipFov + 3, `sprint fov ${frame.camera.fov}`);
  frame = controller.advance({ moveY: 1, sprint: true, prone: true }, 1 / 60);
  assert.equal(frame.state.dive, 'start');
  let dives = 1, previous = frame.state.dive, prone = false;
  for (let i = 0; i < 240 && dives < 3; i++) {
    prone = previous === 'none' && frame.state.stance === 'stand' && frame.state.sprint && !prone;
    frame = controller.advance({ moveY: 1, sprint: true, prone }, 1 / 60);
    if (frame.state.dive === 'start' && previous !== 'start') dives++;
    if (previous !== 'none' && frame.state.dive === 'none') assert.equal(frame.state.stance, 'stand', 'popped up standing');
    previous = frame.state.dive;
  }
  assert.equal(dives, 3, 'three chained dives');
});

test('a grounded sprint slide boosts along the view and finishes crouched', () => {
  const pm = arcade([FLOOR]);
  let s = sprintUp(pm);
  const sprint = hspeed(s);
  s = pm.step(packet({ moveY: 1, slideRequested: true, stance: 'crouch' }), 1 / 60);
  assert.equal(s.slide, 'slide');
  assert.equal(s.dive, 'none');
  assert.equal(s.stance, 'crouch');
  assert.equal(s.adsAllowed, false);
  assert.ok(hspeed(s) > sprint + 40, `slide boost ${hspeed(s)} from ${sprint}`);
  assert.ok(Math.abs(s.velocity[2]) < 1, 'a slide stays on the ground');
  for (let i = 0; i < 80; i++) {
    s = pm.step(packet({ moveY: 1, stance: 'crouch' }), 1 / 60);
    assert.ok(s.velocity[2] < 30, 'a slide does not hop');
  }
  assert.equal(s.slide, 'none');
  assert.equal(s.stance, 'crouch');
  assert.ok(s.grounded);
  const idle = arcade([FLOOR]);
  assert.equal(idle.step(packet({ moveY: 1, slideRequested: true }), 1 / 60).slide, 'none');
});

test('G-slide jumps out of a slide without deleting its horizontal momentum', () => {
  const pm = arcade([FLOOR]);
  sprintUp(pm);
  const sliding = pm.step(packet({ moveY: 1, slideRequested: true, stance: 'crouch' }), 1 / 60);
  assert.equal(sliding.slide, 'slide');
  const jumped = pm.step(packet({ moveY: 1, stance: 'crouch', jump: true, jumpRequested: true }), 1 / 60);
  assert.equal(jumped.slide, 'none');
  assert.equal(jumped.stance, 'stand');
  assert.equal(jumped.grounded, false);
  assert.ok(jumped.velocity[2] > 0);
  assert.ok(hspeed(jumped) >= hspeed(sliding) * .85, 'the slide should carry into the jump');
});

function ladderWorld(solid, volumes) {
  const solids = boxWorld(solid), vols = boxWorld(volumes);
  return query => {
    if (query.mask === 0x8) {
      const hit = vols(query);
      return { ...hit, contents: hit.startSolid || hit.fraction < 1 ? 0x8 : 0, surfaceFlags: 0 };
    }
    const hit = solids(query);
    return { ...hit, surfaceFlags: 0, contents: hit.fraction < 1 ? 1 : 0 };
  };
}

test('ladders climb with the look vector, allow aiming, and a jump lets go', () => {
  const pm = createKinoPmove({
    trace: ladderWorld([FLOOR], [{ min: [16, -40, 0], max: [220, 40, 360] }]),
    accelerate, clipVelocity: clipVelocityCoD,
    spawn: { origin: [0, 0, 40], angles: [0, 0, 0] }, constants: PMOVE_ARCADE,
  });
  let s;
  for (let i = 0; i < 90 && !s?.ladder; i++) s = pm.step(packet({ moveY: 1 }), 1 / 60);
  assert.equal(s.ladder, true, `never grabbed the ladder at ${s.position}`);
  assert.equal(s.adsAllowed, true);
  const grabbed = s.position[2];
  for (let i = 0; i < 30; i++) s = pm.step(packet({ moveY: 1, pitch: -1.05 }), 1 / 60);
  assert.equal(s.ladder, true);
  assert.ok(s.position[2] > grabbed + 35, `look-up climb ${s.position[2]} from ${grabbed}`);
  const high = s.position[2];
  for (let i = 0; i < 30; i++) s = pm.step(packet({ moveY: 1, pitch: 1.05 }), 1 / 60);
  assert.ok(s.position[2] < high - 20, `look-down descent ${s.position[2]} from ${high}`);
  s = pm.step(packet({ moveY: 1, pitch: 1.05, jumpRequested: true }), 1 / 60);
  assert.equal(s.ladder, false, 'jump leaves the ladder');
});

test('a ladder surface flag is climbable without a volume', () => {
  const face = boxWorld([{ min: [28, -20, 0], max: [34, 20, 240] }]);
  const solids = boxWorld([FLOOR]);
  const pm = createKinoPmove({
    trace: query => {
      if (query.mask === 0x8) return { fraction: 1, normal: [0, 0, 0], startSolid: false, allSolid: false, contents: 0, surfaceFlags: 0 };
      const hit = face(query);
      if (hit.startSolid || hit.fraction < 1) return { ...hit, surfaceFlags: 0x8, contents: 1 };
      return { ...solids(query), surfaceFlags: 0, contents: 0 };
    },
    accelerate, clipVelocity: clipVelocityCoD,
    spawn: { origin: [0, 0, 40], angles: [0, 0, 0] }, constants: PMOVE_ARCADE,
  });
  let s;
  for (let i = 0; i < 40 && !s?.ladder; i++) s = pm.step(packet({ moveY: 1, pitch: -1 }), 1 / 60);
  assert.equal(s.ladder, true);
  const low = s.position[2];
  for (let i = 0; i < 20; i++) s = pm.step(packet({ moveY: 1, pitch: -1 }), 1 / 60);
  assert.ok(s.position[2] > low + 15, `surface climb ${s.position[2]}`);
});

function windowFrame({ sill = 0, header = 46, jamb = 18, x0 = 36, x1 = 52 }) {
  const boxes = [FLOOR, { min: [x0, -180, header], max: [x1, 180, 240] }, { min: [x0, -180, 0], max: [x1, -jamb, 240] }, { min: [x0, jamb, 0], max: [x1, 180, 240] }];
  if (sill > 0) boxes.push({ min: [x0, -jamb, 0], max: [x1, jamb, sill] });
  return boxes;
}

test('mantle carries a shrunk hull through a floor window and a raised sill', () => {
  for (const boxes of [windowFrame({}), windowFrame({ sill: 28, header: 76 })]) {
    const pm = make([FLOOR, ...boxes.slice(1)]);
    let s = pm.step(packet({ moveY: 1, jumpRequested: true }), 1 / 60);
    assert.equal(s.mantling, true, `expected a window mantle, at ${s.position}`);
    assert.equal(s.adsAllowed, false);
    for (let i = 0; i < 50; i++) s = pm.step(packet({ moveY: 1 }), 1 / 60);
    assert.equal(s.mantling, false);
    assert.ok(s.position[0] > 60, `should pass the frame, at ${s.position}`);
    assert.ok(s.position[2] < 8, `should land on the far floor, not the header, at ${s.position}`);
  }
});

test('a dolphin dive shrinks the hull and passes a gap a prone player cannot', () => {
  const gap = [FLOOR, { min: [420, -400, 0], max: [438, -14, 240] }, { min: [420, 14, 0], max: [438, 400, 240] }];
  const seen = [];
  const base = boxWorld(gap);
  const pm = createKinoPmove({
    trace: query => { seen.push(query.maxs.slice()); return base(query); },
    accelerate, clipVelocity: clipVelocityCoD,
    spawn: { origin: [0, 0, 40], angles: [0, 0, 0] }, constants: PMOVE_ARCADE,
  });
  sprintUp(pm);
  seen.length = 0;
  let s = pm.step(packet({ moveY: 1, diveRequested: true, stance: 'prone' }), 1 / 60);
  assert.equal(s.dive, 'start');
  assert.ok(seen.some(max => max[0] === 10 && max[1] === 10 && max[2] === 22), `dive hull ${seen.at(-1)}`);
  for (let i = 0; i < 100; i++) s = pm.step(packet({ moveY: 1, stance: 'prone' }), 1 / 60);
  assert.ok(s.position[0] > 450, `dive should clear the window, at ${s.position}`);
  assert.equal(s.dive, 'none');
  const walker = arcade(gap);
  let blocked;
  for (let i = 0; i < 120; i++) blocked = walker.step(packet({ moveY: 1, stance: 'prone' }), 1 / 60);
  assert.ok(blocked.position[0] < 410, `prone hull must stop at the frame, at ${blocked.position}`);
});

// A position test that treats the clip skin (0.125) as solid, the way CM_BoxTrace
// counts a point on the floor plane. Sweeps still use boxWorld, so spawning works.
function skinFloor(boxes) {
  const base = boxWorld(boxes);
  return query => {
    const hit = base(query);
    const still = query.start[0] === query.end[0] && query.start[1] === query.end[1] && query.start[2] === query.end[2];
    if (!still || hit.startSolid) return hit;
    const mins = query.mins ?? [0, 0, 0], maxs = query.maxs ?? [0, 0, 0];
    const feet = query.start[2] + mins[2];
    for (const box of boxes) {
      if (feet < box.max[2] || feet - box.max[2] > 0.125) continue;
      const xy = [0, 1].every(i => query.start[i] > box.min[i] - maxs[i] && query.start[i] < box.max[i] - mins[i]);
      if (xy) return { fraction: 0, normal: [0, 0, 1], startSolid: true, allSolid: true, contents: 1, surfaceFlags: 0 };
    }
    return hit;
  };
}
const skinned = (boxes, origin, constants = PMOVE_ARCADE) => createKinoPmove({ trace: skinFloor(boxes), accelerate, clipVelocity: clipVelocityCoD, spawn: { origin: origin ?? [0, 0, 40], angles: [0, 0, 0] }, constants });

test('standing up ignores the floor clip skin on an open floor', () => {
  const pm = skinned([FLOOR]);
  let s = pm.step(packet({ stance: 'crouch' }), 1 / 60);
  assert.equal(s.stance, 'crouch');
  s = pm.step(packet({ stance: 'stand' }), 1 / 60);
  assert.equal(s.stance, 'stand', 'open floor must not count as a ceiling');
  assert.equal(s.eyeHeight, STANCE_HULL.stand.view);
});

test('a stand request is retried after the ceiling, a slide, a dive and a stair', () => {
  const boxes = [FLOOR, { min: [40, -400, 55], max: [140, 400, 140] }];
  const pm = skinned(boxes);
  let s = pm.step(packet({ stance: 'crouch', moveY: 1 }), 1 / 60);
  for (let i = 0; i < 25; i++) s = pm.step(packet({ stance: 'crouch', moveY: 1 }), 1 / 60);
  assert.ok(s.position[0] > 45 && s.position[0] < 130, `should be under the header ${s.position}`);
  s = pm.step(packet({ stance: 'stand' }), 1 / 60);
  assert.equal(s.stance, 'crouch');
  for (let i = 0; i < 80 && s.stance !== 'stand'; i++) s = pm.step(packet({ stance: 'stand', moveY: 1 }), 1 / 60);
  assert.equal(s.stance, 'stand', `stood once clear at ${s.position}`);

  const slide = skinned([FLOOR]);
  sprintUp(slide, 30);
  s = slide.step(packet({ moveY: 1, slideRequested: true, stance: 'crouch' }), 1 / 60);
  assert.equal(s.slide, 'slide');
  for (let i = 0; i < 80 && s.slide !== 'none'; i++) s = slide.step(packet({ moveY: 1, stance: 'crouch' }), 1 / 60);
  assert.equal(s.slide, 'none');
  s = slide.step(packet({ stance: 'stand' }), 1 / 60);
  assert.equal(s.stance, 'stand', 'a finished slide stands when the command does');

  const dive = skinned([FLOOR]);
  sprintUp(dive, 30);
  s = dive.step(packet({ moveY: 1, stance: 'prone', diveRequested: true }), 1 / 60);
  for (let i = 0; i < 120 && s.dive !== 'none'; i++) s = dive.step(packet({ stance: 'prone' }), 1 / 60);
  assert.equal(s.dive, 'none');
  assert.equal(s.stance, 'prone');
  s = dive.step(packet({ stance: 'stand' }), 1 / 60);
  assert.equal(s.stance, 'stand', 'standing after a dive is not stuck on the floor skin');

  const stairs = [FLOOR];
  for (let i = 0; i < 4; i++) stairs.push({ min: [40 + i * 16, -400, 0], max: [56 + i * 16, 400, (i + 1) * 12] });
  stairs.push({ min: [104, -400, 0], max: [500, 400, 48] });
  const climber = skinned(stairs);
  s = climber.step(packet({ stance: 'crouch', moveY: 1 }), 1 / 60);
  for (let i = 0; i < 90; i++) s = climber.step(packet({ stance: 'crouch', moveY: 1 }), 1 / 60);
  assert.ok(s.position[2] > 10, `climbed crouched ${s.position}`);
  s = climber.step(packet({ stance: 'stand' }), 1 / 60);
  assert.equal(s.stance, 'stand', `stood on the tread ${s.position}`);
});

test('uncrouch stands when a full hull is solid on the floor and on the player body', () => {
  const floor = boxWorld([FLOOR]);
  const trace = req => {
    const full = (req.mins?.[2] ?? 0) <= 0 && (req.maxs?.[2] ?? 0) >= 69;
    const still = Math.hypot((req.end?.[0] ?? 0) - req.start[0], (req.end?.[1] ?? 0) - req.start[1], (req.end?.[2] ?? 0) - req.start[2]) < 1e-6;
    if (full && still && (req.mask & 0x2000000)) return { fraction: 0, normal: [0, 0, 1], startSolid: true, allSolid: true, contents: 0x2000000, surfaceFlags: 0 };
    return floor(req);
  };
  const pm = createKinoPmove({ trace, accelerate, clipVelocity: clipVelocityCoD, spawn: { origin: [0, 0, 40], angles: [0, 0, 0] }, constants: PMOVE_ARCADE });
  let s = pm.step(packet({ stance: 'crouch' }), 1 / 60);
  assert.equal(s.stance, 'crouch');
  s = pm.step(packet({ stance: 'stand' }), 1 / 60);
  assert.equal(s.stance, 'stand');
  assert.equal(s.eyeHeight, STANCE_HULL.stand.view);
  const epoch = s.spawnEpoch;
  pm.noteSpawn(epoch + 1);
  assert.equal(pm.getState().spawnEpoch, epoch + 1);
  assert.equal(pm.getState().stance, 'stand');
  const landed = pm.teleport([20, 0, 40]);
  assert.ok(Math.abs(landed[2]) < 2, `teleport ${landed}`);
  assert.ok(pm.getState().spawnEpoch > epoch + 1);
  assert.equal(pm.getState().stance, 'stand');
});

test('releasing a keyboard crouch hold stands after a slide; a toggle slide stays crouched', () => {
  const held = new FPSController({ movement: skinned([FLOOR]), fixedStep: 1 / 60 });
  let frame;
  for (let i = 0; i < 30; i++) frame = held.advance({ moveY: 1, sprint: true }, 1 / 60);
  frame = held.advance({ moveY: 1, sprint: true, crouch: true, crouchHold: true, pressed: { crouch: true, crouchHold: true } }, 1 / 60);
  assert.equal(frame.state.slide, 'slide');
  for (let i = 0; i < 90; i++) frame = held.advance({ moveY: 1 }, 1 / 60);
  assert.equal(frame.state.slide, 'none');
  assert.equal(frame.state.stance, 'stand');
  assert.equal(held.desiredStance, 'stand');

  const toggled = new FPSController({ movement: skinned([FLOOR]), fixedStep: 1 / 60 });
  for (let i = 0; i < 30; i++) toggled.advance({ moveY: 1, sprint: true }, 1 / 60);
  toggled.advance({ moveY: 1, sprint: true, crouch: true, pressed: { crouch: true } }, 1 / 60);
  for (let i = 0; i < 90; i++) frame = toggled.advance({ moveY: 1 }, 1 / 60);
  assert.equal(frame.state.slide, 'none');
  assert.equal(frame.state.stance, 'crouch');
  assert.equal(toggled.desiredStance, 'crouch');
});
