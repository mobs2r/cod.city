// Multiplayer combat slice: synthesized gun audio, UAV radar, RC-XD, Predator,
// class grenades and the killcam playercard. Zombies and Survival keep their own loops.

import { createGunAudio, isSuppressed } from './gun-audio.mjs';
import { cueCityGunshot as cueGunshot, cueCityReload as cueReload } from './cc0-gun-sfx.mjs';
import { createRadarState, drawRadar } from './combat-radar.mjs';
import { createStreaks, createRcXd, stepRcXd, createPredator, stepPredator, blastTargets, vehicleCamera, streakTable, streakWeapon, RCXD, PREDATOR, driveRcXd, steerPredator, rcxdRay, damageRcXd, sameTeam } from './killstreaks.mjs';
import { createGrenadeSim } from './class-grenades.mjs';
import { killerCard, mountKillcam } from './killcam.mjs';
import { grenadeRelease, throwMode } from './grenade-physics.mjs';
import { streakSnapshot } from './streak-protocol.mjs';

const BOT_KEY = /^bot\d{1,3}$/;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const wrap = angle => { let d = angle; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };

function ensureStyle(doc) {
  if (!doc || doc.querySelector('link[data-combat-slice]')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./combat-slice.css', import.meta.url).href;
  link.dataset.combatSlice = '';
  doc.head.append(link);
}

export function attachCombatSlice({ parent, loadout, appearance, localId = 'local', trace, onBlast = () => {}, onVehicleShot = () => {}, contacts = () => [], teamOf = () => null, killerView = () => null, localState = () => null, THREE = null, scene = null, makeGrenadeVisual = null } = {}) {
  ensureStyle(parent?.ownerDocument);
  const audio = createGunAudio({ up: 'z' });
  const table = streakTable(loadout?.streaks);
  const streaks = createStreaks({ now: () => performance.now() / 1000, list: table });
  const radar = createRadarState();
  const grenades = createGrenadeSim({ lethal: loadout?.lethal, tactical: loadout?.tactical });
  const killcam = mountKillcam(parent);
  const doc = parent?.ownerDocument;
  const panel = doc.createElement('div');
  panel.className = 'combat-panel';
  panel.innerHTML = `<canvas class="combat-radar" width="160" height="160" aria-label="Radar"></canvas><div class="combat-streaks">${table.map(s => `<button type="button" data-streak="${s.id}" disabled>${s.name}</button>`).join('')}</div><div class="combat-nades" data-nades></div>`;
  const banner = doc.createElement('div');
  banner.className = 'combat-banner';
  banner.hidden = true;
  const hud = doc.createElement('div');
  hud.className = 'streak-hud';
  hud.hidden = true;
  hud.innerHTML = '<div class="streak-reticle" data-reticle></div><div class="streak-card"><b data-streak-name></b><p data-streak-hint></p><div class="streak-meter" data-meter><i></i></div><small data-streak-sub></small></div>';
  parent?.append(panel, banner, hud);
  const canvas = panel.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  let vehicle = null, bannerUntil = 0, killcamView = null, sweep = 0, authority = true, allyUav = 0;
  let savedView = null, restoreView = null, aim = null;
  const firing = new Map();
  const keys = new Set();
  const grenadeMeshes = new Map();
  const meshes = new Map();
  const botBooks = new Map();
  const botVehicles = new Map();
  const replicas = new Map();
  const killcams = new Map();
  const shotClock = new Map();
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
      const spec = table.find(s => s.id === id);
      const active = id === 'uav' ? streaks.uav : vehicle?.kind === id;
      button.dataset.ready = String(ready.has(id));
      button.dataset.active = String(!!active);
      button.disabled = id === 'uav' ? !streaks.uav : !ready.has(id) || !!vehicle;
      if (spec) button.textContent = `${spec.name} ${Math.min(streaks.kills, spec.kills)}/${spec.kills}`;
    }
    const stock = grenades.stock();
    panel.querySelector('[data-nades]').textContent = `${grenades.defs.lethal.name.toUpperCase()} ${stock.lethal}  ·  ${grenades.defs.tactical.name.toUpperCase()} ${stock.tactical}`;
  }
  function paintVehicle(body) {
    if (!hud) return;
    const predator = body.kind === 'predator';
    hud.hidden = false;
    hud.dataset.kind = body.kind;
    hud.querySelector('[data-streak-name]').textContent = predator ? 'PREDATOR MISSILE' : 'RC-XD';
    const left = Math.max(0, (predator ? PREDATOR.lifetime : RCXD.lifetime) - body.age);
    const total = predator ? PREDATOR.lifetime : RCXD.lifetime;
    hud.querySelector('[data-streak-hint]').textContent = predator
      ? (body.boosting ? 'BOOST' : 'STEER  ·  HOLD SPRINT OR FIRE TO BOOST')
      : 'DRIVE  ·  FIRE TO DETONATE';
    hud.querySelector('[data-meter] i').style.width = `${Math.max(0, Math.min(100, (predator ? left / total : body.health / body.maxHealth) * 100))}%`;
    const alt = predator ? Math.round(body.pos[2]) : Math.ceil(left);
    hud.querySelector('[data-streak-sub]').textContent = predator ? `ALT ${alt}  ·  ${left.toFixed(1)}s` : `HULL ${Math.max(0, Math.ceil(body.health))}  ·  ${left.toFixed(1)}s`;
  }
  function launch(id) {
    if (id === 'uav') return streaks.uav;
    if (vehicle || !streaks.take(id)) return false;
    const here = killerView()?.self;
    const origin = here?.position ?? [0, 0, 0];
    const team = teamOf(localId);
    savedView = [here?.yaw ?? 0, here?.pitch ?? 0];
    aim = { yaw: here?.yaw ?? 0, pitch: here?.pitch ?? 0 };
    if (id === 'rcxd') {
      vehicle = createRcXd({ origin: [origin[0], origin[1], origin[2]], yaw: here?.yaw ?? 0, owner: localId, team });
      say('RC-XD  ·  WASD OR MOUSE STEER  ·  FIRE TO DETONATE');
    } else {
      vehicle = createPredator({ aim: origin, yaw: here?.yaw ?? 0, owner: localId, team });
      say('PREDATOR MISSILE  ·  STEER  ·  BOOST  ·  IMPACT DETONATES');
    }
    ensureMesh(vehicle);
    syncButtons();
    return true;
  }
  function launchKey(code) {
    if (vehicle) return;
    if (code === 'KeyL') launch('rcxd');
    if (code === 'KeyP') launch('predator');
  }
  panel.querySelector('[data-streak="rcxd"]')?.addEventListener('click', () => launch('rcxd'));
  panel.querySelector('[data-streak="predator"]')?.addEventListener('click', () => launch('predator'));
  function listTargets(owner, teams) {
    const list = contacts().map(contact => ({ ...contact, team: contact.team ?? teamOf(contact.id) }));
    const me = localState?.();
    if (me?.position && owner !== localId) list.push({ id: localId, position: me.position, dead: !!me.dead, team: me.team ?? teamOf(localId) });
    return list.filter(contact => {
      if (!contact?.position || contact.dead || contact.id === owner) return false;
      if (teams && sameTeam(teamOf(owner), contact.team)) return false;
      return true;
    });
  }
  function explode(origin, radius, amount, weapon, options = {}) {
    const owner = options.owner ?? localId;
    const victims = listTargets(owner, options.teams === true);
    const hits = blastTargets(origin, radius, victims, { amount, trace: options.los ? trace : null });
    onBlast({ origin, radius, hits, weapon, kind: /^(rcxd|predator_missile)$/.test(weapon) ? 'killstreak' : 'grenade', owner, team: teamOf(owner), cam: options.cam ?? null });
    if (owner === localId) say(String(weapon).replaceAll('_', ' ').toUpperCase(), 1.4);
    return hits;
  }
  function remember(owner, cam, weapon) {
    if (!owner || !cam) return;
    killcams.set(owner, { view: cam, weapon, until: performance.now() / 1000 + 8 });
  }
  function dropMesh(id) {
    const mesh = meshes.get(id);
    if (!mesh) return;
    mesh.removeFromParent?.(); mesh.geometry?.dispose(); mesh.material?.dispose();
    meshes.delete(id);
  }
  function ensureMesh(body) {
    if (!THREE || !scene || !body) return null;
    let mesh = meshes.get(body.id);
    if (!mesh) {
      const rc = body.kind === 'rcxd';
      const geo = rc ? new THREE.BoxGeometry(34, 18, 14) : new THREE.ConeGeometry(7, 42, 8);
      mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: rc ? 0xc4553a : 0xd7d2c4, emissive: rc ? 0x401208 : 0x8a6a32, roughness: 0.55 }));
      if (!rc) mesh.rotation.x = Math.PI / 2;
      mesh.name = body.id;
      scene.add(mesh);
      meshes.set(body.id, mesh);
    }
    return mesh;
  }
  function poseMesh(body) {
    const mesh = ensureMesh(body);
    if (!mesh) return;
    mesh.position.set(body.pos[0], body.pos[1], body.pos[2] + (body.kind === 'rcxd' ? 8 : 0));
    if (body.kind === 'rcxd') mesh.rotation.z = -body.yaw;
    else if (body.vel) {
      const len = Math.hypot(body.vel[0], body.vel[1], body.vel[2]) || 1;
      mesh.lookAt(body.pos[0] + body.vel[0] / len, body.pos[1] + body.vel[1] / len, body.pos[2] + body.vel[2] / len);
    }
    if (mesh.material?.emissive) mesh.material.emissive.setHex(body.kind === 'predator' && body.boosting ? 0xffe2a0 : body.kind === 'rcxd' ? 0x401208 : 0x8a6a32);
  }
  function finish(body, detonate) {
    if (!body || body.finished) return;
    body.finished = true;
    const owner = body.owner;
    const cam = vehicleCamera({ ...body, exploded: detonate || body.exploded, alive: true });
    if (detonate) {
      const radius = body.kind === 'rcxd' ? RCXD.radius : PREDATOR.radius;
      const amount = body.kind === 'rcxd' ? RCXD.damage : PREDATOR.damage;
      const weapon = streakWeapon(body.kind);
      remember(owner, cam, weapon);
      explode(body.pos, radius, amount, weapon, { owner, teams: true, los: true, cam });
    }
    dropMesh(body.id);
    if (body === vehicle) {
      vehicle = null;
      hud.hidden = true;
      if (savedView) { restoreView = savedView; savedView = null; }
      syncButtons();
    } else {
      botVehicles.delete(owner);
      pumpBot(owner);
    }
    replicas.delete(body.id);
  }
  function endVehicle(detonate) { if (vehicle) finish(vehicle, detonate); }
  let grenadeSerial = 0;
  function throwGrenade(slot, packet, player) {
    const eye = [player.position[0], player.position[1], player.position[2] + (player.eyeHeight ?? 60)];
    const released = grenadeRelease({
      eye, yaw: packet.yaw ?? 0, pitch: packet.pitch ?? 0, playerVelocity: player.velocity ?? [0, 0, 0],
      mode: packet.throwStyle || throwMode({ primary: !!packet.fire, secondary: !!packet.ads }),
    });
    const thrown = grenades.throw(slot, { origin: released.origin, velocity: released.velocity, mode: released.mode });
    if (thrown) { grenadeSerial++; audio?.shot({ weapon: 'special', local: true, minInterval: 0 }); say(slot === 'lethal' ? grenades.defs.lethal.name.toUpperCase() : grenades.defs.tactical.name.toUpperCase(), 1); }
    syncButtons();
  }
  function nearestEnemy(owner, pos) {
    let best = null, bestD = Infinity;
    for (const contact of listTargets(owner, true)) {
      const d = Math.hypot(contact.position[0] - pos[0], contact.position[1] - pos[1]);
      if (d < bestD) { best = contact; bestD = d; }
    }
    return best;
  }
  function launchBot(owner, id) {
    if (!authority || botVehicles.has(owner) || vehicle?.owner === owner) return false;
    const bot = contacts().find(contact => contact.id === owner && !contact.dead);
    if (!bot?.position) return false;
    const book = botBooks.get(owner);
    if (book && !book.take(id)) return false;
    const team = bot.team ?? teamOf(owner);
    const yaw = ((bot.yaw ?? 0) * Math.PI) / 180;
    const body = id === 'rcxd'
      ? createRcXd({ origin: bot.position.slice(), yaw, owner, team })
      : createPredator({ aim: bot.position, yaw, owner, team });
    botVehicles.set(owner, body);
    ensureMesh(body);
    return true;
  }
  function pumpBot(owner) {
    const book = botBooks.get(owner);
    if (!book || !authority) return;
    const next = book.ready().find(id => id === 'rcxd' || id === 'predator');
    if (next) launchBot(owner, next);
  }
  function noteKill(id) {
    if (!id || id === localId) {
      if (id === localId) return onKill();
      return null;
    }
    if (!BOT_KEY.test(id) || !authority) return null;
    let book = botBooks.get(id);
    if (!book) { book = createStreaks({ now: () => performance.now() / 1000 }); botBooks.set(id, book); }
    const result = book.award();
    const team = teamOf(id);
    if (result.earned.includes('uav') && (id === localId || sameTeam(team, teamOf(localId)))) allyUav = Math.max(allyUav, performance.now() / 1000 + 30);
    for (const earned of result.earned) if (earned === 'rcxd' || earned === 'predator') launchBot(id, earned);
    return result;
  }
  function onKill() {
    const result = streaks.award();
    if (result.earned.includes('uav')) { say('UAV ONLINE', 2); allyUav = Math.max(allyUav, performance.now() / 1000 + 30); }
    else if (result.earned.includes('rcxd')) say('RC-XD READY  ·  L', 2);
    else if (result.earned.includes('predator')) say('PREDATOR READY  ·  P', 2);
    syncButtons();
    return result;
  }
  function cars() {
    const list = [];
    if (vehicle?.kind === 'rcxd') list.push(vehicle);
    for (const body of botVehicles.values()) if (body.kind === 'rcxd' && body.alive) list.push(body);
    for (const body of replicas.values()) if (body.kind === 'rcxd' && body.alive) list.push(body);
    return list;
  }
  function shootCars(dt, now) {
    for (const car of cars()) {
      if (car.age < 0.35) continue;
      for (const bot of contacts()) {
        if (!bot?.id || !BOT_KEY.test(String(bot.id))) continue;
        if (!bot.position || bot.dead || bot.id === car.owner || sameTeam(bot.team ?? teamOf(bot.id), car.team)) continue;
        if (!bot.firing) continue;
        const key = `${car.id}:${bot.id}`;
        if (now - (shotClock.get(key) ?? 0) < 0.14) continue;
        const eye = [bot.position[0], bot.position[1], (bot.position[2] ?? 0) + 58];
        const to = [car.pos[0] - eye[0], car.pos[1] - eye[1], (car.pos[2] + 10) - eye[2]];
        const dist = Math.hypot(to[0], to[1], to[2]);
        if (dist > 1500 || dist < 8) continue;
        if (Number.isFinite(bot.yaw)) {
          const face = bot.yaw * Math.PI / 180;
          if (Math.abs(wrap(Math.atan2(to[1], to[0]) - face)) > 0.42) continue;
        }
        if (trace) {
          let wall = null;
          try { wall = trace({ start: eye, end: [car.pos[0], car.pos[1], car.pos[2] + 10], mask: 1, skipActors: true }); }
          catch { wall = null; }
          if (wall && !wall.startSolid && wall.fraction < 0.9 && Array.isArray(wall.normal)) continue;
        }
        shotClock.set(key, now);
        if (car.replica) onVehicleShot({ id: car.id, owner: car.owner, damage: 36 });
        else damageRcXd(car, 36);
      }
    }
  }
  function stepBody(body, dt, packet, bot) {
    if (!body?.alive) return body;
    if (body.kind === 'rcxd') {
      const input = bot ? driveRcXd(body, nearestEnemy(body.owner, body.pos)) : packet;
      stepRcXd(body, dt, { forward: input.forward ?? 0, turn: input.turn ?? 0, contacts: listTargets(body.owner, true), trace, detonate: !!input.detonate });
    } else {
      const input = bot ? steerPredator(body, nearestEnemy(body.owner, body.pos)) : packet;
      stepPredator(body, dt, { steerX: input.steerX ?? 0, steerY: input.steerY ?? 0, boost: !!input.boost, trace });
    }
    return body;
  }
  syncButtons();
  return {
    audio,
    grenadeState() { return { lethal: grenades.defs.lethal.id, stock: grenades.stock().lethal, serial: grenadeSerial }; },
    liveGrenades() { return grenades.projectiles; },
    grenadeTrails() { return grenades.trails(); },
    grenadePreview(flight) { return grenades.preview(flight, trace); },
    get blocksPlayer() { return !!vehicle?.alive; },
    setAuthority(next) { authority = !!next; },
    noteKill,
    onShot(shot, { local = true, position = null } = {}) {
      cueGunshot({ gunAudio: audio, weapon: shot?.weapon, position, local, suppressed: isSuppressed(shot?.weapon) });
    },
    onReload(weapon, empty) { cueReload({ gunAudio: audio, weapon, empty }); },
    onKill,
    onDeath({ killer, weapon, name, clan, appearance: cardAppearance, view }) {
      streaks.break();
      endVehicle(false);
      const card = killerCard({ name: name || 'Unknown', clan, appearance: cardAppearance ?? (killer === localId ? appearance : null), seed: hash(name || killer || 'x') });
      killcam.show({ card, weapon, headline: 'KILLCAM', player: { id: killer, name: name || 'Unknown', clan } });
      killcamView = view ?? killcams.get(killer)?.view ?? null;
      syncButtons();
    },
    onRespawn() { killcam.hide(); killcamView = null; },
    killcamViewFor(killer, weapon) {
      const row = killcams.get(killer);
      if (!row || row.until < performance.now() / 1000) return null;
      if (weapon && row.weapon && !String(weapon).includes(row.weapon.split('_')[0])) return null;
      return row.view;
    },
    takeRestore() { const view = restoreView; restoreView = null; return view; },
    rayHit(start, end, shooterTeam = null) {
      let best = null;
      for (const car of cars()) {
        if (sameTeam(shooterTeam, car.team)) continue;
        const hit = rcxdRay(car, start, end);
        if (!hit || (best && hit.fraction >= best.fraction)) continue;
        best = { ...hit, id: car.id, owner: car.owner, replica: !!car.replica, team: car.team };
      }
      return best;
    },
    damageOwned(id, amount) {
      const body = vehicle?.id === id ? vehicle : [...botVehicles.values()].find(car => car.id === id);
      if (!body) return false;
      return damageRcXd(body, amount);
    },
    ownedSnapshot() {
      const list = [];
      if (vehicle?.alive) list.push(packBody(vehicle));
      if (authority) for (const body of botVehicles.values()) if (body.alive) list.push(packBody(body));
      return list;
    },
    applyReplicas(from, list) {
      const checked = streakSnapshot({ vehicles: list });
      if (!checked) return;
      const seen = new Set();
      for (const row of checked.vehicles) {
        if (!row?.id || row.owner === localId || !Array.isArray(row.pos)) continue;
        seen.add(row.id);
        const current = replicas.get(row.id) ?? { ...row, pos: row.pos.slice(), replica: true, alive: true, from };
        current.goal = row.pos.slice();
        current.yaw = row.yaw ?? 0;
        current.vel = Array.isArray(row.vel) ? row.vel.slice() : current.vel;
        current.health = row.health;
        current.team = row.team;
        current.kind = row.kind;
        current.owner = row.owner;
        current.alive = row.alive !== false;
        current.from = from;
        current.age = row.age ?? current.age ?? 1;
        if (!replicas.has(row.id)) { current.pos = row.pos.slice(); replicas.set(row.id, current); }
      }
      for (const [id, body] of replicas) if (body.from === from && !seen.has(id)) { dropMesh(id); replicas.delete(id); }
    },
    step(dt, packet, player) {
      const time = performance.now() / 1000;
      if (bannerUntil && time > bannerUntil && !vehicle) { banner.hidden = true; bannerUntil = 0; }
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
            if (grenade.slot === 'lethal' && grenades.defs.lethal.id === 'frag') try { mesh = makeGrenadeVisual?.(grenade) ?? null; } catch { mesh = null; }
            if (!mesh) { mesh = new THREE.Mesh(new THREE.SphereGeometry(6, 10, 8), new THREE.MeshStandardMaterial({ color: grenade.slot === 'lethal' ? 0x6d8a3c : 0xd2c078 })); scene.add(mesh); }
            grenadeMeshes.set(grenade.id, mesh);
          }
          if (mesh.setPose) mesh.setPose(grenade.pos, [0, 0, 0]);
          else mesh.position.set(grenade.pos[0], grenade.pos[1], grenade.pos[2]);
        }
        for (const [id, mesh] of grenadeMeshes) if (!live.has(id)) { if (mesh.setPose) mesh.remove(); else { mesh.removeFromParent(); mesh.geometry?.dispose(); mesh.material?.dispose(); } grenadeMeshes.delete(id); }
      }
      if (authority) {
        for (const contact of contacts()) if (contact?.dead && botBooks.has(contact.id)) {
          botBooks.get(contact.id).break();
          const body = botVehicles.get(contact.id);
          if (body) finish(body, false);
          botBooks.delete(contact.id);
        }
        for (const owner of botBooks.keys()) if (!botVehicles.has(owner)) pumpBot(owner);
      }
      shootCars(dt, time);
      for (const body of [...botVehicles.values()]) {
        stepBody(body, dt, null, true);
        if (!body.alive) finish(body, !!body.exploded);
        else poseMesh(body);
      }
      for (const body of replicas.values()) {
        if (body.goal) for (let i = 0; i < 3; i++) body.pos[i] += (body.goal[i] - body.pos[i]) * Math.min(1, dt * 8);
        if (body.alive) poseMesh(body); else dropMesh(body.id);
      }
      if (!vehicle && packet && player && player.dive === 'none' && !player.sprint) {
        if (packet.pressed?.throwLethal) throwGrenade('lethal', packet, player);
        if (packet.pressed?.throwTactical) throwGrenade('tactical', packet, player);
      }
      if (!vehicle) return null;
      const yaw = packet?.yaw ?? aim?.yaw ?? 0, pitch = packet?.pitch ?? aim?.pitch ?? 0;
      const dyaw = aim ? wrap(yaw - aim.yaw) : 0;
      const dpitch = aim ? pitch - aim.pitch : 0;
      aim = { yaw, pitch };
      const moveX = packet?.moveX ?? 0, moveY = packet?.moveY ?? 0;
      const keyForward = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
      const keyTurn = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
      const forward = moveY || keyForward;
      const turn = Math.abs(dyaw) > 0.0008 ? clamp(dyaw * 14, -1, 1) : (moveX || keyTurn);
      const click = packet?.pressed?.fire || packet?.fire || keys.has('KeyF');
      const boost = packet?.sprint || keys.has('ShiftLeft') || keys.has('ShiftRight') || packet?.fire || keys.has('KeyF');
      if (vehicle.kind === 'rcxd') stepBody(vehicle, dt, { forward, turn, detonate: vehicle.age > 0.4 && !!click }, false);
      else stepBody(vehicle, dt, { steerX: clamp((Math.abs(dyaw) > 0.0008 ? dyaw * 16 : 0) + (moveX || keyTurn), -1, 1), steerY: clamp((Math.abs(dpitch) > 0.0008 ? -dpitch * 16 : 0) + (-forward), -1, 1), boost: vehicle.age > 0.3 && !!boost }, false);
      poseMesh(vehicle);
      if (vehicle.alive) paintVehicle(vehicle);
      if (!vehicle.alive) { const boom = vehicle.exploded; endVehicle(boom); return null; }
      return vehicleCamera(vehicle);
    },
    render(frame) {
      const time = performance.now() / 1000;
      sweep += 0.04;
      audio?.listen(frame?.camera?.position, frame?.camera?.forward);
      const list = contacts();
      const mine = canonLocal(teamOf(localId));
      const enemies = [], friendlies = [];
      for (const c of list) {
        if (!c?.position || c.id === localId) continue;
        const team = canonLocal(c.team ?? teamOf(c.id));
        const friendly = mine != null && mine !== 'ffa' && team === mine;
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
      const uav = streaks.uav || allyUav > time;
      const view = radar.markers({ player: { x: self[0], z: self[1] }, enemies, friendlies, uav, time, smokes: grenades.smokes().filter(s => s.until > 0) });
      drawRadar(ctx, { player: view.player, yaw: frame?.camera?.yaw ?? 0, marks: view.marks, uav, sweep });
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
      for (const body of [...botVehicles.values()]) finish(body, false);
      for (const id of [...replicas.keys()]) dropMesh(id);
      replicas.clear();
      for (const mesh of grenadeMeshes.values()) { if (mesh.setPose) mesh.remove(); else { mesh.removeFromParent(); mesh.geometry?.dispose(); mesh.material?.dispose(); } }
      grenadeMeshes.clear();
      audio?.dispose();
      killcam.dispose();
      panel.remove();
      banner.remove();
      hud.remove();
      fx?.remove();
    },
  };
}

function canonLocal(team) {
  if (team === 0 || team === 'allies') return 'allies';
  if (team === 1 || team === 'axis') return 'axis';
  return team ?? null;
}

function packBody(body) {
  const round = n => Math.round(n * 10) / 10;
  return {
    id: body.id, kind: body.kind, owner: body.owner, team: body.team, yaw: round(body.yaw ?? 0),
    pos: body.pos.map(round), vel: (body.vel ?? [0, 0, 0]).map(round),
    health: body.health ?? null, alive: !!body.alive, age: round(body.age ?? 0),
  };
}

function hash(text) {
  let h = 0;
  for (let i = 0; i < String(text).length; i++) h = (h * 33 + String(text).charCodeAt(i)) | 0;
  return h;
}
