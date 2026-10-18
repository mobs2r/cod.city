// Multiplayer combat slice: synthesized gun audio, UAV radar, RC-XD, Predator,
// class grenades and the killcam playercard. Zombies and Survival keep their own loops.

import { createGunAudio, cueGunshot, cueReload, isSuppressed } from './gun-audio.mjs';
import { createRadarState, drawRadar } from './combat-radar.mjs';
import { createStreaks, createRcXd, stepRcXd, createPredator, stepPredator, blastTargets, vehicleCamera, STREAKS } from './killstreaks.mjs';
import { createGrenadeSim } from './class-grenades.mjs';
import { killerCard, mountKillcam } from './killcam.mjs';
import { viewForward } from './kino-weapon.mjs';

function ensureStyle(doc) {
  if (!doc || doc.querySelector('link[data-combat-slice]')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./combat-slice.css', import.meta.url).href;
  link.dataset.combatSlice = '';
  doc.head.append(link);
}

export function attachCombatSlice({ parent, loadout, appearance, localId = 'local', trace, onBlast = () => {}, contacts = () => [], teamOf = () => null, killerView = () => null, THREE = null, scene = null } = {}) {
  ensureStyle(parent?.ownerDocument);
  const audio = createGunAudio({ up: 'z' });
  const streaks = createStreaks({ now: () => performance.now() / 1000 });
  const radar = createRadarState();
  const grenades = createGrenadeSim({ lethal: loadout?.lethal, tactical: loadout?.tactical });
  const killcam = mountKillcam(parent);
  const doc = parent?.ownerDocument;
  const panel = doc.createElement('div');
  panel.className = 'combat-panel';
  panel.innerHTML = `<canvas class="combat-radar" width="160" height="160" aria-label="Radar"></canvas><div class="combat-streaks">${STREAKS.map(s => `<button type="button" data-streak="${s.id}" disabled>${s.name}</button>`).join('')}</div><div class="combat-nades" data-nades></div>`;
  const banner = doc.createElement('div');
  banner.className = 'combat-banner';
  banner.hidden = true;
  parent?.append(panel, banner);
  const canvas = panel.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  let vehicle = null, vehicleMesh = null, bannerUntil = 0, killcamView = null, sweep = 0;
  const firing = new Map();
  const keys = new Set();
  const grenadeMeshes = new Map();
  const fx = doc?.createElement('div');
  if (fx) { fx.className = 'combat-fx'; fx.hidden = true; parent?.append(fx); }
  const onKey = event => {
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) return;
    if (event.repeat) return;
    if (event.type === 'keydown') keys.add(event.code); else keys.delete(event.code);
    if (event.type === 'keydown') launchKey(event.code);
  };
  doc?.defaultView?.addEventListener('keydown', onKey);
  doc?.defaultView?.addEventListener('keyup', onKey);
  function say(text, seconds = 2) { banner.hidden = !text; banner.textContent = text || ''; bannerUntil = performance.now() / 1000 + seconds; }
  function syncButtons() {
    const ready = new Set(streaks.ready());
    for (const button of panel.querySelectorAll('[data-streak]')) {
      const id = button.dataset.streak;
      const active = id === 'uav' ? streaks.uav : vehicle?.kind === (id === 'rcxd' ? 'rcxd' : 'predator');
      button.dataset.ready = String(ready.has(id));
      button.dataset.active = String(!!active);
      button.disabled = id === 'uav' ? !streaks.uav : !ready.has(id);
    }
    const stock = grenades.stock();
    panel.querySelector('[data-nades]').textContent = `${grenades.defs.lethal.name.toUpperCase()} ${stock.lethal}  ·  ${grenades.defs.tactical.name.toUpperCase()} ${stock.tactical}`;
  }
  function launch(id) {
    if (id === 'uav') return streaks.uav;
    if (vehicle || !streaks.take(id)) return false;
    const here = killerView()?.self;
    const origin = here?.position ?? [0, 0, 0];
    if (id === 'rcxd') {
      vehicle = createRcXd({ origin: [origin[0], origin[1], origin[2]], yaw: here?.yaw ?? 0 });
      say('RC-XD  ·  WASD DRIVE  ·  FIRE TO DETONATE');
    } else {
      vehicle = createPredator({ aim: origin });
      say('PREDATOR MISSILE  ·  STEER  ·  IMPACT DETONATES');
    }
    if (THREE && scene) {
      vehicleMesh?.removeFromParent?.();
      const geo = id === 'rcxd' ? new THREE.BoxGeometry(28, 16, 14) : new THREE.ConeGeometry(10, 36, 8);
      vehicleMesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: id === 'rcxd' ? 0xc4553a : 0xd7d2c4, emissive: 0x401208 }));
      scene.add(vehicleMesh);
    }
    syncButtons();
    return true;
  }
  function launchKey(code) {
    if (code === 'KeyL') launch('rcxd');
    if (code === 'KeyP') launch('predator');
  }
  panel.querySelector('[data-streak="rcxd"]').onclick = () => launch('rcxd');
  panel.querySelector('[data-streak="predator"]').onclick = () => launch('predator');
  function explode(origin, radius, amount, weapon, kind = 'grenade') {
    const hits = blastTargets(origin, radius, contacts(), { amount });
    onBlast({ origin, radius, hits, weapon, kind });
    say(weapon.replaceAll('_', ' ').toUpperCase(), 1.4);
  }
  function endVehicle(detonate) {
    if (!vehicle) return;
    if (detonate) {
      const radius = vehicle.kind === 'rcxd' ? 260 : 340;
      const amount = vehicle.kind === 'rcxd' ? 180 : 250;
      explode(vehicle.pos, radius, amount, vehicle.kind === 'rcxd' ? 'rcxd' : 'predator_missile', 'killstreak');
    }
    vehicleMesh?.removeFromParent?.();
    vehicleMesh?.geometry?.dispose();
    vehicleMesh?.material?.dispose();
    vehicleMesh = null;
    vehicle = null;
    syncButtons();
  }
  function throwGrenade(slot, packet, player) {
    const eye = [player.position[0], player.position[1], player.position[2] + (player.eyeHeight ?? 60)];
    const dir = viewForward(packet.yaw ?? 0, packet.pitch ?? 0);
    const vel = player.velocity ?? [0, 0, 0];
    const thrown = grenades.throw(slot, { origin: eye, velocity: dir.map((n, i) => n * 920 + (vel[i] ?? 0) + (i === 2 ? 200 : 0)) });
    if (thrown) { audio?.shot({ weapon: 'special', local: true, minInterval: 0 }); say(slot === 'lethal' ? grenades.defs.lethal.name.toUpperCase() : grenades.defs.tactical.name.toUpperCase(), 1); }
    syncButtons();
  }
  syncButtons();
  return {
    audio,
    get blocksPlayer() { return !!vehicle?.alive; },
    onShot(shot, { local = true, position = null } = {}) {
      cueGunshot({ gunAudio: audio, weapon: shot?.weapon, position, local, suppressed: isSuppressed(shot?.weapon) });
    },
    onReload(weapon, empty) { cueReload({ gunAudio: audio, weapon, empty }); },
    onKill() { const result = streaks.award(); if (result.earned.includes('uav')) say('UAV ONLINE', 2); syncButtons(); return result; },
    onDeath({ killer, weapon, name, clan, appearance, view }) {
      streaks.break();
      endVehicle(false);
      const card = killerCard({ name: name || 'Unknown', clan, appearance: appearance ?? (killer === localId ? appearance : null), seed: hash(name || killer || 'x') });
      killcam.show({ card, weapon, headline: 'KILLCAM' });
      killcamView = view ?? null;
      syncButtons();
    },
    onRespawn() { killcam.hide(); killcamView = null; },
    step(dt, packet, player) {
      const time = performance.now() / 1000;
      if (bannerUntil && time > bannerUntil) { banner.hidden = true; bannerUntil = 0; }
      grenades.step(dt, { trace, time, onExplode: event => {
        if (event.effect === 'damage') explode(event.origin, event.radius, 150, event.name);
        else say(event.name.toUpperCase(), 1.2);
        if (event.effect === 'concussion' || event.effect === 'flash') {
          explode(event.origin, event.radius * 0.25, 15, event.name);
          if (fx) { fx.hidden = false; fx.dataset.effect = event.effect; setTimeout(() => { fx.hidden = true; }, event.effect === 'flash' ? 650 : 1000); }
        }
      } });
      if (THREE && scene) {
        const live = new Set();
        for (const grenade of grenades.projectiles) {
          live.add(grenade.id);
          let mesh = grenadeMeshes.get(grenade.id);
          if (!mesh) {
            mesh = new THREE.Mesh(new THREE.SphereGeometry(6, 10, 8), new THREE.MeshStandardMaterial({ color: grenade.slot === 'lethal' ? 0x6d8a3c : 0xd2c078 }));
            scene.add(mesh);
            grenadeMeshes.set(grenade.id, mesh);
          }
          mesh.position.set(grenade.pos[0], grenade.pos[1], grenade.pos[2]);
        }
        for (const [id, mesh] of grenadeMeshes) if (!live.has(id)) { mesh.removeFromParent(); mesh.geometry?.dispose(); mesh.material?.dispose(); grenadeMeshes.delete(id); }
      }
      if (!vehicle && packet && player && player.dive === 'none' && !player.sprint) {
        if (packet.pressed?.throwLethal) throwGrenade('lethal', packet, player);
        if (packet.pressed?.throwTactical) throwGrenade('tactical', packet, player);
      }
      if (!vehicle) return null;
      const forward = (packet?.moveY ?? 0) || ((keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0));
      const turn = (packet?.moveX ?? 0) || ((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0));
      if (vehicle.kind === 'rcxd') stepRcXd(vehicle, dt, { forward, turn, contacts: contacts() });
      else stepPredator(vehicle, dt, { steerX: turn, steerY: -forward, trace });
      if (vehicle.age > 0.45 && (packet?.pressed?.fire || keys.has('KeyF'))) vehicle.alive = false, vehicle.exploded = true;
      if (vehicleMesh) vehicleMesh.position.set(vehicle.pos[0], vehicle.pos[1], vehicle.pos[2] + (vehicle.kind === 'rcxd' ? 10 : 0));
      if (!vehicle.alive) { const boom = vehicle.exploded; endVehicle(boom); return null; }
      return vehicleCamera(vehicle);
    },
    render(frame) {
      const time = performance.now() / 1000;
      sweep += 0.04;
      audio?.listen(frame?.camera?.position, frame?.camera?.forward);
      const list = contacts();
      const mine = teamOf(localId);
      const enemies = [], friendlies = [];
      for (const c of list) {
        if (!c?.position || c.id === localId) continue;
        const friendly = mine != null && mine !== 'ffa' && teamOf(c.id) === mine;
        const mark = { id: c.id, x: c.position[0], z: c.position[1], dead: !!c.dead };
        if (friendly) friendlies.push(mark); else enemies.push(mark);
        if (!friendly && !c.dead && c.firing && time - (firing.get(c.id) ?? -1) > 0.09) {
          firing.set(c.id, time);
          const suppressed = isSuppressed(c.weapon);
          audio?.shot({ weapon: c.weapon || 'rifle', position: c.position, local: false, suppressed });
          radar.noise({ x: c.position[0], z: c.position[1], time, suppressed, id: c.id });
        }
        if (!c.firing) firing.delete(c.id);
      }
      const self = frame?.camera?.position ?? [0, 0, 0];
      const view = radar.markers({ player: { x: self[0], z: self[1] }, enemies, friendlies, uav: streaks.uav, time, smokes: grenades.smokes().filter(s => s.until > 0) });
      drawRadar(ctx, { player: view.player, yaw: frame?.camera?.yaw ?? 0, marks: view.marks, uav: streaks.uav, sweep });
      const stock = grenades.stock();
      const line = `${grenades.defs.lethal.name.toUpperCase()} ${stock.lethal}  ·  ${grenades.defs.tactical.name.toUpperCase()} ${stock.tactical}`;
      const nades = panel.querySelector('[data-nades]');
      if (nades.textContent !== line) nades.textContent = line;
      return killcamView ?? null;
    },
    camera() { return vehicle?.alive ? vehicleCamera(vehicle) : killcamView; },
    dispose() {
      doc?.defaultView?.removeEventListener('keydown', onKey);
      doc?.defaultView?.removeEventListener('keyup', onKey);
      endVehicle(false);
      for (const mesh of grenadeMeshes.values()) { mesh.removeFromParent(); mesh.geometry?.dispose(); mesh.material?.dispose(); }
      grenadeMeshes.clear();
      audio?.dispose();
      killcam.dispose();
      panel.remove();
      banner.remove();
      fx?.remove();
    },
  };
}

function hash(text) {
  let h = 0;
  for (let i = 0; i < String(text).length; i++) h = (h * 33 + String(text).charCodeAt(i)) | 0;
  return h;
}
