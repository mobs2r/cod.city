import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grenadeRelease, throwMode, integrateGrenade, GRENADE_THROWS } from '../web/game/grenade-physics.mjs';
import { layoutGrenadeIndicators, GRENADE_WARN_RADIUS } from '../web/game/grenade-indicator.mjs';
import { partitionSndBrushes, keepsBombSites } from '../web/game/snd-brushes.mjs';
import { clipKind, clipOverlayBoxes } from '../web/game/clip-brushes.mjs';
import { createClientCvars, execCvarLine, readCvars } from '../web/game/client-cvars.mjs';
import { createKinoPmove, PMOVE_ARCADE } from '../web/game/kino-pmove.mjs';
import { accelerateCoD, clipVelocityCoD } from '../web/game/cod-mechanics.mjs';

test('throw speeds follow the buttons and inherit the player', () => {
  assert.equal(throwMode({}), 'overhand');
  assert.equal(throwMode({ primary: true }), 'overhand');
  assert.equal(throwMode({ secondary: true }), 'underhand');
  assert.equal(throwMode({ primary: true, secondary: true }), 'medium');
  const full = grenadeRelease({ eye: [0, 0, 60], yaw: 0, pitch: 0, playerVelocity: [100, 0, 0], primary: true });
  assert.equal(full.mode, 'overhand');
  assert.ok(full.velocity[0] > GRENADE_THROWS.overhand.speed);
  const lob = grenadeRelease({ eye: [0, 0, 60], yaw: 0, pitch: 0, secondary: true });
  assert.equal(lob.mode, 'underhand');
  assert.ok(lob.velocity[0] < full.velocity[0]);
  assert.ok(lob.origin[2] < 60);
});

test('a grenade does not tunnel a thin wall', () => {
  const wall = 40;
  const body = { pos: [0, 0, 20], vel: [4000, 0, 0], stuck: false, alive: true, sticky: false, motion: 'fly', normal: [0, 0, 1] };
  const trace = ({ start, end }) => {
    if (start[0] < wall && end[0] >= wall) {
      const fraction = (wall - start[0]) / (end[0] - start[0]);
      return { fraction, normal: [-1, 0, 0], startSolid: false };
    }
    return { fraction: 1, normal: [0, 0, 1], startSolid: false };
  };
  integrateGrenade(body, 1 / 20, trace);
  assert.ok(body.pos[0] < wall + 1, `tunneled to ${body.pos[0]}`);
});

test('grenade indicators fade inside a radius and stay large on low quality', () => {
  const camera = { position: [0, 0, 60], forward: [1, 0, 0], yaw: 0 };
  const near = layoutGrenadeIndicators({ camera, grenades: [{ id: 1, pos: [200, 0, 60] }], width: 800, height: 600 });
  const far = layoutGrenadeIndicators({ camera, grenades: [{ id: 2, pos: [GRENADE_WARN_RADIUS + 50, 0, 60] }] });
  const low = layoutGrenadeIndicators({ camera, grenades: [{ id: 3, pos: [700, 200, 60] }], lowQuality: true, width: 800, height: 600 });
  assert.equal(near.length, 1);
  assert.equal(far.length, 0);
  assert.ok(near[0].alpha > 0.28);
  assert.equal(low[0].size, 48);
  assert.ok(low[0].alpha >= 0.78);
});

test('bomb-site brushes stay only for search and destroy', () => {
  const site = { classname: 'script_brushmodel', model: '*4', targetname: 'bombzone_a' };
  const wall = { classname: 'script_brushmodel', model: '*5', targetname: 'door' };
  assert.equal(keepsBombSites('sd'), true);
  assert.deepEqual(partitionSndBrushes([site, wall], { map: 'mp_nuked', gametype: 'sd' }).dropped, []);
  const tdm = partitionSndBrushes([site, wall], { map: 'mp_nuked', gametype: 'tdm' });
  assert.deepEqual(tdm.dropped, [site]);
  assert.deepEqual(tdm.kept, [wall]);
});

test('clip brushes classify playerclip and skip a visible world brush', () => {
  assert.equal(clipKind({ surfaceCount: 12, name: 'wall', contents: 1 }), null);
  assert.equal(clipKind({ surfaceCount: 0, contents: 0x10000 }), 'playerclip');
  const boxes = clipOverlayBoxes({
    brushModels: [{ index: 3, mins: [0, 0, 0], maxs: [32, 32, 64], surfaceCount: 0 }],
    entities: [{ model: '*3', classname: 'script_brushmodel', targetname: 'playerclip' }],
  });
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].kind, 'playerclip');
});

test('cheat and server commands stay locked in a public match', () => {
  const storage = { store: new Map(), getItem(k) { return this.store.get(k) ?? null; }, setItem(k, v) { this.store.set(k, v); } };
  const cvars = createClientCvars(storage);
  cvars.setGate({ publicMatch: true, admin: false, host: false });
  assert.match(cvars.exec('sv_cheats 1').lines[0].text, /locked|refused|off/i);
  assert.equal(cvars.get('sv_cheats'), 0);
  assert.match(cvars.exec('noclip').lines[0].text, /refused/i);
  assert.match(cvars.exec('god').lines[0].text, /refused/i);
  assert.match(cvars.exec('help noclip').lines[0].text, /noclip/);
  assert.match(cvars.exec('help sv_gravity').lines[0].text, /Gravity/);
  const local = readCvars(storage);
  local.sv_cheats = 1;
  assert.match(execCvarLine(local, 'give m16_mp', { gate: { publicMatch: false, admin: false, host: true } }).lines[0].text, /give/);
});

test('walking down a step within stepsize does not keep falling', () => {
  const boxes = [
    { min: [-5000, -5000, -64], max: [40, 5000, 0] },
    { min: [40, -5000, -64], max: [5000, 5000, -16] },
  ];
  const trace = ({ start, end, mins = [0, 0, 0], maxs = [0, 0, 0] }) => {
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
        fraction = Math.max(0, enter - 0.125 / Math.hypot(...d)); normal = [0, 0, 0]; normal[axis] = sign;
      }
    }
    return { fraction: startSolid ? 0 : fraction, normal, startSolid, allSolid: startSolid && fraction === 1, contents: fraction < 1 ? 1 : 0, surfaceFlags: 0 };
  };
  const pm = createKinoPmove({ trace, accelerate: input => accelerateCoD(input), clipVelocity: clipVelocityCoD, spawn: { origin: [0, 0, 40], angles: [0, 0, 0] }, constants: PMOVE_ARCADE });
  let s;
  for (let i = 0; i < 180; i++) s = pm.step({ moveX: 0, moveY: 1, pitch: 0, stance: 'stand', sprint: false, jumpRequested: false, pressed: {}, yaw: 0, forward: [1, 0, 0], right: [0, -1, 0] }, 1 / 60);
  assert.ok(s.position[0] > 80, `never reached the lower step: ${s.position}`);
  assert.ok(s.position[2] < 2 && s.position[2] > -20, `height ${s.position[2]}`);
  assert.ok(Math.abs(s.velocity[2]) < 50, `still bouncing ${s.velocity[2]}`);
});
