import * as THREE from '../vendor/three/three.module.js';
import { tracePenetratingShot } from '../game/bullet-penetration.mjs';
import { synthesizeGunshot, synthesizeReload } from '../game/gun-audio.mjs';
import { attachCombatSlice } from '../game/combat-slice.mjs';

const view = document.querySelector('#view');
const logEl = document.querySelector('#log');
const canvas = document.querySelector('#world');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x102018);
const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 8000);
camera.up.set(0, 0, 1);
scene.add(new THREE.AmbientLight(0xffffff, 0.7));
const sun = new THREE.DirectionalLight(0xfff4d2, 1.1);
sun.position.set(-40, -80, 180);
scene.add(sun);
scene.add(new THREE.Mesh(new THREE.BoxGeometry(420, 360, 2), new THREE.MeshStandardMaterial({ color: 0x24362a })));

const solids = [
  { name: 'wood', material: 'wood_plank', min: [40, -36, 0], max: [46, 36, 96], color: 0x8a5a32 },
  { name: 'sheet', material: 'sheet_metal', min: [40, 54, 0], max: [44, 126, 96], color: 0x9aa3a8 },
  { name: 'concrete', material: 'concrete_wall', min: [40, 144, 0], max: [78, 216, 96], color: 0x6d6a64 },
  { name: 'floor', material: 'concrete', min: [-400, -400, -8], max: [400, 400, 0], color: 0x1a2820, hidden: true },
];
const dummies = [
  { name: 'wood dummy', material: 'flesh', min: [78, -12, 0], max: [92, 12, 72], color: 0xc4553a, actor: { id: 'wood', hitLocation: 'torso_upper' } },
  { name: 'sheet dummy', material: 'flesh', min: [78, 78, 0], max: [92, 102, 72], color: 0xd7a15a, actor: { id: 'sheet', hitLocation: 'torso_upper' } },
  { name: 'concrete dummy', material: 'flesh', min: [110, 168, 0], max: [124, 192, 72], color: 0x4f7ea8, actor: { id: 'concrete', hitLocation: 'torso_upper' } },
];
function addBox(box) {
  if (box.hidden) return;
  const size = box.max.map((n, i) => n - box.min[i]);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({ color: box.color, roughness: 0.8 }));
  mesh.position.set((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2);
  scene.add(mesh);
}
for (const box of [...solids, ...dummies]) addBox(box);
function tag(text, at, color) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const g = c.getContext('2d'); g.fillStyle = color; g.font = 'bold 42px sans-serif'; g.fillText(text, 8, 64);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
  sprite.position.set(at[0], at[1], at[2]); sprite.scale.set(36, 7, 1); scene.add(sprite);
}
tag('WOOD', [43, 0, 112], '#e7c39a');
tag('SHEET METAL', [42, 90, 112], '#d5dde2');
tag('CONCRETE', [58, 180, 112], '#c8c2b8');

function rayAABB(start, end, box) {
  let tmin = 0, tmax = 1, normal = [0, 0, 1];
  if ([0, 1, 2].every(i => start[i] >= box.min[i] && start[i] <= box.max[i])) return { fraction: 0, normal, startSolid: true, allSolid: false, contents: 1, surfaceFlags: 0, material: box.material ?? '' };
  for (let i = 0; i < 3; i++) {
    const d = end[i] - start[i];
    if (Math.abs(d) < 1e-8) { if (start[i] < box.min[i] || start[i] > box.max[i]) return null; continue; }
    let ta = (box.min[i] - start[i]) / d, tb = (box.max[i] - start[i]) / d, n = -1;
    if (ta > tb) { const swap = ta; ta = tb; tb = swap; n = 1; }
    if (ta > tmin) { tmin = ta; normal = [0, 0, 0]; normal[i] = n; }
    tmax = Math.min(tmax, tb);
    if (tmin > tmax) return null;
  }
  if (!(tmin >= 0 && tmin <= 1)) return null;
  return { fraction: tmin, normal, startSolid: false, allSolid: false, contents: 1, surfaceFlags: box.surfaceFlags ?? 0, material: box.material ?? '', actor: box.actor ?? null };
}
function worldTrace(request) {
  const boxes = request.skipActors ? solids : solids.concat(dummies);
  let best = null;
  for (const box of boxes) {
    const hit = rayAABB(request.start, request.end, box);
    if (!hit) continue;
    if (hit.startSolid) return { ...hit, actor: request.skipActors ? null : box.actor ?? null };
    if (!best || hit.fraction < best.fraction) best = hit;
  }
  return best ?? { fraction: 1, normal: [0, 0, 1], startSolid: false, allSolid: false, contents: 0, surfaceFlags: 0, material: '' };
}

const people = [
  { id: 'ally', name: 'Reznov', position: [-30, 20, 0], team: 0, dead: false, firing: false, weapon: 'm16_mp' },
  { id: 'enemy', name: 'Mason', position: [24, 70, 0], team: 1, dead: false, firing: false, weapon: 'ak47_mp' },
  { id: 'quiet', name: 'Woods', position: [16, -50, 0], team: 1, dead: false, firing: false, weapon: 'm16_sd' },
];
const player = { position: [-20, 90, 0], eyeHeight: 64, velocity: [0, 0, 0], dive: 'none', sprint: false, yaw: 0 };
const state = { packet: { yaw: 0, pitch: 0, moveX: 0, moveY: 0, pressed: {} }, follow: false, look: { from: [-70, 90, 78], at: [70, 90, 36] }, driveLeft: 0, mode: 'wallbang' };
const marks = new THREE.Group();
scene.add(marks);
const slice = attachCombatSlice({
  parent: view, loadout: { lethal: 'frag', tactical: 'flash' }, localId: 'local', trace: worldTrace, THREE, scene,
  contacts: () => people, teamOf: id => id === 'local' ? 0 : people.find(p => p.id === id)?.team ?? 1,
  killerView: () => ({ self: { position: player.position, yaw: player.yaw } }),
  onBlast: () => {},
});

function resize() {
  const w = view.clientWidth || 800, h = view.clientHeight || 600;
  renderer.setSize(w, h, false); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix();
}
resize(); addEventListener('resize', resize);

function clearMarks() {
  while (marks.children.length) { const child = marks.children.pop(); child.geometry?.dispose(); child.material?.dispose(); }
}
function pointAlong(start, dir, distance) { return start.map((n, i) => n + dir[i] * distance); }
function shoot(weapon, origin, dir = [1, 0, 0]) {
  const impacts = tracePenetratingShot({ trace: worldTrace, start: origin, dir, range: 400, mask: 1, weapon });
  const end = impacts.length ? impacts[impacts.length - 1].point : pointAlong(origin, dir, 160);
  const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...origin), new THREE.Vector3(...end)]);
  marks.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: impacts.some(h => h.penetrated) ? 0xb6e38a : 0xff6a5a })));
  for (const hit of impacts) {
    const dot = new THREE.Mesh(new THREE.SphereGeometry(hit.actor ? 3.2 : 1.6, 10, 8), new THREE.MeshBasicMaterial({ color: hit.actor ? 0xffe08a : hit.cosmetic ? 0x9ad0ff : 0xff6a5a }));
    dot.position.set(...hit.point); marks.add(dot);
  }
  return impacts;
}
function passed(hits, id) { return hits.some(h => h.actor?.id === id && h.penetrated && h.damageScale > 0); }

const waves = document.querySelector('#waves');
function drawWave(title, sample) {
  const wrap = document.createElement('div');
  wrap.innerHTML = `<span>${title}</span>`;
  const c = document.createElement('canvas'); c.width = 280; c.height = 64;
  const g = c.getContext('2d'); g.strokeStyle = '#d6e7a8'; g.beginPath();
  const step = Math.max(1, Math.floor(sample.pcm.length / 280));
  for (let i = 0; i < 280; i++) {
    const v = sample.pcm[Math.min(sample.pcm.length - 1, i * step)];
    const y = 32 - v * 28;
    if (i === 0) g.moveTo(i, y); else g.lineTo(i, y);
  }
  g.stroke(); wrap.append(c); waves.append(wrap);
}
const samples = {
  pistol: synthesizeGunshot('pistol', { seed: 2 }),
  rifle: synthesizeGunshot('rifle', { seed: 2 }),
  distant: synthesizeGunshot('rifle', { seed: 2, distant: true }),
  reload: synthesizeReload('rifle', { empty: true, seed: 2 }),
};
drawWave('PISTOL', samples.pistol);
drawWave('RIFLE', samples.rifle);
drawWave('DISTANT', samples.distant);
drawWave('RELOAD', samples.reload);

const checks = [];
function note(ok, text) { checks.push({ ok, text }); }
function renderLog() {
  logEl.innerHTML = checks.map(item => `<span class="${item.ok ? 'pass' : 'fail'}">${item.ok ? 'PASS' : 'FAIL'}  ${item.text}</span>`).join('\n');
}
function runChecks() {
  checks.length = 0;
  const wood = shoot('m16_mp', [-10, 0, 40]);
  const smgWood = tracePenetratingShot({ trace: worldTrace, start: [-10, 8, 40], dir: [1, 0, 0], range: 400, mask: 1, weapon: 'mp5k_mp' });
  const sheet = shoot('ak47_mp', [-10, 90, 40]);
  const smgSheet = tracePenetratingShot({ trace: worldTrace, start: [-10, 96, 40], dir: [1, 0, 0], range: 400, mask: 1, weapon: 'mp5k_mp' });
  const pistol = shoot('m1911_mp', [-10, -12, 36]);
  const concrete = shoot('hk21_mp', [-10, 180, 40]);
  note(passed(wood, 'wood'), 'Rifle penetrates thin wood');
  note(passed(smgWood, 'wood'), 'SMG penetrates thin wood');
  note(passed(sheet, 'sheet'), 'Rifle penetrates sheet metal');
  note(!passed(smgSheet, 'sheet') && smgSheet.some(h => h.surface?.kind === 'sheet-metal' && !h.penetrated), 'SMG stops on sheet metal');
  note(!pistol.some(h => h.penetrated), 'Pistol does not wallbang');
  note(!concrete.some(h => h.penetrated) && concrete.some(h => h.surface?.kind === 'solid'), 'Concrete stops the LMG');
  note(samples.rifle.pcm.length !== samples.pistol.pcm.length && samples.distant.pcm.length > samples.rifle.pcm.length, 'Per-weapon and distant shot buffers');
  note(samples.reload.pcm.some(n => Math.abs(n) > 0.05), 'Reload buffer');
  slice.audio?.listen([0, 0, 0], [1, 0, 0]);
  const local = slice.audio?.shot({ weapon: 'm16_mp', local: true, minInterval: 0 });
  const far = slice.audio?.shot({ weapon: 'ak47_mp', position: [0, 2200, 0], local: false, minInterval: 0 });
  const quiet = slice.audio?.shot({ weapon: 'm16_sd', position: [80, 0, 0], local: false, minInterval: 0 });
  note(!!local?.played && far?.distant === true, 'Local crack and distant 3D report');
  note(quiet?.suppressed === true, 'Suppressed shot is flagged');
  renderLog();
  return { wood: passed(wood, 'wood'), sheet: passed(sheet, 'sheet'), smgSheet: passed(smgSheet, 'sheet'), pistol: pistol.some(h => h.penetrated), concrete: concrete.some(h => h.penetrated), audio: { local, far, quiet } };
}

function look(from, at) { state.follow = false; state.look = { from, at }; }
function arm() { for (let i = 0; i < 5; i++) slice.onKill(); }
function show(mode) {
  state.mode = mode;
  state.packet = { yaw: 0, pitch: 0, moveX: 0, moveY: 0, pressed: {} };
  state.driveLeft = 0;
  people.forEach(p => { p.firing = false; });
  if (mode === 'wallbang') { slice.onRespawn(); look([-90, 90, 92], [60, 90, 30]); }
  if (mode === 'radar') {
    slice.onRespawn();
    people.find(p => p.id === 'enemy').firing = true;
    people.find(p => p.id === 'quiet').firing = true;
    look([-40, 10, 70], [20, 20, 10]);
  }
  if (mode === 'uav') {
    slice.onRespawn(); arm();
    look([-40, 10, 90], [10, 20, 20]);
  }
  if (mode === 'rcxd') {
    slice.onRespawn(); arm();
    document.querySelector('[data-streak="rcxd"]')?.click();
    state.follow = true; state.packet = { yaw: 0, pitch: 0, moveY: 1, moveX: 0.4, pressed: {} }; state.driveLeft = 50;
  }
  if (mode === 'predator') {
    slice.onRespawn(); arm();
    document.querySelector('[data-streak="predator"]')?.click();
    state.follow = true; state.packet = { yaw: 0, pitch: 0, moveY: 0.2, moveX: 0.3, pressed: {} }; state.driveLeft = 70;
  }
  if (mode === 'frag') {
    slice.onRespawn(); look([-30, 40, 50], [40, 90, 20]);
    slice.step(1 / 60, { yaw: 0.4, pitch: -0.2, pressed: { throwLethal: true } }, player);
    for (let i = 0; i < 18; i++) slice.step(1 / 30, { yaw: 0.4, pitch: -0.2, pressed: {} }, player);
  }
  if (mode === 'flash') {
    slice.onRespawn(); look([-20, 40, 40], [30, 90, 10]);
    slice.step(1 / 20, { yaw: 0.2, pitch: 0, pressed: { throwTactical: true } }, player);
    for (let i = 0; i < 40; i++) slice.step(1 / 20, { yaw: 0.2, pitch: 0, pressed: {} }, player);
  }
  if (mode === 'killcam') {
    slice.onDeath({ killer: 'enemy', weapon: 'ak47_mp', name: 'Mason', clan: 'iLL', view: { position: [24, 70, 64], forward: [1, 0, -0.05], fov: 60, yaw: 0, pitch: 0.05, hideViewmodel: true } });
    state.follow = true;
  }
  if (mode === 'audio') { slice.onRespawn(); look([-90, 90, 92], [60, 90, 30]); slice.audio?.resume(); slice.audio?.shot({ weapon: 'm16_mp', local: true, minInterval: 0 }); slice.audio?.reload({ weapon: 'm16_mp', empty: false }); }
}
for (const id of ['audio', 'wallbang', 'radar', 'uav', 'rcxd', 'predator', 'frag', 'flash', 'killcam']) document.querySelector('#' + id).onclick = () => show(id);

const report = runChecks();
show(location.hash.slice(1) || 'wallbang');
window.__combatCheck = { ready: true, report, show, checks: () => checks.map(item => ({ ...item })) };

function frame() {
  resize();
  if (state.driveLeft > 0) state.driveLeft--;
  else if (state.mode === 'rcxd' || state.mode === 'predator') state.packet = { ...state.packet, moveX: 0, moveY: 0, pressed: {} };
  slice.step(1 / 60, state.packet, player);
  const ear = state.look?.from ?? player.position;
  slice.render({ camera: { position: ear, forward: [1, 0, 0], yaw: 0 } });
  const follow = state.follow ? slice.camera() : null;
  if (follow?.position && follow.forward) {
    camera.position.set(...follow.position);
    camera.lookAt(follow.position[0] + follow.forward[0], follow.position[1] + follow.forward[1], follow.position[2] + follow.forward[2]);
  } else {
    camera.position.set(...state.look.from);
    camera.lookAt(...state.look.at);
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
