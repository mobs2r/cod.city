import * as THREE from '../vendor/three/three.module.js';
import { WEAPONS, makeWeapon, beginReload, updateWeapon, consumeShot, zombieWave, canOccupy, findPath } from './rules.mjs';
import { playKenney } from '../kenney-audio.mjs';
import { createVoiceBoard } from '../kenney-voice.mjs';

const clamp = THREE.MathUtils.clamp;
const UP = new THREE.Vector3(0, 1, 0);

export function launchPrototype(mode, onExit, { boot = null } = {}) {
  const zombies = mode === 'zombies';
  const survival = mode === 'survival';
  const waves = zombies || survival;
  const mapName = boot?.slice?.map ?? (zombies ? 'Kino der Toten' : survival ? 'Underground' : 'Nuketown');
  const verifiedContent = boot?.content?.assetCount != null
    ? `${boot.content.assetCount} retail assets verified`
    : boot ? 'retail map payload verified' : 'runtime bridge offline';
  const root = document.createElement('section');
  root.className = 'fps-root';
  root.setAttribute('aria-label', `${mapName} ${zombies ? 'Zombies' : survival ? 'Survival' : 'Multiplayer'} browser slice`);
  root.innerHTML = `<canvas class="fps-view" tabindex="0" aria-label="Game view. WASD move, arrows aim, F fires, R reloads, E interacts, Escape pauses."></canvas>
    <div class="fps-hud"><div class="fps-top"><canvas class="fps-map" width="160" height="160" aria-label="Radar"></canvas><div class="fps-mode">${zombies ? 'ZOMBIES · SOLO' : survival ? 'SURVIVAL · SOLO' : 'MULTIPLAYER · OFFLINE BOTS'}<b id="fps-objective"></b></div></div>
    <div class="fps-label"><b>cod.city</b>${mapName.toUpperCase()} · LEGACY PROCEDURAL TEST</div>
    <div class="fps-feed" id="fps-feed"></div><div class="fps-notice" id="fps-notice"></div><div class="fps-crosshair"></div><div class="fps-hit">×</div>
    <div class="fps-bottom"><div class="fps-score"><b id="fps-score">0</b><small>${zombies ? 'POINTS' : survival ? 'CASH' : 'ELIMINATIONS / 20'}</small></div><div class="fps-health"><i></i></div><div class="fps-health-label"></div></div>
    <div class="fps-ammo"><small id="fps-weapon"></small><strong id="fps-mag"></strong><span id="fps-reserve"></span></div><div class="fps-reload"></div><div class="fps-prompt" hidden></div>
    <div class="fps-controls">WASD MOVE · MOUSE / ARROWS AIM · CLICK / F FIRE · RIGHT CLICK / Q ADS · R RELOAD · SHIFT SPRINT · E USE · V MELEE · ESC PAUSE</div><div class="fps-damage"></div></div>
    <div class="fps-top-buttons"><button id="fps-pause">PAUSE</button><button id="fps-menu">CHANNEL MENU</button></div>
    <div class="fps-overlay"><span class="kicker">cod.city · LEGACY PROCEDURAL TEST · NOT RETAIL GAMEPLAY</span><h1>${mapName.toUpperCase()}</h1><p>${zombies ? 'Start with the M1911, open the theater, buy wall weapons, and roll the Mystery Box.' : survival ? 'Hold the Underground platforms, earn cash, and use the weapon terminal between increasingly lethal waves.' : 'Free-for-all on Nuketown against five bots. First to 20 eliminations; the Ray Gun and Thunder Gun are in the loadout.'}</p><div class="actions"><button id="fps-start">START MATCH</button><button id="fps-restart" hidden>RESTART</button><button id="fps-leave">BACK TO CHANNELS</button></div><div class="keys">WASD: move · Mouse or arrow keys: aim · Click / F: fire · Right click / Q: aim down sights<br>R: reload · Shift: sprint · Ctrl: crouch · Space: jump · E: interact · V: melee · 1–${waves ? '2' : '5'}: weapon<br>${boot ? `${boot.dispatches} translated dispatches · ${boot.relocationsApplied.toLocaleString()} REL relocations · ${verifiedContent}` : verifiedContent}.</div></div>`;
  document.body.append(root);
  document.body.classList.add('in-game');
  const $ = selector => root.querySelector(selector);
  const canvas = $('.fps-view');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
  catch (error) { root.remove(); document.body.classList.remove('in-game'); throw new Error(`WebGL could not start: ${error.message}`); }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.28;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(zombies ? 0x16150f : survival ? 0x20252a : 0x7e938e);
  scene.fog = new THREE.FogExp2(zombies ? 0x16150f : survival ? 0x20252a : 0x7e938e, zombies ? .025 : .012);
  const camera = new THREE.PerspectiveCamera(78, 1, .06, 140);
  camera.rotation.order = 'YXZ';
  scene.add(camera);
  const hemi = new THREE.HemisphereLight(0xb6d4cf, 0x39422d, zombies ? 1.7 : 2.4);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe4b3, zombies ? 1.8 : 3);
  sun.position.set(-15, 30, 10); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, far: 75 });
  sun.shadow.bias = -.001;
  scene.add(sun);

  const obstacles = [], solids = [], actors = [], effects = [], pickups = [];
  const keys = new Set();
  const listeners = new AbortController();
  let audio, running = false, started = false, ended = false, disposed = false, hurried = false, countdownMark = '';
  const voice = createVoiceBoard(() => audio);
  let elapsed = 0, yaw = 0, pitch = 0, ads = false, adsBlend = 0, trigger = false, recoil = 0, hitTimer = 0, damageFlash = 0;
  let verticalSpeed = 0, jumpHeight = 0, bob = 0, lastHurt = -100, meleeTimer = 0, deathTimer = 0, botRespawns = [];
  let kills = 0, deaths = 0, points = waves ? (zombies ? 500 : 0) : 0, round = 0, waveRemaining = 0, spawnTimer = 0, intermission = 3;
  let current = 0, noticeTimer = 0, feed = [], boxTimer = 0, boxReward = null, gateOpen = !zombies;
  let inventory = waves ? [makeWeapon(WEAPONS[0])] : [1, 0, 2, 3, 4].map(i => makeWeapon(WEAPONS[i]));
  const player = { x: 0, z: 13, health: 100 };
  const raycaster = new THREE.Raycaster();
  const shotDirection = new THREE.Vector3();
  const minimapContext = $('.fps-map').getContext('2d');
  const hud = Object.fromEntries(['objective', 'score', 'weapon', 'mag', 'reserve', 'notice', 'feed'].map(id => [id, $(`#fps-${id}`)]));
  const healthBar = $('.fps-health i'), healthText = $('.fps-health-label'), crosshair = $('.fps-crosshair'), hitEl = $('.fps-hit'), damageEl = $('.fps-damage'), reloadEl = $('.fps-reload'), promptEl = $('.fps-prompt');
  const overlay = $('.fps-overlay');

  function texture(base, type = 'concrete') {
    const surface = document.createElement('canvas'); surface.width = surface.height = 128;
    const ctx = surface.getContext('2d'); ctx.fillStyle = base; ctx.fillRect(0, 0, 128, 128);
    let seed = 941;
    for (let i = 0; i < 2700; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const x = seed % 128; seed = (seed * 1664525 + 1013904223) >>> 0;
      ctx.fillStyle = `rgba(${i % 2 ? '0,0,0' : '210,215,200'},.08)`;
      ctx.fillRect(x, seed % 128, 1 + i % 3, 1 + i % 2);
    }
    ctx.strokeStyle = '#00000045'; ctx.lineWidth = 3;
    if (type === 'brick') {
      for (let y = 0; y < 128; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(128, y); ctx.stroke(); for (let x = y % 64 ? 0 : 32; x < 128; x += 64) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 32); ctx.stroke(); } }
    } else if (type === 'metal') {
      for (let x = 0; x < 128; x += 12) { ctx.fillStyle = '#00000040'; ctx.fillRect(x, 0, 3, 128); ctx.fillStyle = '#ffffff12'; ctx.fillRect(x + 3, 0, 2, 128); }
    } else { ctx.strokeRect(0, 0, 128, 128); }
    const map = new THREE.CanvasTexture(surface); map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace; map.repeat.set(2, 2); return map;
  }
  const concrete = new THREE.MeshStandardMaterial({ map: texture('#596358'), roughness: .95 });
  const brick = new THREE.MeshStandardMaterial({ map: texture('#6c5b46', 'brick'), roughness: 1 });
  const olive = new THREE.MeshStandardMaterial({ map: texture('#425345', 'metal'), metalness: .45, roughness: .68 });
  const rust = new THREE.MeshStandardMaterial({ map: texture('#754a35', 'metal'), metalness: .35, roughness: .75 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x293b37, metalness: .7, roughness: .45 });
  const wood = new THREE.MeshStandardMaterial({ map: texture('#786046', 'metal'), roughness: .9 });

  function block(x, y, z, w, h, d, material, collision = false, parent = scene) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z); mesh.castShadow = mesh.receiveShadow = true; parent.add(mesh);
    if (collision) { const box = { minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, mesh }; obstacles.push(box); solids.push(mesh); mesh.userData.collider = box; }
    return mesh;
  }
  function label(text, x, y, z, width, height, color = '#e2dfbd', rotation = 0, background = '#18251d') {
    const surface = document.createElement('canvas'); surface.width = 512; surface.height = 128;
    const ctx = surface.getContext('2d'); ctx.fillStyle = background; ctx.fillRect(0, 0, 512, 128); ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.strokeRect(8, 8, 496, 112);
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'bold 44px Arial'; ctx.fillText(text, 256, 68, 470);
    const map = new THREE.CanvasTexture(surface); map.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide })); sign.position.set(x, y, z); sign.rotation.y = rotation; scene.add(sign); return sign;
  }
  function lamp(x, z, color = 0xffcf86) {
    block(x, 3, z, .15, 6, .15, steel);
    block(x, 5.85, z + .55, .18, .16, 1.3, steel);
    block(x, 5.73, z + 1, .6, .12, .45, new THREE.MeshBasicMaterial({ color }));
    const light = new THREE.PointLight(color, 30, 13, 2); light.position.set(x, 5.2, z + .8); scene.add(light);
  }
  const floorMap = texture(zombies ? '#3d3a32' : survival ? '#4a5053' : '#687268'); floorMap.repeat.set(18, 18);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshStandardMaterial({ map: floorMap, roughness: 1 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  block(0, 2.6, -19.5, 40, 5.2, 1, brick, true); block(-19.5, 2.6, 0, 1, 5.2, 40, brick, true); block(19.5, 2.6, 0, 1, 5.2, 40, brick, true); block(0, 2.6, 19.5, 40, 5.2, 1, brick, true);
  let gate;
  if (zombies) {
    // Kino: foyer, central auditorium, stage, dressing-room route and purchasable theater doors.
    block(0, .6, -13.5, 15, 1.2, 5, wood, true); label('KINO DER TOTEN', 0, 3.4, -18.94, 9, 1, '#d7c18b');
    block(-11.5, 1.7, -1, 6, 3.4, 13, brick, true); block(11.5, 1.7, -1, 6, 3.4, 13, brick, true);
    for (const side of [-1, 1]) for (let row = 0; row < 4; row++) for (let seat = 0; seat < 3; seat++) block(side * (2.8 + seat * 1.15), .45, 2 + row * 2, .75, .9, .75, wood, true);
    block(0, 2.1, -7, 8, 4.2, .55, concrete, false); gate = block(0, 1.65, -7, 3.5, 3.3, .6, olive, true);
    label('STAGE', 0, 3.15, -6.68, 3.2, .62, '#dfc98f'); label('LOBBY', -15, 2.8, 18.94, 3.8, .7, '#c8b780', Math.PI);
    for (const [x, z] of [[-15, -14], [15, -14], [-8, 12], [8, 12], [0, -2]]) lamp(x, z, 0xd6a85f);
  } else if (survival) {
    // Underground: two rails, island platforms, stair cores, train cars and equipment concourse.
    for (const x of [-12, 12]) { block(x, .12, 0, 5, .24, 39, steel); for (let z = -17; z < 18; z += 3) block(x, .28, z, 4.5, .22, .35, wood); }
    block(0, .35, 0, 13, .7, 39, concrete, false);
    block(-12, 1.45, -5, 3.8, 2.9, 15, rust, true); block(12, 1.45, 7, 3.8, 2.9, 14, olive, true);
    block(-5.5, 1.8, -10, 3.5, 3.6, 5, concrete, true); block(5.5, 1.8, 10, 3.5, 3.6, 5, concrete, true);
    label('UNDERGROUND', 0, 3.35, -18.94, 8, .9, '#d9e5e1'); label('MIND THE GAP', 0, 1.1, 18.94, 7, .7, '#d9e5e1', Math.PI);
    for (const z of [-15, -7, 1, 9, 16]) { lamp(-5, z, 0xe6ede4); lamp(5, z, 0xe6ede4); }
    gate = block(30, 0, 30, .1, .1, .1, steel, false); gate.visible = false;
  } else {
    // Nuketown: opposing houses, back yards, central buses and the open street sightline.
    block(-13, 2.3, 0, 8, 4.6, 12, olive, true); block(13, 2.3, 0, 8, 4.6, 12, rust, true);
    block(-13, 1.5, 10, 7, 3, 5, wood, true); block(13, 1.5, -10, 7, 3, 5, wood, true);
    block(-3.2, 1.5, -1, 3.3, 3, 10, olive, true); block(3.2, 1.5, 2, 3.3, 3, 9, rust, true);
    block(0, 1.1, 13.5, 5.5, 2.2, 3.2, concrete, true); block(0, 1.1, -13.5, 5.5, 2.2, 3.2, concrete, true);
    label('NUKETOWN', 0, 3.3, -18.94, 7.5, .9, '#f0e2ad'); label('POPULATION', 0, 2.5, 18.94, 6, .75, '#f0e2ad', Math.PI);
    for (const [x, z] of [[-8, -14], [8, -14], [-8, 13], [8, 13]]) lamp(x, z, 0xffefd0);
    gate = block(30, 0, 30, .1, .1, .1, steel, false); gate.visible = false;
  }

  const boxPosition = new THREE.Vector3(zombies ? -7 : survival ? 6 : -4, 0, zombies ? 15 : survival ? 15 : 14);
  const mystery = new THREE.Group(); mystery.position.copy(boxPosition); scene.add(mystery);
  block(0, .6, 0, 2.4, 1.2, 1, wood, false, mystery);
  const lid = block(0, 1.23, 0, 2.5, .18, 1.05, wood, false, mystery);
  const boxGlow = new THREE.PointLight(0x81edac, 0, 9); boxGlow.position.copy(boxPosition).add(new THREE.Vector3(0, 2, 0)); scene.add(boxGlow);
  mystery.visible = waves;
  label(survival ? 'WEAPON TERMINAL' : '?  ?  ?', boxPosition.x, .75, boxPosition.z + .51, survival ? 3.2 : 2, .5, '#eff1b5');
  const wallBuy = new THREE.Vector3(zombies ? 6 : -6, 0, 17.5);
  if (waves) label(survival ? 'MP5K / $500' : 'MP5K / 500', wallBuy.x, 1.7, 18.94, 3.7, .8, '#9bc6a0', Math.PI);

  // Procedural prototype only. Retail gun, kino, and cue banks are separate.
  function footMaterial() {
    if (zombies) return player.z > 12 ? 'carpet' : 'wood';
    if (survival) return Math.abs(player.x) > 9 ? 'wood' : 'concrete';
    return Math.abs(player.x) > 16 ? 'grass' : 'concrete';
  }
  function sound(kind, volume = .08) {
    if (!audio || audio.state !== 'running') return;
    if (playKenney(audio, kind)) return;
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.connect(gain); gain.connect(audio.destination);
    const frequencies = { shot: [100, 35], ray: [700, 140], thunder: [65, 15], reload: [440, 170], hit: [1100, 380], hurt: [90, 30], melee: [90, 30], buy: [420, 840], round: [160, 400] };
    const [a, b] = frequencies[kind] || frequencies.shot;
    osc.type = kind === 'buy' || kind === 'round' ? 'sine' : 'sawtooth';
    osc.frequency.setValueAtTime(a, audio.currentTime); osc.frequency.exponentialRampToValueAtTime(b, audio.currentTime + .13);
    gain.gain.setValueAtTime(volume, audio.currentTime); gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .16); osc.start(); osc.stop(audio.currentTime + .17);
  }
  function notice(text, seconds = 2.3) { hud.notice.textContent = text; noticeTimer = seconds; }
  function log(text) { feed.unshift({ text, left: 5 }); feed = feed.slice(0, 4); hud.feed.textContent = feed.map(item => item.text).join('\n'); hud.feed.style.whiteSpace = 'pre-line'; }

  const viewGun = new THREE.Group(); camera.add(viewGun);
  let flash;
  function buildGun() {
    for (const child of [...viewGun.children]) { child.traverse(item => { item.geometry?.dispose(); if (item.material) item.material.dispose(); }); viewGun.remove(child); }
    const def = inventory[current].definition;
    const metal = new THREE.MeshStandardMaterial({ color: 0x222b2b, metalness: .7, roughness: .35, depthTest: false });
    const trim = new THREE.MeshStandardMaterial({ color: def.color, metalness: .45, roughness: .6, depthTest: false });
    const glove = new THREE.MeshStandardMaterial({ color: 0x3d4935, depthTest: false });
    const pistol = def.kind === 'pistol', thunder = def.kind === 'thunder', ray = def.kind === 'ray';
    const bodyWidth = thunder ? .3 : pistol ? .1 : .15;
    block(0, 0, -.24, bodyWidth, .14, pistol ? .34 : .62, metal, false, viewGun);
    block(0, -.13, -.07, .09, .23, .1, trim, false, viewGun).rotation.x = -.25;
    block(0, -.08, -.3, .11, .19, .14, trim, false, viewGun).rotation.x = .15;
    block(0, .09, -.15, .035, .065, .05, metal, false, viewGun);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(ray ? .09 : thunder ? .16 : .025, ray ? .09 : thunder ? .16 : .025, .38, 12), trim);
    barrel.rotation.x = Math.PI / 2; barrel.position.set(0, .01, -.66); viewGun.add(barrel);
    if (ray || thunder) {
      for (let i = 0; i < 4; i++) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(thunder ? .165 : .095, .012, 6, 16), new THREE.MeshBasicMaterial({ color: ray ? 0x89ff96 : 0xa9efff, depthTest: false })); ring.position.set(0, .01, -.52 - i * .08); viewGun.add(ring);
      }
    } else {
      block(0, .07, -.58, .025, .075, .04, metal, false, viewGun);
      if (!pistol) block(0, -.01, -.4, .17, .13, .22, trim, false, viewGun);
    }
    block(.03, -.2, .08, .15, .15, .3, glove, false, viewGun).rotation.x = -.35;
    if (!pistol) block(-.11, -.12, -.39, .13, .13, .26, glove, false, viewGun).rotation.z = .2;
    flash = new THREE.Mesh(new THREE.SphereGeometry(thunder ? .2 : .09, 6, 4), new THREE.MeshBasicMaterial({ color: ray ? 0x8aff8c : thunder ? 0xb4efff : 0xffd875, transparent: true, opacity: .9, depthTest: false })); flash.position.set(0, .01, -.88); flash.visible = false; viewGun.add(flash);
    viewGun.traverse(item => { item.renderOrder = 10; item.castShadow = false; });
  }
  buildGun();

  function makeActor(x, z, zombie = zombies) {
    const group = new THREE.Group(); group.position.set(x, 0, z); scene.add(group);
    const cloth = new THREE.MeshStandardMaterial({ color: zombie ? 0x454b37 : 0x617364, roughness: 1 });
    const armor = new THREE.MeshStandardMaterial({ color: zombie ? 0x493c2f : 0x293b33, roughness: .8 });
    const skin = new THREE.MeshStandardMaterial({ color: zombie ? 0x91a779 : 0xaf9b7c, roughness: 1 });
    const actor = { group, x, z, health: waves ? zombieWave(round).health : 100, zombie, cooldown: 1.7, path: [], pathTimer: 0, limbs: [], hits: [], alive: true, phase: Math.random() * 6 };
    const torso = block(0, 1.05, 0, .59, .68, .34, cloth, false, group); actor.hits.push(torso);
    block(0, 1.15, .2, .46, .42, .08, armor, false, group);
    const head = block(0, 1.61, 0, .31, .34, .3, skin, false, group); head.userData.head = true; actor.hits.push(head);
    if (!zombie) { block(0, 1.8, 0, .39, .14, .37, armor, false, group); block(.27, 1.05, .45, .1, .12, .65, steel, false, group); }
    else for (const dx of [-.085, .085]) block(dx, 1.66, .16, .045, .025, .02, new THREE.MeshBasicMaterial({ color: 0xffa625 }), false, group);
    for (const sign of [-1, 1]) {
      const leg = block(sign * .17, .38, 0, .21, .72, .23, armor, false, group); actor.limbs.push(leg); actor.hits.push(leg);
      const arm = block(sign * .39, 1.05, zombie ? .23 : .16, .18, .65, .19, cloth, false, group); arm.rotation.x = zombie ? -1.1 : -.45; actor.hits.push(arm);
    }
    actor.hits.forEach(mesh => { mesh.userData.actor = actor; });
    actors.push(actor); return actor;
  }
  const spawnPoints = [[-16, -15], [15, -15], [-16, 1], [15, 15], [0, -16], [-14, 15]];
  function spawnEnemy() {
    let available = spawnPoints.filter(([x, z]) => (gateOpen || z > -6) && Math.hypot(player.x - x, player.z - z) > 10);
    if (!available.length) available = spawnPoints.filter(([, z]) => gateOpen || z > -6);
    const [x, z] = available[Math.floor(Math.random() * available.length)]; makeActor(x, z);
  }
  function lineOfSight(from, to) {
    const direction = new THREE.Vector3().subVectors(to, from), distance = direction.length();
    raycaster.set(from, direction.normalize()); raycaster.far = distance;
    return raycaster.intersectObjects(solids, false).length === 0;
  }
  function tracer(from, to, color = 0xffddb0) {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([from.clone(), to.clone()]), new THREE.LineBasicMaterial({ color, transparent: true, opacity: .8 })); scene.add(line); effects.push({ mesh: line, left: .08, duration: .08 });
  }
  function burst(position, color, size = .2) {
    const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(size, 1), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .85, wireframe: size > 1 })); mesh.position.copy(position); scene.add(mesh); effects.push({ mesh, left: .22, duration: .22, expand: true });
  }
  function dropAmmo(x, z) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(.4, .4, .4), new THREE.MeshStandardMaterial({ color: 0xa2d775, emissive: 0x264d15 })); mesh.position.set(x, .7, z); scene.add(mesh); pickups.push({ mesh, left: 20 });
  }
  function damageActor(actor, damage, headshot = false) {
    if (!actor.alive) return;
    actor.health -= damage; if (waves) points += 10;
    hitTimer = .15; hitEl.classList.remove('kill'); sound('hit', .025);
    if (actor.health > 0) return;
    actor.alive = false; actor.group.visible = false;
    kills++; points += waves ? headshot ? 100 : 60 : 0;
    hitEl.classList.add('kill'); log(`${headshot ? 'HEADSHOT' : 'ELIMINATED'}  +${waves ? headshot ? 100 : 60 : 1}`);
    burst(new THREE.Vector3(actor.x, .8, actor.z), zombies ? 0x8b8257 : 0xa0b783, .3);
    if (!waves) botRespawns.push(2.7);
    if (waves && kills % 7 === 0) dropAmmo(actor.x, actor.z);
    if (!waves && kills >= 20) endMatch('VICTORY', '20 eliminations. Combat training complete.');
  }

  function fire() {
    if (!running || player.health <= 0) return;
    const weapon = inventory[current], def = weapon.definition;
    if (!consumeShot(weapon)) { if (!weapon.ammo) reload(); return; }
    sound(def.kind === 'ray' ? 'ray' : def.kind === 'thunder' ? 'thunder' : 'shot', def.kind === 'thunder' ? .15 : .055);
    recoil += def.recoil; flash.visible = true;
    scene.updateMatrixWorld(true);
    camera.getWorldDirection(shotDirection);
    const origin = camera.position.clone();
    if (def.kind === 'thunder') {
      for (const actor of actors.filter(actor => actor.alive)) {
        const target = new THREE.Vector3(actor.x, 1, actor.z), delta = target.clone().sub(origin);
        if (delta.length() < 12 && delta.normalize().dot(shotDirection) > .73 && lineOfSight(origin, target)) damageActor(actor, def.damage);
      }
      burst(origin.clone().addScaledVector(shotDirection, 4), 0x99dfff, 2); return;
    }
    const half = (adsBlend > .8 ? 0.16 : 0.22) * Math.PI / 180, spread = half * 2;
    shotDirection.add(new THREE.Vector3((Math.random() - .5) * spread, (Math.random() - .5) * spread, (Math.random() - .5) * spread)).normalize();
    raycaster.set(origin, shotDirection); raycaster.far = 70;
    const targets = actors.filter(actor => actor.alive).flatMap(actor => actor.hits);
    const hit = raycaster.intersectObjects([...solids, ...targets], false)[0];
    const end = hit?.point ?? origin.clone().addScaledVector(shotDirection, 65);
    tracer(origin.clone().add(new THREE.Vector3(0, -.12, 0)), end, def.kind === 'ray' ? 0x80ff89 : 0xffd48a);
    if (hit?.object.userData.actor) damageActor(hit.object.userData.actor, def.damage * (hit.object.userData.head ? 2.4 : 1), Boolean(hit.object.userData.head));
    if (def.kind === 'ray' && hit) {
      burst(end, 0x80ff89, .8);
      for (const actor of actors.filter(actor => actor.alive && actor !== hit.object.userData.actor)) {
        const target = new THREE.Vector3(actor.x, 1, actor.z);
        if (target.distanceTo(end) < 2.7 && lineOfSight(end.clone().addScaledVector(shotDirection, -.1), target)) damageActor(actor, def.damage * .65);
      }
    } else if (hit) burst(end, 0xbda987, .08);
  }
  function reload() { if (running && beginReload(inventory[current])) sound('reload', .045); }
  function switchWeapon(index) {
    if (!running || index < 0 || index >= inventory.length || current === index) return;
    inventory[current].reloadLeft = 0; current = index; buildGun();
  }
  function melee() {
    if (!running || meleeTimer > 0) return;
    meleeTimer = .65; sound('melee', .05); camera.getWorldDirection(shotDirection);
    const origin = camera.position.clone();
    for (const actor of actors.filter(actor => actor.alive)) {
      const target = new THREE.Vector3(actor.x, 1, actor.z), delta = target.clone().sub(origin);
      if (delta.length() < 2 && delta.normalize().dot(shotDirection) > .45 && lineOfSight(origin, target)) { damageActor(actor, 150); break; }
    }
  }
  function hurt(amount) {
    if (player.health <= 0 || !running) return;
    player.health = Math.max(0, player.health - amount); lastHurt = elapsed; damageFlash = .65; sound('hurt', .04);
    if (player.health <= 0) {
      deaths++; trigger = false;
      if (waves) endMatch(zombies ? 'YOU SURVIVED' : 'SURVIVAL ENDED', `${round} rounds · ${kills} eliminations · ${points} ${zombies ? 'points' : 'cash'}`);
      else { deathTimer = 2; notice('ELIMINATED\nRespawning…', 2); }
    }
  }
  function interact() {
    if (!running || !waves) return;
    if (Math.hypot(player.x - boxPosition.x, player.z - boxPosition.z) < 3.2) {
      if (boxReward) {
        const reward = makeWeapon(boxReward);
        if (inventory.length < 2) { inventory.push(reward); current = inventory.length - 1; } else inventory[current] = reward;
        notice(boxReward.name); boxReward = null; lid.rotation.x = 0; boxGlow.intensity = 0; buildGun(); return;
      }
      if (boxTimer > 0) return;
      if (points < 950) { notice(`${survival ? 'WEAPON TERMINAL' : 'MYSTERY BOX'} · 950 ${survival ? 'CASH' : 'POINTS'}`, 1.2); return; }
      points -= 950; boxTimer = 3; lid.rotation.x = -.65; boxGlow.intensity = 35; sound('buy'); return;
    }
    if (Math.hypot(player.x - wallBuy.x, player.z - wallBuy.z) < 3) {
      if (points < 500) { notice(`MP5K · 500 ${survival ? 'CASH' : 'POINTS'}`, 1.2); return; }
      points -= 500;
      const existing = inventory.find(weapon => weapon.definition.id === 'mp5k_zm');
      if (existing) existing.reserve = WEAPONS[2].reserve;
      else if (inventory.length < 2) { inventory.push(makeWeapon(WEAPONS[2])); current = inventory.length - 1; }
      else inventory[current] = makeWeapon(WEAPONS[2]);
      buildGun(); sound('buy'); notice('MP5K READY', 1); return;
    }
    if (zombies && !gateOpen && Math.hypot(player.x, player.z + 7) < 5) {
      if (points < 750) { notice('OPEN THEATER DOORS · 750 POINTS', 1.2); return; }
      points -= 750; gateOpen = true; gate.visible = false;
      obstacles.splice(obstacles.indexOf(gate.userData.collider), 1); solids.splice(solids.indexOf(gate), 1);
      notice('THEATER OPEN'); sound('buy');
    }
  }

  function move(entity, dx, dz, radius) {
    if (canOccupy(entity.x + dx, entity.z, radius, obstacles)) entity.x += dx;
    if (canOccupy(entity.x, entity.z + dz, radius, obstacles)) entity.z += dz;
    entity.x = clamp(entity.x, -18.5, 18.5); entity.z = clamp(entity.z, -18.5, 18.5);
  }
  function updateActors(dt) {
    for (const actor of actors) {
      if (!actor.alive) continue;
      actor.cooldown -= dt; actor.pathTimer -= dt;
      const deltaX = player.x - actor.x, deltaZ = player.z - actor.z, distance = Math.hypot(deltaX, deltaZ);
      const from = new THREE.Vector3(actor.x, 1.35, actor.z), to = new THREE.Vector3(player.x, 1.2, player.z);
      const visible = distance < 28 && lineOfSight(from, to);
      if (actor.pathTimer <= 0) { actor.path = findPath(actor, player, obstacles); actor.pathTimer = .7 + Math.random() * .3; }
      if (player.health > 0 && (actor.zombie ? distance > 1.15 : distance > 8 || !visible)) {
        let target = visible ? player : actor.path[0];
        if (target) {
          let dx = target.x - actor.x, dz = target.z - actor.z, len = Math.hypot(dx, dz);
          if (len < .2 && actor.path.length) { actor.path.shift(); target = actor.path[0]; if (target) { dx = target.x - actor.x; dz = target.z - actor.z; len = Math.hypot(dx, dz); } }
          if (len > .05) {
            const speed = actor.zombie ? zombieWave(round).speed : 2.5;
            let sx = 0, sz = 0;
            for (const other of actors) { if (other === actor || !other.alive) continue; const ox = actor.x - other.x, oz = actor.z - other.z, d = Math.hypot(ox, oz); if (d < .7 && d > .01) { sx += ox / d * .5; sz += oz / d * .5; } }
            move(actor, (dx / len * speed + sx) * dt, (dz / len * speed + sz) * dt, .34);
          }
        }
      }
      actor.group.position.set(actor.x, 0, actor.z); actor.group.rotation.y = Math.atan2(deltaX, deltaZ);
      actor.limbs.forEach((limb, i) => { limb.rotation.x = Math.sin(elapsed * (actor.zombie ? 4 : 8) + actor.phase + i * Math.PI) * .35; });
      if (player.health > 0 && visible && actor.cooldown <= 0 && (actor.zombie ? distance < 1.65 : distance < 25)) {
        actor.cooldown = actor.zombie ? 1 : .65 + Math.random() * .45;
        if (actor.zombie) hurt(34);
        else { tracer(from, camera.position, 0xff7451); if (Math.random() < Math.max(.15, .65 - distance * .016)) hurt(13); }
      }
    }
    // Remove dead models between frames to keep long Zombies sessions bounded.
    for (let i = actors.length - 1; i >= 0; i--) if (!actors[i].alive) { const actor = actors.splice(i, 1)[0]; actor.group.traverse(mesh => { mesh.geometry?.dispose(); if (mesh.material && mesh.material !== steel) mesh.material.dispose(); }); scene.remove(actor.group); }
  }

  function updatePlayer(dt) {
    const w = inventory[current]; inventory.forEach(item => updateWeapon(item, dt));
    if (deathTimer > 0) {
      deathTimer -= dt;
      if (deathTimer <= 0) { player.x = 0; player.z = 13; player.health = 100; lastHurt = elapsed; inventory = [1, 0, 2, 3, 4].map(i => makeWeapon(WEAPONS[i])); current = 0; buildGun(); }
      return;
    }
    if (keys.has('ArrowLeft')) yaw += dt * 1.65;
    if (keys.has('ArrowRight')) yaw -= dt * 1.65;
    if (keys.has('ArrowUp')) pitch = clamp(pitch + dt, -1.35, 1.35);
    if (keys.has('ArrowDown')) pitch = clamp(pitch - dt, -1.35, 1.35);
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const strafe = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const crouched = keys.has('ControlLeft')||keys.has('ControlRight'), sprint = keys.has('ShiftLeft') && forward > 0 && !ads && !crouched;
    const speed = crouched ? 2 : ads ? 2.5 : sprint ? 7 : 4.6;
    const length = Math.hypot(forward, strafe) || 1;
    move(player, (-Math.sin(yaw) * forward + Math.cos(yaw) * strafe) / length * speed * dt, (-Math.cos(yaw) * forward - Math.sin(yaw) * strafe) / length * speed * dt, .36);
    if ((forward || strafe) && jumpHeight === 0 && player.health > 0) voice.step(footMaterial(), sprint ? 260 : crouched ? 480 : 360);
    if (forward || strafe) bob += dt * (sprint ? 14 : 9);
    if (jumpHeight > 0 || verticalSpeed > 0) { verticalSpeed -= 16 * dt; jumpHeight = Math.max(0, jumpHeight + verticalSpeed * dt); if (jumpHeight === 0) verticalSpeed = 0; }
    if (elapsed - lastHurt > 4 && player.health < 100) player.health = Math.min(100, player.health + dt * 22);
    adsBlend += ((ads && !w.reloadLeft ? 1 : 0) - adsBlend) * Math.min(1, dt / w.definition.ads * 4);
    camera.position.set(player.x, (crouched ? 1.13 : 1.68) + jumpHeight + (forward || strafe ? Math.sin(bob) * .035 : 0), player.z);
    camera.rotation.set(pitch, yaw, 0);
    camera.fov = 78 - adsBlend * 23 + (sprint ? 5 : 0); camera.updateProjectionMatrix();
    const reloadTilt = w.reloadLeft ? Math.sin((1 - w.reloadLeft / w.reloadDuration) * Math.PI) : 0;
    viewGun.position.set(.24 * (1 - adsBlend), -.24 - .07 * adsBlend - reloadTilt * .2, -.36 + recoil);
    viewGun.position.x += Math.sin(bob * .5) * .009 * (1 - adsBlend);
    viewGun.rotation.set(reloadTilt * -.7 + recoil + (meleeTimer > .35 ? -.8 : 0), reloadTilt * .35, reloadTilt * -.6);
    recoil = Math.max(0, recoil - dt * .25); meleeTimer = Math.max(0, meleeTimer - dt);
    flash.visible = w.cooldown > w.definition.interval - .045;
    if (trigger && w.definition.automatic && !sprint) fire();
  }

  function updateRound(dt) {
    if (!waves) {
      botRespawns = botRespawns.map(time => time - dt).filter(time => { if (time <= 0) { spawnEnemy(); return false; } return true; });
      if (!hurried && elapsed >= 270 && elapsed < 300) { hurried = true; voice.line('hurry'); }
      if (elapsed > 300) endMatch('TIME LIMIT', `${kills} eliminations · ${deaths} deaths`);
      return;
    }
    if (round === 0 && intermission > 0) {
      const mark = intermission > 2 ? 'ready' : intermission > 1 ? 'set' : 'go';
      if (mark !== countdownMark) { countdownMark = mark; voice.line(mark); }
    }
    if (waveRemaining === 0 && actors.every(actor => !actor.alive)) {
      if (intermission < 0) { intermission = 7; points += 100; notice(`ROUND ${round} COMPLETE\n+100 POINTS`, 3); voice.jingle('clear'); }
      intermission -= dt;
      if (intermission <= 0) { round++; waveRemaining = zombieWave(round).count; spawnTimer = 0; intermission = -1; notice(`ROUND ${round}`, 3); sound('round'); voice.round(round); }
    }
    if (waveRemaining > 0) {
      spawnTimer -= dt;
      if (spawnTimer <= 0 && actors.length < 20) { spawnEnemy(); waveRemaining--; spawnTimer = Math.max(.6, 1.4 - round * .05); }
    }
    if (boxTimer > 0) { boxTimer -= dt; if (boxTimer <= 0) { boxReward = WEAPONS[Math.floor(Math.random() * WEAPONS.length)]; notice(`${survival ? 'WEAPON TERMINAL' : 'MYSTERY BOX'}\n${boxReward.name}`, 3); sound('buy'); } }
    lid.position.y = 1.23 + (boxTimer > 0 || boxReward ? .32 : 0);
    for (let i = pickups.length - 1; i >= 0; i--) {
      const drop = pickups[i]; drop.left -= dt; drop.mesh.rotation.y += dt * 2;
      if (Math.hypot(player.x - drop.mesh.position.x, player.z - drop.mesh.position.z) < 1.4) { inventory.forEach(weapon => { weapon.reserve = weapon.definition.reserve; weapon.ammo = weapon.definition.clip; }); notice('MAX AMMO'); sound('buy'); drop.left = 0; }
      if (drop.left <= 0) { scene.remove(drop.mesh); drop.mesh.geometry.dispose(); drop.mesh.material.dispose(); pickups.splice(i, 1); }
    }
  }

  function updateHud(dt) {
    const weapon = inventory[current];
    hud.objective.textContent = waves ? `${survival ? 'WAVE' : 'ROUND'} ${round || '—'} · ${actors.length + waveRemaining} REMAINING` : `${kills} / 20 · ${Math.max(0, 5 - Math.ceil(elapsed / 60))}:${String(Math.max(0, Math.floor(300 - elapsed) % 60)).padStart(2, '0')}`;
    hud.score.textContent = waves ? points : kills; hud.weapon.textContent = weapon.definition.name;
    hud.mag.textContent = weapon.ammo; hud.reserve.textContent = ` / ${weapon.reserve}`;
    healthBar.style.width = `${player.health}%`; healthText.textContent = `HEALTH ${Math.ceil(player.health)}${waves ? '' : ` · DEATHS ${deaths}`}`;
    crosshair.classList.toggle('ads', adsBlend > .5);
    hitTimer -= dt; hitEl.style.opacity = hitTimer > 0 ? '1' : '0'; damageFlash = Math.max(0, damageFlash - dt * .7); damageEl.style.opacity = damageFlash;
    reloadEl.textContent = weapon.reloadLeft > 0 ? `RELOADING ${weapon.reloadLeft.toFixed(1)}s` : !weapon.ammo ? weapon.reserve ? 'R · RELOAD' : 'OUT OF AMMO · SWITCH WEAPON' : '';
    noticeTimer -= dt; if (noticeTimer <= 0) hud.notice.textContent = '';
    feed = feed.map(item => ({ ...item, left: item.left - dt })).filter(item => item.left > 0); hud.feed.textContent = feed.map(item => item.text).join('\n');
    let prompt = '';
    if (waves) {
      if (Math.hypot(player.x - boxPosition.x, player.z - boxPosition.z) < 3.2) prompt = boxReward ? `E · TAKE ${boxReward.name}` : boxTimer > 0 ? `${survival ? 'TERMINAL' : 'MYSTERY BOX'} · ROLLING…` : `E · ${survival ? 'WEAPON TERMINAL' : 'MYSTERY BOX'} · 950`;
      else if (Math.hypot(player.x - wallBuy.x, player.z - wallBuy.z) < 3) prompt = 'E · BUY MP5K / AMMO · 500';
      else if (zombies && !gateOpen && Math.hypot(player.x, player.z + 7) < 5) prompt = 'E · OPEN THEATER DOORS · 750';
    }
    promptEl.textContent = prompt; promptEl.hidden = !prompt;
    drawRadar();
    // Readable live status supports accessibility and smoke tests without debug controls.
    canvas.setAttribute('aria-description', `${running ? 'Playing' : ended ? 'Match ended' : 'Paused'} ${mode}. Health ${Math.ceil(player.health)}. ${weapon.definition.name}, ${weapon.ammo} rounds, ${weapon.reserve} reserve. ${kills} eliminations. Round ${round}. Position ${player.x.toFixed(1)}, ${player.z.toFixed(1)}.`);
  }
  function drawRadar() {
    const ctx = minimapContext; ctx.clearRect(0, 0, 160, 160); ctx.save(); ctx.translate(80, 80); ctx.rotate(yaw);
    ctx.fillStyle = '#71856977';
    for (const box of obstacles) ctx.fillRect((box.minX - player.x) * 3, (box.minZ - player.z) * 3, (box.maxX - box.minX) * 3, (box.maxZ - box.minZ) * 3);
    ctx.fillStyle = waves ? '#d79b53' : '#e87556';
    for (const actor of actors) if (actor.alive) { ctx.beginPath(); ctx.arc((actor.x - player.x) * 3, (actor.z - player.z) * 3, 2.8, 0, Math.PI * 2); ctx.fill(); }
    if (waves) { ctx.fillStyle = '#acdc88'; ctx.fillRect((boxPosition.x - player.x) * 3 - 2, (boxPosition.z - player.z) * 3 - 2, 5, 5); }
    ctx.restore(); ctx.fillStyle = '#e3f2c7'; ctx.beginPath(); ctx.moveTo(80, 73); ctx.lineTo(76, 84); ctx.lineTo(84, 84); ctx.fill();
  }

  function requestCapture() {
    try { const promise = canvas.requestPointerLock?.(); promise?.catch(() => log('Mouse capture unavailable · drag to look / arrows to aim')); }
    catch { log('Drag to look / arrows to aim'); }
  }
  function resetInputs() { keys.clear(); trigger = false; ads = false; }
  function start() {
    if (ended) return;
    if (!started) { started = true; if (!waves) for (let i = 0; i < 5; i++) spawnEnemy(); }
    running = true; overlay.hidden = true; canvas.focus();
    if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
    audio?.resume(); requestCapture();
  }
  function pause() {
    if (!started || ended) return;
    running = false; resetInputs();
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    overlay.hidden = false; overlay.querySelector('h1').textContent = 'PAUSED';
    overlay.querySelector('p').textContent = `${kills} eliminations${waves ? ` · ${survival ? 'wave' : 'round'} ${round} · ${points} ${survival ? 'cash' : 'points'}` : ` · ${deaths} deaths`}`;
    $('#fps-start').textContent = 'RESUME'; $('#fps-restart').hidden = false;
  }
  function endMatch(title, copy) {
    if (ended) return;
    ended = true; running = false; resetInputs();
    const ids = [];
    if (/TIME/i.test(title)) ids.push('time');
    if (/VICTORY/i.test(title)) ids.push('win');
    else if (waves) ids.push('lose');
    ids.push('over');
    voice.speak(ids).then(() => voice.jingle('over'));
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    overlay.hidden = false; overlay.querySelector('h1').textContent = title; overlay.querySelector('p').textContent = copy;
    $('#fps-start').hidden = true; $('#fps-restart').hidden = false;
  }
  function exit(restart = false) {
    if (disposed) return;
    disposed = true; running = false; listeners.abort();
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    voice.cancel();
    renderer.setAnimationLoop(null);
    const textures = new Set(), materials = new Set(), geometries = new Set();
    scene.traverse(object => { if (object.geometry) geometries.add(object.geometry); for (const mat of Array.isArray(object.material) ? object.material : object.material ? [object.material] : []) { materials.add(mat); if (mat.map) textures.add(mat.map); } });
    geometries.forEach(item => item.dispose()); materials.forEach(item => item.dispose()); textures.forEach(item => item.dispose()); renderer.dispose(); audio?.close();
    root.remove(); document.body.classList.remove('in-game');
    if (restart) launchPrototype(mode, onExit, { boot }); else onExit();
  }
  const on = (target, name, listener, options = {}) => target.addEventListener(name, listener, { ...options, signal: listeners.signal });
  on($('#fps-start'), 'click', start); on($('#fps-pause'), 'click', pause); on($('#fps-menu'), 'click', () => exit()); on($('#fps-leave'), 'click', () => exit()); on($('#fps-restart'), 'click', () => exit(true));
  on(window, 'keydown', event => {
    if (event.key === 'Escape') { event.stopImmediatePropagation(); pause(); return; }
    if (!running) return;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(event.code)) event.preventDefault();
    keys.add(event.code);
    if (event.repeat) return;
    if (event.code === 'KeyF') { trigger = true; fire(); }
    if (event.code === 'KeyR') reload();
    if (event.code === 'KeyQ') ads = !ads;
    if (event.code === 'KeyE') interact();
    if (event.code === 'KeyV') melee();
    if (event.code === 'Space' && jumpHeight === 0) verticalSpeed = 5;
    if (/^Digit[1-5]$/.test(event.code)) switchWeapon(Number(event.code.at(-1)) - 1);
    event.stopImmediatePropagation();
  }, { capture: true });
  on(window, 'keyup', event => { keys.delete(event.code); if (event.code === 'KeyF') trigger = false; });
  on(canvas, 'pointerdown', event => { if (!running) return; canvas.focus(); if (event.button === 0) { trigger = true; fire(); } if (event.button === 2) ads = true; });
  on(window, 'pointerup', event => { if (event.button === 0) trigger = false; if (event.button === 2) ads = false; });
  on(document, 'mousemove', event => {
    if (!running || (document.pointerLockElement !== canvas && !(event.target === canvas && event.buttons))) return;
    const sensitivity = ads ? .0012 : .002;
    yaw -= event.movementX * sensitivity; pitch = clamp(pitch - event.movementY * sensitivity, -1.35, 1.35);
  });
  on(canvas, 'contextmenu', event => event.preventDefault());
  on(document, 'pointerlockchange', () => { if (!document.pointerLockElement && running) pause(); });
  on(document, 'pointerlockerror', () => log('Drag to look / arrows to aim'));
  on(window, 'blur', () => { if (running) pause(); });
  on(document, 'visibilitychange', () => { if (document.hidden && running) pause(); });
  function resize() { renderer.setSize(root.clientWidth, root.clientHeight, false); camera.aspect = root.clientWidth / root.clientHeight; camera.updateProjectionMatrix(); }
  on(window, 'resize', resize); resize();
  camera.position.set(player.x, 1.68, player.z); camera.lookAt(0, 1.7, 0);
  viewGun.position.set(.24, -.24, -.36);
  let previous = performance.now();
  renderer.setAnimationLoop(now => {
    const dt = Math.min(.04, Math.max(0, (now - previous) / 1000)); previous = now;
    if (running) {
      elapsed += dt; updatePlayer(dt); updateActors(dt); updateRound(dt);
      for (let i = effects.length - 1; i >= 0; i--) { const effect = effects[i]; effect.left -= dt; effect.mesh.material.opacity = Math.max(0, effect.left / effect.duration); if (effect.expand) effect.mesh.scale.multiplyScalar(1 + dt * 6); if (effect.left <= 0) { scene.remove(effect.mesh); effect.mesh.geometry.dispose(); effect.mesh.material.dispose(); effects.splice(i, 1); } }
      updateHud(dt);
    }
    renderer.render(scene, camera);
  });
  updateHud(0);
  return { exit };
}
