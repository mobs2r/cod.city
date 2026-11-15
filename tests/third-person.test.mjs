import test from 'node:test';
import assert from 'node:assert/strict';
import { FPSController } from '../web/game/fps-controller.mjs';
import { handleConsoleCommand, viewAllowed } from '../web/game/console-commands.mjs';
import { createMatchmaking } from '../runtime/matchmaking.mjs';
import { createDedicatedMatch } from '../runtime/dedicated/match.mjs';
import { createDedicatedHost } from '../runtime/dedicated/host.mjs';
import { fixture, players, stats } from './helpers/dedicated-fixture.mjs';
import {
  acceptClientView, aimFromBody, overShoulderPose, presentCamera, replicatedIds, thirdPersonAllowed,
} from '../web/game/third-person.mjs';

const conn = () => { const sent = []; return { sent, closed: false, send(m) { sent.push(m); }, last() { return sent.at(-1); } }; };
const profile = name => ({ name, clan: 'CC', level: 4 });
const maps = () => [{ id: 'mp_nuked', name: 'Nuketown' }];

test('third person is refused for ranked and public matchmaking', () => {
  assert.equal(thirdPersonAllowed({ ranked: true, enabled: 1 }), false);
  assert.equal(thirdPersonAllowed({ publicMatch: true, enabled: 1 }), false);
  assert.equal(thirdPersonAllowed({ enabled: 0 }), false);
  assert.equal(thirdPersonAllowed({ enabled: 1 }), true);
  assert.equal(viewAllowed({ publicMatch: true, thirdPersonAllowed: false }, { sv_thirdperson: 1 }), false);
  assert.equal(viewAllowed({ ranked: true, thirdPersonAllowed: true }, { sv_thirdperson: 1 }), false);
  assert.equal(viewAllowed({ publicMatch: false, thirdPersonAllowed: true }, { sv_thirdperson: 0 }), true);
  assert.match(handleConsoleCommand({ sv_thirdperson: 1 }, 'thirdperson', { gate: { publicMatch: true } }).lines[0].text, /off/i);
  assert.equal(handleConsoleCommand({ sv_cheats: 1 }, 'thirdperson', { gate: { publicMatch: false, admin: true, thirdPersonAllowed: false } }).lines[0].cls, 'error');
});

test('the shoulder camera collides and does not replace the eye', () => {
  const eye = [0, 0, 60];
  const open = overShoulderPose({ eye, yaw: 0, pitch: 0, shoulder: 1 });
  const left = overShoulderPose({ eye, yaw: 0, pitch: 0, shoulder: -1 });
  assert.ok(open.position[0] < eye[0] - 40);
  assert.ok(open.position[1] < eye[1]);
  assert.ok(left.position[1] > eye[1]);
  assert.deepEqual(open.aimOrigin, eye);
  assert.deepEqual(open.eye, eye);
  const blocked = overShoulderPose({ eye, yaw: 0, pitch: 0, shoulder: 1, trace: () => ({ fraction: 0.2, startSolid: false }) });
  assert.ok(blocked.distance < 20);
  assert.ok(blocked.distance > 1);
  const solid = overShoulderPose({ eye, yaw: 0, pitch: 0, trace: () => ({ startSolid: true, fraction: 0 }) });
  assert.ok(solid.distance < 12);
  const refused = presentCamera({ position: [-80, 40, 90], eye, forward: [1, 0, 0], aimForward: [1, 0, 0], yaw: 0, pitch: 0, thirdPerson: true, thirdPersonAllowed: false }, { trace: () => ({ fraction: 1 }) });
  assert.deepEqual(refused.position, eye);
  assert.equal(refused.thirdPerson, false);
  const shown = presentCamera({ position: eye, eye, forward: [1, 0, 0], aimForward: [1, 0, 0], yaw: 0, pitch: 0, thirdPerson: true, thirdPersonAllowed: true, shoulder: 1 });
  assert.ok(shown.position[0] < eye[0]);
  assert.deepEqual(shown.aimOrigin, eye);
  assert.notDeepEqual(shown.position, eye);
  assert.deepEqual(aimFromBody({ position: [1, 2, 3], eyeHeight: 60, camera: shown.position }), [1, 2, 63]);
});

test('a client camera claim is ignored and does not add replicated entities', () => {
  const cleaned = acceptClientView({ pos: [1, 2, 3], thirdPerson: true, camera: [9, 9, 9], eye: [4, 5, 6], yaw: 1 }, { allowed: false });
  assert.equal(cleaned.rejected, true);
  assert.equal(cleaned.preference, null);
  assert.deepEqual(cleaned.data, { pos: [1, 2, 3], yaw: 1 });
  const allowed = acceptClientView({ thirdPerson: 1, camera: [1, 2, 3] }, { allowed: true });
  assert.equal(allowed.preference, true);
  assert.deepEqual(allowed.data, {});
  const world = { players: [{ id: 'a' }, { id: 'b' }], zombies: { actors: [{ id: 'z' }] }, gunDrops: [{ id: 'g' }], camera: [9, 9, 9] };
  assert.deepEqual(replicatedIds(world), { players: ['a', 'b'], actors: ['z'], drops: ['g'] });
  assert.deepEqual(replicatedIds({ ...world, players: world.players, thirdPerson: true }), replicatedIds(world));
});

test('the gameplay camera stays on the eye until the server allows third person', () => {
  const movement = { getState: () => ({ position: [10, 20, 30], velocity: [0, 0, 0], eyeHeight: 60, grounded: true, stance: 'stand', sprint: false, dive: 'none' }), step: () => null };
  const controller = new FPSController({ movement });
  controller.setThirdPerson(true);
  const blocked = controller.advance({}, 1 / 120);
  assert.equal(blocked.camera.thirdPerson, false);
  assert.deepEqual(blocked.camera.position, blocked.camera.eye);
  controller.setThirdPersonAllowed(true);
  controller.setThirdPerson(true);
  controller.setShoulder(-1);
  const allowed = controller.advance({}, 1 / 120);
  assert.equal(allowed.camera.thirdPerson, true);
  assert.equal(allowed.camera.shoulder, -1);
  assert.deepEqual(allowed.camera.position, allowed.camera.eye);
  const rendered = presentCamera(allowed.camera);
  assert.ok(rendered.position[1] !== allowed.camera.eye[1]);
  assert.deepEqual(rendered.aimOrigin, allowed.camera.eye);
});

test('public and ranked lobbies never advertise third person, and relay drops the camera', () => {
  const pub = createMatchmaking({ readyMaps: maps, publicQueue: true });
  pub.chaos.applyConfig([{ key: 'sv_thirdperson', value: '1' }]);
  const a = conn(), b = conn();
  pub.connect(a); pub.connect(b);
  pub.message(a, { type: 'search', ranked: true, playlist: { id: 'tdm' }, profile: profile('A') });
  pub.message(b, { type: 'search', playlist: { id: 'ranked_ffa' }, profile: profile('B') });
  assert.equal(a.last().thirdPersonAllowed, false);
  assert.equal(b.last().thirdPersonAllowed, false);
  let t = 0;
  const casual = createMatchmaking({ now: () => t, readyMaps: maps, publicQueue: true });
  casual.chaos.applyConfig([{ key: 'sv_thirdperson', value: '1' }]);
  const c = conn(), d = conn();
  casual.connect(c); casual.connect(d);
  casual.message(c, { type: 'search', playlist: { id: 'ffa' }, profile: profile('C') });
  casual.message(d, { type: 'search', playlist: { id: 'ffa' }, profile: profile('D') });
  assert.equal(c.last().thirdPersonAllowed, false);
  t = 16000; casual.tick();
  casual.message(c, { type: 'relay', kind: 'state', data: { pos: [1, 2, 3], vel: [0, 0, 0], yaw: 10, thirdPerson: true, camera: [80, 0, 70], eye: [4, 5, 6], tp: 1 } });
  const relayed = d.sent.filter(m => m.type === 'relay').at(-1);
  assert.equal(relayed.kind, 'state');
  assert.equal(relayed.data.thirdPerson, undefined);
  assert.equal(relayed.data.camera, undefined);
  assert.equal(relayed.data.eye, undefined);
  assert.equal(relayed.data.tp, undefined);
  assert.deepEqual(relayed.data.pos, [1, 2, 3]);
});

test('a private server can allow the camera without relaying a client view', () => {
  let t = 0;
  const mm = createMatchmaking({ now: () => t, readyMaps: maps, publicQueue: false });
  const a = conn(), b = conn();
  mm.connect(a); mm.connect(b);
  mm.message(a, { type: 'search', playlist: { id: 'ffa' }, profile: profile('A') });
  assert.equal(a.last().thirdPersonAllowed, false);
  mm.chaos.applyConfig([{ key: 'sv_thirdperson', value: '1' }]);
  mm.message(b, { type: 'search', playlist: { id: 'ffa' }, profile: profile('B') });
  assert.equal(b.last().thirdPersonAllowed, true);
  t = 16000; mm.tick();
  mm.message(a, { type: 'relay', kind: 'shot', data: { weapon: 'm16_mp', origin: [0, 0, 60], dir: [1, 0, 0], camera: [0, -40, 80], thirdPerson: true } });
  const shot = b.sent.filter(m => m.kind === 'shot').at(-1);
  assert.deepEqual(shot.data.origin, [0, 0, 60]);
  assert.equal(shot.data.camera, undefined);
  assert.equal(shot.data.thirdPerson, undefined);
  const ranked = conn();
  mm.connect(ranked);
  mm.message(ranked, { type: 'search', ranked: true, playlist: { id: 'tdm' }, profile: profile('R') });
  assert.equal(ranked.last().thirdPersonAllowed, false);
});

test('dedicated authority ignores a third-person claim and keeps the eye shot', async () => {
  const off = await createDedicatedMatch({ mode: 'tdm', mapId: 'test_map', players, arena: fixture().arena, stats, weapon: 'test_rifle', thirdPerson: true });
  assert.equal(off.snapshot().thirdPersonAllowed, false, 'competitive coverage cannot enable the camera');
  const before = replicatedIds(off.snapshot());
  assert.equal(off.input('p1', { seq: 0, moveY: 1, thirdPerson: true, camera: [50, 0, 80], eye: [50, 0, 90], viewOrigin: [1, 2, 3] }), true);
  off.step();
  const after = off.snapshot();
  assert.deepEqual(replicatedIds(after).players, before.players);
  assert.equal(after.players.some(player => player.camera || player.thirdPerson || player.eye), false);
  assert.equal('camera' in after, false);
  off.input('p1', { seq: 1, fire: true, yaw: 0, pitch: 0, thirdPerson: true, camera: [400, 0, 200] });
  off.step();
  const fired = off.snapshot().players.find(player => player.id === 'p1');
  const shot = off.takeEvents().find(event => event.type === 'shot');
  assert.deepEqual(shot.origin, aimFromBody(fired));
  const priv = await createDedicatedMatch({ mode: 'tdm', mapId: 'test_map', players, arena: fixture({ eligible: false }).arena, stats, weapon: 'test_rifle', thirdPerson: true });
  assert.equal(priv.snapshot().thirdPersonAllowed, true);
  const ids = replicatedIds(priv.snapshot());
  priv.input('p1', { seq: 0, thirdPerson: true, camera: [9, 9, 9] });
  priv.step();
  assert.deepEqual(replicatedIds(priv.snapshot()).players, ids.players);
});

test('a development host can allow third person and a ranked host cannot', async () => {
  function harness(development, eligible) {
    const f = fixture({ eligible });
    f.arena.dispose = () => {};
    const connection = () => ({ closed: false, sent: [], send(value) { this.sent.push(structuredClone(value)); } });
    const a = connection(), b = connection();
    const roster = [a, b].map((connection, i) => ({ connection, account: { verified: true, linkId: `12345678-1234-1234-1234-12345678900${i}`, name: `Player ${i}` } }));
    const host = createDedicatedHost({
      now: () => 0, allowDevelopment: development,
      loadArena: async () => ({ arena: f.arena, stats, weapon: 'test_rifle' }),
      standings: development ? null : { settle: async () => ({ accepted: true }) },
    });
    return { host, a, b, roster };
  }
  const blocked = harness(false, false);
  await assert.rejects(blocked.host.start({ mode: 'tdm', mapId: 'test_map', roster: blocked.roster, thirdPerson: true }), /coverage is incomplete/);
  const ranked = harness(false, true);
  await ranked.host.start({ mode: 'tdm', mapId: 'test_map', roster: ranked.roster, thirdPerson: true });
  assert.equal(ranked.a.sent.find(message => message.type === 'dedicated_ready').snapshot.thirdPersonAllowed, false);
  const dev = harness(true, false);
  await dev.host.start({ mode: 'tdm', mapId: 'test_map', roster: dev.roster, thirdPerson: true });
  const ready = dev.a.sent.find(message => message.type === 'dedicated_ready');
  assert.equal(ready.snapshot.thirdPersonAllowed, true);
  assert.deepEqual(replicatedIds(ready.snapshot).players, replicatedIds(dev.b.sent.find(message => message.type === 'dedicated_ready').snapshot).players);
  const locked = harness(true, false);
  await locked.host.start({ mode: 'tdm', mapId: 'test_map', roster: locked.roster, thirdPerson: false });
  assert.equal(locked.a.sent.find(message => message.type === 'dedicated_ready').snapshot.thirdPersonAllowed, false);
  await ranked.host.dispose();
  await dev.host.dispose();
  await locked.host.dispose();
});
