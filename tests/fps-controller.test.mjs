import test from 'node:test';
import assert from 'node:assert/strict';
import { FPSController } from '../web/game/fps-controller.mjs';

// Fixture snapshots test command transport and camera math, never map physics.
function adapter(update = () => ({}), initial = {}) {
  let state = { position: [10, 20, 30], velocity: [0, 0, 0], eyeHeight: 60, grounded: true, stance: 'stand', sprint: false, dive: 'none', ...initial };
  const calls = []; let resets = 0;
  return { calls, getState: () => state, resetInput: () => { resets++; }, get resets() { return resets; },
    step(command, dt) { calls.push({ command, dt }); state = { ...state, fireAccepted: false, reloadAccepted: false, ...update(command, state, dt) }; return state; } };
}
const close = (a, b, tolerance = 1e-10) => assert.ok(Math.abs(a - b) < tolerance, `${a} differs from ${b}`);
test('scripted camera handoff restores authored yaw and pitch to the controller', () => {
  const movement = adapter(() => ({ viewAngles:[1.2,-.3] })), controller = new FPSController({ movement });
  const result = controller.advance({ yawDelta:5, pitchDelta:2 }, 1/120);
  close(result.camera.yaw, 1.2); close(result.camera.pitch, -.3);
  const bad = new FPSController({ movement:adapter(() => ({ viewAngles:[NaN,0] })) });
  assert.throws(() => bad.advance({}, 1/120), /camera handoff/);
});
test('PC Shift + Control holds crouch and does not dolphin dive',()=>{
  const movement=adapter((command)=>command.slideRequested?{stance:'crouch',slide:'slide',sprint:false}:{stance:command.stance,sprint:command.sprint}),controller=new FPSController({movement});
  controller.advance({moveY:1,sprint:true},1/120);
  controller.advance({moveY:1,sprint:true,crouchHold:true,pressed:{crouchHold:true}},1/120);
  assert.equal(movement.calls[1].command.diveRequested,false);
  assert.equal(movement.calls[1].command.slideRequested,false);
  assert.equal(movement.calls[1].command.stance,'crouch');
});
test('sprint + Ctrl requests one slide and stays crouched; sprint + Z still dives',()=>{
  const movement=adapter((command,state)=>command.slideRequested?{stance:'crouch',slide:'slide',sprint:false,dive:'none'}:command.diveRequested?{stance:'prone',dive:'start',slide:'none',sprint:false}:{stance:command.stance,slide:state.slide??'none',dive:state.dive,sprint:command.sprint}),controller=new FPSController({movement});
  controller.advance({moveY:1,sprint:true},1/120);
  let frame=controller.advance({moveY:1,sprint:true,crouch:true,pressed:{crouch:true}},1/120);
  assert.equal(movement.calls[1].command.slideRequested,true);
  assert.equal(movement.calls[1].command.diveRequested,false);
  assert.equal(frame.state.slide,'slide');
  frame=controller.advance({moveY:1,sprint:true},.05);
  assert.equal(movement.calls.filter(c=>c.command.slideRequested).length,1);
  assert.equal(frame.state.stance,'crouch');
  const dive=new FPSController({movement:adapter((command)=>command.diveRequested?{dive:'start',stance:'prone',slide:'none',sprint:false}:{})});
  dive.advance({moveY:1,sprint:true},1/120);
  dive.advance({moveY:1,sprint:true,prone:true,pressed:{prone:true}},1/120);
  assert.equal(dive.state.dive,'start');
});

test('a jump out of a slide restores standing intent for the next command', () => {
  const movement = adapter((command, state) => command.slideRequested ? { stance: 'crouch', slide: 'slide', sprint: false }
    : state.slide === 'slide' && command.jumpRequested ? { stance: 'stand', slide: 'none', grounded: false, sprint: false }
      : { stance: command.stance, slide: state.slide ?? 'none', sprint: command.sprint });
  const controller = new FPSController({ movement });
  controller.advance({ moveY: 1, sprint: true }, 1 / 120);
  controller.advance({ moveY: 1, sprint: true, crouch: true, pressed: { crouch: true } }, 1 / 120);
  const jumped = controller.advance({ moveY: 1, jump: true, pressed: { jump: true } }, 1 / 120);
  assert.equal(jumped.state.stance, 'stand');
  assert.equal(jumped.state.slide, 'none');
  assert.equal(controller.desiredStance, 'stand');
  controller.advance({ moveY: 1 }, 1 / 120);
  assert.equal(movement.calls.at(-1).command.stance, 'stand');
});

test('Ctrl crouches without sliding at rest; crouched jump is allowed and prone jump stands first',()=>{
  const movement=adapter(command=>({stance:command.stance})),controller=new FPSController({movement});
  controller.advance({crouch:true,crouchHold:true,pressed:{crouch:true,crouchHold:true}},1/120);
  assert.equal(movement.calls.at(-1).command.slideRequested,false);
  assert.equal(controller.state.stance,'crouch');
  controller.advance({crouch:true,crouchHold:true,jump:true,pressed:{jump:true}},1/120);
  assert.equal(movement.calls.at(-1).command.jump,true);
  assert.equal(movement.calls.at(-1).command.stance,'crouch');
  controller.advance({crouchHold:false,prone:true,pressed:{prone:true}},1/120);
  assert.equal(controller.state.stance,'prone');
  controller.advance({jump:true,pressed:{jump:true}},1/120);
  assert.equal(controller.state.stance,'stand');
  assert.equal(movement.calls.at(-1).command.jump,false);
});

test('an actual movement adapter is mandatory; input never integrates free-flight position', () => {
  assert.throws(() => new FPSController(), /actual movement/);
  assert.throws(() => new FPSController({ movement: { step() {}, getState: () => ({}) } }), /authoritative/);
  const movement = adapter(), controller = new FPSController({ movement });
  const result = controller.advance({ moveY: 1, jump: true, pressed: { jump: true } }, .1);
  assert.deepEqual(result.state.position, [10, 20, 30]); assert.deepEqual(result.state.velocity, [0, 0, 0]);
  assert.deepEqual(result.camera.position, [10, 20, 90]); assert.equal(movement.calls[0].command.jumpRequested, true);
  assert.equal(movement.calls.filter(call => call.command.jumpRequested).length, 1);
});

test('movement commands use equal fixed steps at 30 and 144 render FPS', () => {
  for (const fps of [30, 60, 144]) {
    const movement = adapter(), controller = new FPSController({ movement });
    for (let i = 0; i < fps; i++) controller.advance({ moveY: 1 }, 1 / fps);
    assert.equal(movement.calls.length, 120); assert.ok(movement.calls.every(call => call.dt === 1 / 120)); close(controller.elapsed, 1);
  }
});

test('look uses retail Z-up angles, clamps pitch and keeps movement horizontal', () => {
  const movement = adapter(), controller = new FPSController({ movement });
  const result = controller.advance({ moveX: 1, moveY: 1, yawDelta: Math.PI / 2, pitchDelta: 100 }, 1 / 120);
  close(result.camera.yaw, -Math.PI / 2); close(result.camera.pitch, Math.PI / 2 - .01);
  const packet = movement.calls[0].command; close(Math.hypot(packet.moveX, packet.moveY), 1); close(Math.hypot(...packet.wishDirection), 1);
  assert.equal(packet.wishDirection[2], 0); close(packet.forward[0], 0); close(packet.forward[1], -1); assert.ok(result.camera.forward[2] < 0);
  const old = result.state.position[0]; result.state.position[0] = 999; assert.equal(controller.state.position[0], old);
});

test('action edges survive frames shorter than a fixed step and are delivered once', () => {
  const movement = adapter(), controller = new FPSController({ movement });
  assert.equal(controller.advance({ jump: true, reload: true, fire: true, pressed: { jump: true, reload: true, fire: true } }, .001).steps, 0);
  controller.advance({ jump: false, reload: false, fire: false, pressed: {} }, .02);
  assert.equal(movement.calls.filter(call => call.command.pressed.reload).length, 1);
  assert.equal(movement.calls.filter(call => call.command.jumpRequested).length, 1);
  assert.equal(movement.calls.filter(call => call.command.fire).length, 1);
});

test('crouch toggle, hold and prone requests change camera only after adapter acceptance', () => {
  const movement = adapter((command, state) => ({ stance: command.stance, eyeHeight: command.stance === 'stand' ? 60 : command.stance === 'crouch' ? 40 : 15 }));
  const controller = new FPSController({ movement });
  let result = controller.advance({ crouch: true, pressed: { crouch: true } }, 1 / 120); assert.equal(result.state.stance, 'crouch'); assert.ok(result.camera.position[2] < 90 && result.camera.position[2] > 70);
  controller.advance({ crouch: false }, 1 / 120); result = controller.advance({ crouch: true, pressed: { crouch: true } }, 1 / 120); assert.equal(result.state.stance, 'stand');
  result = controller.advance({ crouchHold: true }, 1 / 120); assert.equal(result.state.stance, 'crouch');
  result = controller.advance({ crouchHold: false }, 1 / 120); assert.equal(result.state.stance, 'stand');
  result = controller.advance({ prone: true, pressed: { prone: true } }, 1 / 120); assert.equal(result.state.stance, 'prone');
  const blocked = new FPSController({ movement: adapter() });
  result = blocked.advance({ prone: true, pressed: { prone: true } }, .1); assert.equal(result.state.stance, 'stand'); assert.equal(result.camera.position[2], 90);
});

test('holding a controller crouch button requests prone once after the configured hold', () => {
  const movement = adapter(command => ({ stance: command.stance })), controller = new FPSController({ movement });
  for (let i = 0; i < 50; i++) controller.advance({ crouch: true }, 1 / 120);
  assert.equal(movement.calls[0].command.stance, 'crouch'); assert.equal(movement.calls[40].command.stance, 'crouch');
  assert.equal(movement.calls[41].command.stance, 'prone'); assert.equal(controller.state.stance, 'prone');
});

test('sprint and dolphin dive are requests; actual dive state suppresses ADS', () => {
  const movement = adapter((command, state) => command.diveRequested ? { dive: 'start', stance: 'prone', sprint: false, velocity: [25, 0, 12] } : state.dive === 'none' ? { sprint: command.sprint } : {});
  const controller = new FPSController({ movement });
  let result = controller.advance({ moveY: 1, sprint: true }, 1 / 120); assert.equal(result.state.sprint, true);
  result = controller.advance({ moveY: 1, sprint: true, prone: true, pressed: { prone: true } }, 1 / 120);
  assert.equal(movement.calls[1].command.diveRequested, true); assert.equal(result.state.dive, 'start'); assert.deepEqual(result.state.velocity, [25, 0, 12]);
  result = controller.advance({ ads: true }, .05); assert.equal(result.viewmodel.command.ads, false); assert.equal(result.camera.adsBlend, 0);
  const backward = adapter(), blocked = new FPSController({ movement: backward }); blocked.advance({ moveY: -1, sprint: true, prone: true, pressed: { prone: true } }, 1 / 120);
  assert.equal(backward.calls[0].command.diveRequested, false); assert.equal(backward.calls[0].command.sprint, false);
});

test('a reported stair snap eases the eye, and a slope with no snap tracks the feet', () => {
  let stepped = false;
  const stairs = adapter(() => {
    if (!stepped) { stepped = true; return { position: [10, 20, 46], stepZ: 16, velocity: [320, 0, 0], grounded: true }; }
    return { position: [10, 20, 46], stepZ: 0, velocity: [320, 0, 0], grounded: true };
  });
  const easing = new FPSController({ movement: stairs });
  const first = easing.advance({}, 1 / 60);
  assert.ok(first.camera.position[2] > 92 && first.camera.position[2] < 105, `eased ${first.camera.position[2]}`);
  let caught;
  for (let i = 0; i < 50; i++) caught = easing.advance({}, 1 / 60);
  assert.ok(Math.abs(caught.camera.position[2] - 106) < 0.6, `caught up ${caught.camera.position[2]}`);
  let z = 30;
  const slope = new FPSController({ movement: adapter(() => ({ position: [10, 20, z], stepZ: 0, velocity: [180, 0, 0], grounded: true })) });
  z = 36;
  const tracked = slope.advance({}, 1 / 60);
  assert.ok(Math.abs(tracked.camera.position[2] - 96) < 0.05, `slope ${tracked.camera.position[2]}`);
  let legacyZ = 30;
  const legacy = new FPSController({ movement: adapter(() => ({ position: [10, 20, legacyZ], grounded: true })) });
  legacyZ = 40;
  const blended = legacy.advance({}, 1 / 60);
  assert.ok(blended.camera.position[2] > 90 && blended.camera.position[2] < 100, `legacy ${blended.camera.position[2]}`);
});

test('ADS and eye-height smoothing match across render rates and use actual state', () => {
  const outputs = [];
  for (const fps of [30, 144]) {
    const movement = adapter(() => ({ eyeHeight: 20 })), controller = new FPSController({ movement, adsInSeconds: .1 }); let result;
    for (let i = 0; i < fps; i++) result = controller.advance({ ads: true }, 1 / fps);
    outputs.push(result); assert.equal(result.viewmodel.command.ads, true); close(result.camera.adsBlend, result.viewmodel.adsBlend);
  }
  close(outputs[0].camera.fov, outputs[1].camera.fov); close(outputs[0].camera.position[2], outputs[1].camera.position[2]);
  const controller = new FPSController({ movement: adapter(() => ({ adsAllowed: false })) }); assert.equal(controller.advance({ ads: true }, .1).camera.adsBlend, 0);
});

test('weapon input only reaches viewmodel as adapter-accepted pulses', () => {
  const movement = adapter(command => ({ fireAccepted: command.pressed.fire, reloadAccepted: command.pressed.reload }));
  const controller = new FPSController({ movement });
  const fired = controller.advance({ fire: true, reload: true }, .05); assert.equal(fired.actions.length, 1); assert.equal(fired.viewmodel.state.fireAccepted, true);
  assert.equal(controller.advance({ fire: true, reload: true }, 0).viewmodel.state.fireAccepted, false);
  const denied = new FPSController({ movement: adapter() }).advance({ fire: true, reload: true }, .1); assert.equal(denied.actions.length, 0); assert.equal(denied.viewmodel.state.reloadAccepted, false);
});
test('switching weapons updates native ADS FOV and reaches aim exactly at the weapon transition time', () => {
  let zoom = 45; const controller = new FPSController({ movement: adapter(() => ({ adsFov: zoom, adsInSeconds: .2, adsOutSeconds: .1 })) });
  close(controller.advance({ ads: true }, .1).camera.adsBlend, .5);
  close(controller.advance({ ads: true }, .1).camera.fov, 45);
  zoom = 60; close(controller.advance({ ads: true }, .01).camera.fov, 60);
  close(controller.advance({ ads: false }, .05).camera.adsBlend, .5); close(controller.advance({ ads: false }, .05).camera.adsBlend, 0);
});

test('unlock/reset flushes pending actions and resume cannot catch up paused time', () => {
  const movement = adapter(), controller = new FPSController({ movement });
  controller.advance({ resetSerial: 0, fire: true, pressed: { fire: true } }, .001);
  const paused = controller.advance({ active: false, resetSerial: 1 }, 5); assert.equal(paused.paused, true); assert.equal(paused.steps, 0);
  controller.advance({ resetSerial: 1 }, 1 / 120); assert.equal(movement.calls.length, 1); assert.equal(movement.calls[0].command.pressed.fire, false);
  assert.ok(movement.resets >= 2); controller.dispose(); controller.dispose(); assert.throws(() => controller.advance({}, .01), /unavailable/);
});

test('losing focus releases hold crouch while retaining toggle stance choices', () => {
  const movement = adapter(command => ({ stance: command.stance })), controller = new FPSController({ movement });
  controller.advance({ crouchHold: true, resetSerial: 0 }, 1 / 120); assert.equal(controller.state.stance, 'crouch');
  controller.advance({ active: false, resetSerial: 1 }, 1); controller.advance({ resetSerial: 2 }, 1 / 120);
  assert.equal(movement.calls.at(-1).command.stance, 'stand');
  controller.advance({ crouch: true, pressed: { crouch: true } }, 1 / 120);
  controller.advance({ active: false, resetSerial: 3 }, 1); controller.advance({ resetSerial: 4 }, 1 / 120);
  assert.equal(movement.calls.at(-1).command.stance, 'crouch');
});

test('a released crouch hold stands after the slide and keeps asking while blocked', () => {
  let slideTicks = 0;
  const movement = adapter((command) => {
    if (command.slideRequested) slideTicks = 6;
    if (slideTicks > 0) { slideTicks--; return { stance: 'crouch', slide: 'slide', dive: 'none', sprint: false, grounded: true }; }
    return { stance: command.stance, slide: 'none', dive: 'none', sprint: false, grounded: true };
  });
  const controller = new FPSController({ movement });
  controller.advance({ moveY: 1, sprint: true }, 1 / 120);
  const started = controller.advance({ moveY: 1, sprint: true, crouch: true, crouchHold: true, pressed: { crouch: true, crouchHold: true } }, 1 / 120);
  assert.equal(started.state.slide, 'slide');
  assert.equal(movement.calls.at(-1).command.stance, 'crouch');
  const during = controller.advance({ moveY: 1 }, 1 / 120);
  assert.equal(during.state.slide, 'slide');
  assert.equal(movement.calls.at(-1).command.stance, 'crouch');
  let frame;
  for (let i = 0; i < 12; i++) frame = controller.advance({ moveY: 1 }, 1 / 120);
  assert.equal(frame.state.slide, 'none');
  assert.equal(frame.state.stance, 'stand');
  assert.equal(controller.desiredStance, 'stand');
  assert.equal(movement.calls.at(-1).command.stance, 'stand');

  const blocked = adapter(command => ({ stance: command.stance === 'stand' ? 'crouch' : command.stance, slide: 'none', dive: 'none', grounded: true }));
  const held = new FPSController({ movement: blocked });
  held.advance({ crouchHold: true }, 1 / 120);
  for (let i = 0; i < 5; i++) held.advance({}, 1 / 120);
  assert.ok(blocked.calls.slice(-5).every(call => call.command.stance === 'stand'));
  assert.equal(held.desiredStance, 'stand');
  assert.equal(held.state.stance, 'crouch');
});

test('a toggle crouch slide stays crouched after the adapter ends it', () => {
  let slideTicks = 0;
  const movement = adapter((command) => {
    if (command.slideRequested) slideTicks = 4;
    if (slideTicks > 0) { slideTicks--; return { stance: 'crouch', slide: 'slide', dive: 'none', grounded: true }; }
    return { stance: command.stance, slide: 'none', dive: 'none', grounded: true };
  });
  const controller = new FPSController({ movement });
  controller.advance({ moveY: 1, sprint: true }, 1 / 120);
  controller.advance({ moveY: 1, sprint: true, crouch: true, pressed: { crouch: true } }, 1 / 120);
  let frame;
  for (let i = 0; i < 8; i++) frame = controller.advance({ moveY: 1 }, 1 / 120);
  assert.equal(frame.state.slide, 'none');
  assert.equal(frame.state.stance, 'crouch');
  assert.equal(controller.desiredStance, 'crouch');
  assert.equal(movement.calls.at(-1).command.stance, 'crouch');
});

test('long frames have bounded work; corrupt or asynchronous movement fails closed', () => {
  const movement = adapter(), controller = new FPSController({ movement });
  assert.equal(controller.advance({}, 10).steps, 30); assert.ok(controller.droppedSeconds >= 9.75);
  const invalid = adapter(() => ({ position: [NaN, 0, 0] })), broken = new FPSController({ movement: invalid });
  assert.throws(() => broken.advance({}, .01), /authoritative/); assert.throws(() => broken.advance({}, .01), /unavailable/);
  const asynchronous = adapter(); asynchronous.step = () => Promise.resolve(asynchronous.getState());
  assert.throws(() => new FPSController({ movement: asynchronous }).advance({}, .01), /synchronously/);
  assert.throws(() => controller.advance({ yawDelta: NaN }, .01), /command/);
});

test('keyboard crouch releases to stand and keeps asking while a ceiling blocks it', () => {
  let blocked = true;
  const movement = adapter(command => ({ stance: command.stance === 'stand' && blocked ? 'crouch' : command.stance }));
  const controller = new FPSController({ movement });
  controller.advance({ crouch: true, crouchHold: true, pressed: { crouch: true, crouchHold: true } }, 1 / 120);
  assert.equal(controller.state.stance, 'crouch');
  controller.advance({}, 1 / 120);
  assert.equal(movement.calls.at(-1).command.stance, 'stand');
  assert.equal(controller.state.stance, 'crouch');
  controller.advance({}, 1 / 120);
  assert.equal(movement.calls.at(-1).command.stance, 'stand');
  blocked = false;
  assert.equal(controller.advance({}, 1 / 120).state.stance, 'stand');
});

test('a spawn epoch change stands when crouch is not held', () => {
  let epoch = 1;
  const movement = adapter(command => ({ stance: command.stance, spawnEpoch: epoch }));
  const controller = new FPSController({ movement });
  controller.advance({ crouchHold: true }, 1 / 120);
  controller.advance({ crouchHold: true }, 1 / 120);
  assert.equal(controller.state.stance, 'crouch');
  epoch = 2;
  controller.advance({}, 1 / 120);
  assert.equal(movement.calls.at(-1).command.stance, 'stand');
  epoch = 3;
  controller.advance({ crouchHold: true }, 1 / 120);
  assert.equal(movement.calls.at(-1).command.stance, 'crouch');
});
