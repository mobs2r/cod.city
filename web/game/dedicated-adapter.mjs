import { matchNet } from './match-net.mjs';
import { presentCamera } from './third-person.mjs';
import { loadNativeKinoSession } from '../runtime/native-kino-session.mjs';
import { loadNativeMpSession } from '../runtime/native-mp-session.mjs';
import { createKinoRenderer } from './kino-renderer.mjs';
import {createOperatorBodies} from './operator-bodies.mjs';
import { placeNativeSkybox, placeNativeStaticModels } from './native-scene-props.mjs';
import { partitionSndBrushes } from './snd-brushes.mjs';
import { isToolModelName, keepBrushVisible } from './tool-brushes.mjs';
import { createTheaterCurtain, isCurtainStatic } from './kino-curtain.mjs';
import { integrateGrenade } from './grenade-physics.mjs';
import { createRigLibrary } from './kino-adapter.mjs';
import { gunAimPrompt, lookAtGun, viewForward } from './gun-drops.mjs';
import { createGunDropView } from './gun-drop-view.mjs';
import { viewmodelFov, viewmodelConsolePresentation } from './viewmodel-framing.mjs';
import { viewPolicyForMatch } from './third-person-policy.mjs';
import { createActorService, loadKinoActorData } from './kino-actors.mjs';
import { loadMpActorData } from './mp-adapter.mjs';
import { createKinoSnapshotView, loadKinoCoopMotions, kinoCoopBody } from './kino-coop-view.mjs';
import { loadMpPlayerMotion, createPoseMapper, selectPlayerClip } from './mp-player-anim.mjs';
import { TEAM_BODIES } from './mp-net-match.mjs';
import { createWeaponMovement } from './weapon-movement.mjs';
import { createKinoAudio } from './kino-audio.mjs';
import { bindGunAudio, cueStep } from './gun-audio.mjs';
import { cueCityGunshot as cueGunshot, cueCityReload as cueReload } from './cc0-gun-sfx.mjs';
import { cueCityStrike } from './cc0-impact-sfx.mjs';
import { noteFootstep } from './feel-audio.mjs';
import { attachWiiControls } from './wii-devices.mjs';
import { showLoadingScreen } from '../wii-loading.mjs';
import { POWERUP_MODELS } from './ai/zombie-powerups.mjs';
import { createDedicatedHud, createWeaponPresentationEvents } from './dedicated-presentation.mjs';
import { KINO_SOUND_EVENTS as SND, animationSoundAliases } from './kino-sound-events.mjs';
import { createRemoteInterpolation } from './remote-interpolation.mjs';
import { createClientPrediction, predictionMovementCommand } from './client-prediction.mjs';
import { startDedicatedMovement } from './dedicated-predict.mjs';
import { dedicatedCommand } from './dedicated-client.mjs';
import { packPlayerColor, readStoredPlayerColor, unpackPlayerColor, wornAppearance } from './player-color.mjs';
import { personalMutes } from './personal-mute.mjs';
import { commandFor, idleInput } from './dedicated-edges.mjs';
import { DEDICATED_DT } from './net-clock.mjs';
import { weaponMoveScale } from './weapon-speed.mjs';

// The view predicts the local body on the server's movement step and draws
// everyone else from the interpolation buffer. Hits, inventory, dropped guns,
// AI, points and the match result stay on the server. A drop or pickup is
// confirmed by the snapshot; replaying unacked movement does not apply it
// again. Inputs still use the existing keyboard/controller/Wii layer,
// including pointer-relative aim and diving.
export function createDedicatedAdapter() {
  let client, session, renderer, rigs, shown, shownName, weaponLoading, actors, zombieView, motion, audio, hud, loading, detachWii, gunView;
  const guns = bindGunAudio();
  let operatorBodies=null, identity=null, killFeed=[], chosen=packPlayerColor(readStoredPlayerColor(globalThis.localStorage));
  let stats = {}, disposed = false, initializing = false, lastTime = null, lastTick = -1, command = { yaw: 0, pitch: 0, moveX: 0, moveY: 0 }, failure = null, swayBlend = 0;
  let hudView, weaponEvents, unsubscribe, THREE = null;
  const grenadeMeshes = new Map(), predictedGrenades = [];
  const brushes = new Map(), remotes = new Map(), props = new Map(), propLoads = new Map(), sway = createWeaponMovement();
  let curtain = null;
  const interpolation = createRemoteInterpolation();
  let movementSim = null, predictor = null, previousWire = idleInput();
  const get = async path => { const r = await fetch(path, { cache: 'no-store' }); if (!r.ok) throw Error('Dedicated presentation asset unavailable: ' + path); return r.json(); };
  const checkOpen = () => { if (disposed) throw Error('Dedicated launch cancelled.'); };
  function syncPredictedGrenades(serverList = [], dt, trace) {
    if (!THREE || !renderer) return;
    const live = new Map((serverList ?? []).map(row => [row.id, row]));
    for (const [id, mesh] of grenadeMeshes) if (!live.has(id)) {
      mesh.removeFromParent(); mesh.geometry?.dispose(); mesh.material?.dispose(); grenadeMeshes.delete(id);
      const index = predictedGrenades.findIndex(g => g.id === id); if (index >= 0) predictedGrenades.splice(index, 1);
    }
    for (const row of live.values()) {
      let body = predictedGrenades.find(g => g.id === row.id);
      if (!body) { body = { ...row, pos: row.pos.slice(), vel: row.vel.slice(), stuck: !!row.stuck, alive: true, normal: [0, 0, 1] }; predictedGrenades.push(body); }
      else if (dt > 0 && !row.stuck) { integrateGrenade(body, dt, trace); for (let i = 0; i < 3; i++) body.pos[i] += (row.pos[i] - body.pos[i]) * 0.4; body.vel = row.vel.slice(); }
      let mesh = grenadeMeshes.get(row.id);
      if (!mesh) { mesh = new THREE.Mesh(new THREE.SphereGeometry(6, 8, 6), new THREE.MeshStandardMaterial({ color: row.slot === 'tactical' ? 0xd2c078 : 0x6d8a3c })); renderer.scene.add(mesh); grenadeMeshes.set(row.id, mesh); }
      mesh.position.set(body.pos[0], body.pos[1], body.pos[2]);
    }
  }
  function releaseGraphics() {
    gunView?.dispose(); zombieView?.dispose(); for (const r of remotes.values()) r.handle?.remove();
    for (const mesh of grenadeMeshes.values()) { mesh.removeFromParent(); mesh.geometry?.dispose(); mesh.material?.dispose(); } grenadeMeshes.clear();
    movementSim?.dispose(); movementSim = null;
    operatorBodies?.dispose();actors?.dispose(); audio?.dispose(); rigs?.dispose(); renderer?.dispose(); session?.dispose();
  }
  function serverCommand(packet, seq) {
    const wire = dedicatedCommand(packet, seq);
    let simulated = commandFor(wire, previousWire);
    previousWire = wire;
    const me = client?.player;
    // Downed Zombies still crawl. Match the server's slowed prone command.
    if (client?.snapshot?.mode === 'zombies' && (me?.health ?? 1) <= 0) {
      simulated = { ...simulated, moveX: simulated.moveX * .3, moveY: simulated.moveY * .3, stance: 'prone', sprint: false, jumpRequested: false, diveRequested: false, slideRequested: false, use: false };
    }
    return simulated;
  }
  function predict(packet, seq) {
    if (!predictor || !Number.isInteger(seq) || predictor.held) return;
    // The packet sent to the server still has drop and pickup. The body that
    // gets replayed does not, so one press cannot spawn a second gun.
    predictor.push(seq, predictionMovementCommand(serverCommand(packet, seq)));
  }
  // Use while looking at a server gun asks the server to take it. The eye is
  // the predicted body. The gun list is the snapshot, never a local drop.
  function droppedGunIntent(packet) {
    const drops = client?.snapshot?.gunDrops;
    if (!packet?.pressed?.use || !Array.isArray(drops) || !drops.length) return packet;
    const pose = movementSim?.getState() ?? client?.player;
    if (!pose?.position) return packet;
    const yaw = packet.yaw ?? client?.player?.yaw ?? 0;
    const pitch = packet.pitch ?? client?.player?.pitch ?? 0;
    const eye = [pose.position[0], pose.position[1], pose.position[2] + (pose.eyeHeight ?? client?.player?.eyeHeight ?? 60)];
    if (!lookAtGun(drops, eye, viewForward(yaw, pitch))) return packet;
    return { ...packet, pickup: true, use: false, pressed: { ...(packet.pressed ?? {}), use: false, pickup: true } };
  }
  function resetInput() {
    command = { yaw: command.yaw, pitch: command.pitch, moveX: 0, moveY: 0 };
    predict(command, client?.resetInput());
  }
  function state() {
    const p = client.player, s = stats[p.weapon?.weapon] ?? {};
    const motion = movementSim?.getState();
    const pose = motion ?? p;
    return { ...p, ...pose, position: pose.position.slice(), velocity: (pose.velocity ?? [0, 0, 0]).slice(), empty: p.weapon?.empty, adsAllowed: pose.adsAllowed !== false && ['ready', 'firing'].includes(p.weapon?.phase) && (!p.grenade || p.grenade.phase === 'idle'), adsFov: s.adsZoomFov1, adsInSeconds: s.adsTransInTime / 1000, adsOutSeconds: s.adsTransOutTime / 1000 };
  }
  async function weapon(name) {
    if (!name || name === shownName || name === weaponLoading) return;
    weaponLoading = name;
    try {
      const entry = await rigs.load(stats[name]?.rig ?? stats[name]?.rigStandIn ?? name);
      if (disposed || client.player.weapon?.weapon !== name) return;
      shown = entry; shownName = name; renderer.setViewmodel(entry.rig.root);
      audio?.warm([...Object.values(stats[name]?.sounds ?? {}), ...animationSoundAliases(entry.viewmodel.sampler.pack)]);
    } catch (e) { failure = e; }
    finally { if (weaponLoading === name) weaponLoading = null; }
  }
  function prop(key, model, origin, angles, visible = true) {
    const id = key + ':' + model;
    if (!model) return;
    if (!propLoads.has(model)) propLoads.set(model, session.loadProp(model));
    if (!props.has(id)) {
      props.set(id, null);
      propLoads.get(model).then(data => { if (!disposed && props.has(id)) props.set(id, renderer.addProp(data)); }, e => { failure = e; });
    }
    props.get(id)?.setPose(origin, angles ?? [0, 0, 0], visible);
  }
  function applyWorld(z) {
    zombieView?.apply(z);
    for (const p of [...z.doors, ...z.boards]) brushes.get(p.model)?.setPose(p.origin, p.angles, p.state !== 'destroyed');
    for (const instance of props.values()) if (instance) instance.group.visible = false;
    for (const c of z.box.chests) {
      const rise = o => o.map((n, i) => n + (i === 2 ? c.rise : 0));
      prop(c.name, 'zombie_treasure_box', rise(c.box.origin), c.box.angles, c.piecesVisible);
      prop(c.name, 'zombie_treasure_box_lid', rise(c.lid.origin), c.lid.angles.map((n, i) => n + (i === 2 ? c.lidRoll : 0)), c.piecesVisible);
      c.rubble.forEach((r, i) => prop(c.name + ':r' + i, 'zombie_coast_bearpile', r.origin, r.angles, c.rubbleVisible));
    }
    for (const [key, f] of [['box', z.box.floating], ['pap', z.pap.gun]]) if (f) prop(key, f.weapon === 'zombie_teddybear' ? f.weapon : stats[f.weapon]?.worldModel, f.origin, f.angles);
    prop('pap-machine', z.pap.machine.model, z.pap.machine.origin, z.pap.machine.angles);
    for (const p of z.perks) prop(p.perk, p.model, p.origin, p.angles, p.visible);
    for (const p of z.powerups.active ?? []) prop('powerup:' + p.id, POWERUP_MODELS[p.name], p.origin, [0, lastTick % 360, 0], p.visible);
    for (const trap of z.traps) {
      trap.handles.forEach((p, i) => prop(trap.name + ':h' + i, 'zombie_zapper_handle', p.origin, p.angles.map((n, j) => n + (j === 0 ? trap.handlePitch : 0))));
      trap.lights.forEach((p, i) => prop(trap.name + ':l' + i, 'zombie_zapper_cagelight_' + trap.light, p.origin, p.angles));
    }
    for (const p of z.throwables) prop('thrown:' + p.id, p.name === 'zombie_cymbal_monkey' ? 'weapon_zombie_monkey_bomb' : p.name === 'claymore_zm' ? 'weapon_claymore_no_legs_zm' : 'weapon_m67_grenade', p.origin, p.angles);
    if (curtain) {
      if (z.curtain) curtain.apply(z.curtain);
      else if (z.power) curtain.catchUp();
      curtain.present();
    }
    // Transient thrown instances must not accumulate over a long run.
    const live = new Set(z.throwables.map(p => 'thrown:' + p.id + ':'));
    for (const [id, instance] of props) if (id.startsWith('thrown:') && ![...live].some(prefix => id.startsWith(prefix))) { instance?.remove(); props.delete(id); }
  }
  function shownPlayer(player) {
    const pose = interpolation.pose(player.id);
    if (!pose) return player;
    return { ...player, position: pose.position, velocity: pose.velocity, yaw: pose.yaw, pitch: pose.pitch, stance: pose.stance, sprint: pose.sprint, downed: pose.downed, health: pose.health };
  }
  function eyeOf(body) {
    if (!Array.isArray(body?.position) || body.position.length < 3) return null;
    const eye = Number(body.eyeHeight) || 60;
    return [body.position[0], body.position[1], body.position[2] + eye];
  }
  function predictedEye() {
    const motion = movementSim?.getState();
    const feet = motion?.position ?? client?.player?.position;
    if (!Array.isArray(feet) || feet.length < 3) return null;
    const offset = predictor?.offset(performance.now()) ?? [0, 0, 0];
    const eye = Number(client?.player?.eyeHeight) || 60;
    return [feet[0] + (offset[0] || 0), feet[1] + (offset[1] || 0), feet[2] + (offset[2] || 0) + eye];
  }
  function aimDir() {
    const yaw = command.yaw || 0, pitch = command.pitch || 0, cp = Math.cos(pitch);
    return [cp * Math.cos(yaw), cp * Math.sin(yaw), -Math.sin(pitch)];
  }
  // Server hits are the rewound ray. The tracer still leaves the body on screen:
  // the predicted eye for you, the interpolated pose for everyone else.
  function presentShot(e, snapshot) {
    const sound = stats[e.weapon]?.sounds, local = e.player === client.you;
    const shooter = snapshot.players.find(p => p.id === e.player);
    const heard = shooter && !local ? shownPlayer(shooter) : shooter;
    const origin = local ? (predictedEye() || e.origin) : (eyeOf(heard) || e.origin);
    const dir = e.dir?.length >= 3 ? e.dir : (local ? aimDir() : null);
    const hits = Array.isArray(e.hits) ? e.hits : [];
    const shot = origin && dir ? { weapon: e.weapon, origin, dir, hits: hits.filter(hit => !hit.cosmetic) } : null;
    if (local) renderer.muzzleFlash(e.weapon, shot);
    else if (shot) renderer.worldShot(shot);
    if (local || shooter) cueGunshot({ retailAudio: audio, alias: local ? sound?.fireSoundPlayer ?? sound?.fireSound : sound?.fireSound, gunAudio: guns.get(), weapon: e.weapon, position: local ? null : heard?.position, local });
    let sounded = false;
    for (const hit of hits) {
      if (hit?.actor || hit?.point?.length < 3) continue;
      const visual = { point: hit.point, normal: hit.normal, surface: hit.surface, material: hit.material, cosmetic: !!hit.cosmetic, weapon: e.weapon };
      if (!hit.cosmetic && !sounded) {
        cueCityStrike({ retailAudio: audio, gunAudio: guns.get(), weapon: e.weapon, hit: visual, sounds: sound });
        sounded = true;
      }
      renderer.addImpact(visual);
    }
  }
  function animatePlayers(snapshot, dt) {
    snapshot.players.forEach((p, i) => {
      if (p.id === client.you) return;
      if (p.hidden) { remotes.get(p.id)?.handle?.setVisible?.(false); return; }
      const shown = shownPlayer(p);
      if (!remotes.has(p.id)) {
        const remote = { handle: null, time: 0 }; remotes.set(p.id, remote);
        const body = snapshot.mode === 'zombies' ? kinoCoopBody(i) : { model: TEAM_BODIES[p.team] ?? TEAM_BODIES.ffa };
        actors.spawn({ ...body, origin: shown.position, yaw: shown.yaw * 180 / Math.PI }).then(h => { if (disposed) { h.remove(); return; } remote.handle = h; remote.map = createPoseMapper(motion.boneNames, h.skeleton); }, e => { failure = e; });
      }
      const r = remotes.get(p.id); if (!r.handle) return;
      r.handle.setTransform(shown.position, shown.yaw * 180 / Math.PI);
      const pick = selectPlayerClip({ vel: shown.velocity, yaw: shown.yaw * 180 / Math.PI, stance: shown.downed ? 'prone' : shown.stance, sprint: shown.sprint });
      if (r.clip !== pick.clip) { r.clip = pick.clip; r.time = 0; }
      r.time += dt; r.handle.setPose(r.map(motion.sample(r.clip, r.time, { loop: true })));
    });
  }
  return {
    id: 'dedicated-browser-preview', ownsMatchClock: true,
    get presentation() { return { weapon: shownName, action: shown?.viewmodel.action, hands: shown?.rig.root.userData, audio: audio?.diagnostics }; },
    previewStage: { id: 'dedicated-browser-preview', summary: 'server-owned gameplay test; no ranked awards', deferred: ['combatLoop', 'originalActorsRendered', 'verifiedPlayableMap'] },
    capabilities: { originalWorldRendered: true, materialsBound: true, animatedViewmodel: true, playerCollision: true, combatLoop: false, originalActorsRendered: false, networked: true, playlists: ['tdm', 'ffa', 'zombies'] },
    movement: { step(packet) { command = droppedGunIntent(packet); predict(command, client.input(command)); return state(); }, getState: state, resetInput, cameraTrace(request) { return session?.trace?.(request); } },
    viewPolicy() {
      const server = client?.snapshot?.view;
      if (server?.mode === 'first' || server?.mode === 'allow') return { mode: server.mode, reason: server.reason ?? 'server' };
      return viewPolicyForMatch({ mode: client?.snapshot?.mode, playlist: client?.snapshot?.mode });
    },
    async initialize(config, slice, { canvas, netLink = matchNet() } = {}) {
      initializing = true;
      try {
      checkOpen();
      client = netLink?.dedicated; if (!client) throw Error('A dedicated welcome is required.');
      identity = config?.player ?? null;
      const snapshot = client.snapshot, zombies = snapshot.mode === 'zombies';
      if (snapshot.mapId !== config.mapId) throw Error('Dedicated map differs from the selected map.');
      loading = showLoadingScreen({ title: zombies ? 'Kino der Toten' : 'Nuketown', mode: 'DEDICATED · UNRANKED TEST' });
      THREE = await import('../vendor/three/three.module.js');
      const manifest = await get(zombies ? '/api/native-kino' : '/api/native-mp');
      session = zombies ? await loadNativeKinoSession(manifest, { retainExecutables: true }) : await loadNativeMpSession(manifest, snapshot.mapId);
      checkOpen();
      const world = await session.loadWorld(), entities = await session.loadEntities();
      stats = (await get(zombies ? '/build/kino-weapons.json' : '/build/mp-weapons.json')).weapons;
      if (disposed) throw Error('Dedicated launch cancelled.');
      rigs = createRigLibrary(THREE, config.player.appearance, { session, stats });
      const name = client.player.weapon.weapon, first = await rigs.load(stats[name].rig ?? stats[name].rigStandIn ?? name);
      checkOpen();
      shown = first; shownName = name;
      renderer = createKinoRenderer(THREE, canvas, { world, worldspawn: entities.worldspawn, viewmodel: first.rig });
      gunView = createGunDropView({ THREE, scene: renderer.scene, trace: request => session.trace(request),
        players: () => (client?.snapshot?.players ?? []).filter(p => p.id !== client.you && p.position).map(p => ({ position: p.position })),
        loadGun: async drop => {
          const name = stats[drop.weapon]?.rig ?? stats[drop.weapon]?.rigStandIn ?? drop.weapon;
          const entry = await rigs.load(name, { finish: drop.finish && drop.finish !== 'standard' ? drop.finish : null, world: true });
          return { root: entry.rig.root, dispose: () => entry.dispose() };
        } });
      void createOperatorBodies({THREE,scene:renderer.scene,canvas,appearance:config.player.appearance,groundTrace:request=>session.trace(request),onEmoteState:hidden=>renderer.setWeaponHidden(hidden)}).then(value=>{if(disposed)value.dispose();else operatorBodies=value;}).catch(error=>console.warn('Operator visual unavailable:',error.message));
      placeNativeSkybox({ renderer, session, worldspawn: entities.worldspawn });
      const statics = await placeNativeStaticModels({ renderer, session, world, skip: p => zombies && isToolModelName(p.name) && !isCurtainStatic(p), loose: p => zombies && isCurtainStatic(p) });
      checkOpen();
      const vec = text => String(text ?? '0 0 0').split(/\s+/).map(Number);
      const map = zombies ? await get('/build/kino-map.json') : null;
      const rawPlacements = map?.brushEntities ?? entities.entities.filter(e => e.classname === 'script_brushmodel' && /^\*[1-9][0-9]*$/.test(e.model ?? ''));
      const sndSplit = partitionSndBrushes(rawPlacements, { map: snapshot.mapId, gametype: snapshot.mode });
      const kept = new Set(sndSplit.kept);
      const placements = rawPlacements.filter(e => kept.has(e)).map(e => ({
        classname: e.classname ?? 'script_brushmodel', targetname: e.targetname ?? null, noteworthy: e.noteworthy ?? e.script_noteworthy ?? null, script_noteworthy: e.script_noteworthy ?? e.noteworthy ?? null, hidden: !!e.hidden,
        model: Number(String(e.model).replace('*', '')), origin: Array.isArray(e.origin) ? e.origin.map(Number) : vec(e.origin), angles: Array.isArray(e.angles) ? e.angles.map(Number) : vec(e.angles),
      }));
      for (const p of placements) {
        if (!(p.model > 0 && p.model < world.brushModels.length)) continue;
        if (!keepBrushVisible(p, { world, map: snapshot.mapId, traceModel: request => session.traceModel(request) })) continue;
        const brush = renderer.addBrushModel(p.model); brush.setPose(p.origin, p.angles, !p.hidden); brushes.set(p.model, brush);
      }
      if (zombies) {
        const scriptCurtains = entities.entities.filter(e => e.classname === 'script_model' || e.classname === 'misc_model');
        curtain = createTheaterCurtain({
          entities: [...placements, ...scriptCurtains], statics: statics.loose ?? [], brushModels: world.brushModels,
          poseBrush: (model, origin, angles, visible) => brushes.get(model)?.setPose(origin, angles, visible),
          poseProp: (piece, origin, angles, visible) => prop('curtain:' + piece.key, piece.prop, origin, angles, visible),
        });
        curtain.present();
      }
      const me = client.player;
      movementSim = await startDedicatedMovement({
        zombies, manifest, session, world, entities: entities.entities, mapId: snapshot.mapId, brushEntities: placements,
        origin: me.position.slice(), motion: me.motion,
        speedScale: ads => weaponMoveScale(stats[client.player?.weapon?.weapon], ads),
      });
      predictor = createClientPrediction({
        step: (simulated, dt) => movementSim.step(simulated, dt),
        capture: () => ({ position: movementSim.getState().position.slice() }),
        restore: server => movementSim.restore(server),
        blockReplay: server => !zombies && !!(server.downed || (server.health ?? 1) <= 0),
      });
      checkOpen();
      actors = createActorService({ THREE, scene: renderer.scene, session, actors: await (zombies ? loadKinoActorData() : loadMpActorData()), makeTexture: renderer.makeTexture, materialPresentation: renderer.materialPresentation, eyeTracers: zombies });
      motion = await loadMpPlayerMotion();
      if (zombies) zombieView = createKinoSnapshotView({ actors, motions: await loadKinoCoopMotions() });
      audio = createKinoAudio({ session });
      audio?.warm([...Object.values(stats[name]?.sounds ?? {}), ...animationSoundAliases(first.viewmodel.sampler.pack), ...Object.values(SND)]);
      if (disposed) throw Error('Dedicated launch cancelled.');
      if (!document.querySelector('[data-dedicated-hud-style]')) { const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('./dedicated-hud.css', import.meta.url).href; css.dataset.dedicatedHudStyle = ''; document.head.append(css); }
      hud = document.createElement('div'); hud.className = 'dedicated-hud';
      hudView = createDedicatedHud(hud); weaponEvents = createWeaponPresentationEvents(client.player.weapon);
      canvas.parentElement.classList.add('is-dedicated'); canvas.parentElement.append(hud);
      unsubscribe = client.subscribe((s, events) => {
        const meNow = s.players.find(p => p.id === client.you);
        if (meNow && predictor) {
          const wasHeld = predictor.held;
          predictor.reconcile(meNow, performance.now(), s.tick);
          // Respawn clears the server's button history. Match that, and don't
          // keep a death-slide command queued against the new body.
          if (predictor.held || wasHeld) previousWire = idleInput();
        }
        weaponEvents.observe(meNow?.weapon);
        for (const e of events) {
          hudView.event(e, client.you);
          if (e.type === 'death') {
            killFeed.unshift({ killer: e.attacker ?? null, victim: e.target, weapon: e.weapon ?? '', location: e.location ?? '', kind: e.kind ?? '', mod: e.mod ?? '', penetrated: e.penetrated === true, until: performance.now() + 5000 });
            if (killFeed.length > 6) killFeed.length = 6;
          }
          if (e.type === 'shot') presentShot(e, s);
          if (e.type === 'round_start') audio?.play(e.dogs ? SND.dogRoundStart : SND.roundStart);
          if (e.type === 'round_end') audio?.play(SND.roundOver);
          if (e.type === 'explosion') audio?.play(SND.grenadeExplode, { position: e.origin });
          if (e.type === 'offhand_throw' && e.player === client.you) audio?.play(SND.grenadeThrow);
          if (e.type === 'purchase' && e.player === client.you) audio?.play(e.result?.bought ? SND.purchase : SND.deny);
          if (e.type === 'power_on') audio?.play(SND.powerSwitch);
          if (e.type === 'player_revived' && e.player === client.you) audio?.play(SND.revived);
        }
      });
      client.ready(); loading.done(); loading = null;
      return { controllerSettings: { fixedStep: DEDICATED_DT, maxSteps: 6, yaw: client.player.yaw ?? 0, hipFov: 65 }, players: snapshot.players };
      } catch (error) { disposed = true; client?.dispose(); loading?.done(); hud?.remove(); throw error; }
      finally { initializing = false; if (disposed) releaseGraphics(); }
    },
    attachInput(input) {
      attachWiiControls(input, hud);
      const toggle = hud.querySelector('[data-pointer-mode]');
      toggle.closest('label').addEventListener('click', event => event.stopPropagation());
      toggle.onchange = event => input.setPointerMode?.(event.target.checked);
    },
    playEmote(id) { return !!operatorBodies?.playEmote?.(id); },
    toggleFlashlight() { return operatorBodies?.toggleFlashlight(); },
    hudSnapshot() {
      const snap = client?.snapshot, you = client?.you, zombies = snap?.mode === 'zombies', ffa = zombies || snap?.mode === 'ffa';
      const me = snap?.players?.find(p => p.id === you);
      const now = performance.now();
      const players = (snap?.players ?? []).map(p => {
        const drawn = p.id === you ? p : shownPlayer(p);
        return {
        id: p.id, name: p.name || 'Player', clan: '', color: unpackPlayerColor(p.pc) ?? (p.id === you ? unpackPlayerColor(chosen) : null), team: p.team, side: zombies ? 'allies' : p.team === 1 ? 'axis' : p.team === 0 ? 'allies' : p.id,
        score: (p.kills ?? 0), kills: p.kills ?? 0, deaths: p.deaths ?? 0,
        alive: (p.health ?? 1) > 0 && p.out !== true, downed: !!drawn.downed || (drawn.health ?? p.health ?? 1) <= 0,
        position: drawn.position, you: p.id === you, friendly: p.id !== you && (zombies || (!ffa && p.team != null && p.team === me?.team)),
        nameStyle: p.nameStyle ?? (p.id === you ? identity?.nameStyle ?? null : null), weapon: p.weapon?.weapon ?? p.weapon ?? '',
        ...(p.crosshair ? { crosshair: p.crosshair } : {}), ...(p.pc == null ? {} : { pc: p.pc }),
      }; });
      const allies = players.filter(p => p.side === 'allies').reduce((sum, p) => sum + (p.kills || 0), 0);
      const axis = players.filter(p => p.side === 'axis').reduce((sum, p) => sum + (p.kills || 0), 0);
      return { playlist: snap?.mode ?? 'tdm', ffa, clock: '', scores: ffa ? null : [allies, axis], feed: killFeed.filter(entry => entry.until > now), players };
    },
    setCaptured(captured) { if (hud) { hud.querySelector('[data-capture]').hidden = captured; hud.parentElement?.classList.toggle('is-captured', captured); } if (!captured) resetInput(); else audio?.resume(); },
    setPlayerColor(hex) { chosen = packPlayerColor(hex); client?.setPlayerColor?.(hex); },
    thirdPersonAllowed() { return client?.snapshot?.thirdPersonAllowed === true; },
    applyConsole(values, flags) { renderer?.setPresentation?.(viewmodelConsolePresentation(values, flags)); },
    step() {},
    render(frame) {
      if (failure) throw failure;
      if (!renderer) return;
      const now = performance.now(), dt = lastTime === null ? 0 : Math.min(.066, (now - lastTime) / 1000); lastTime = now;
      const snapshot = client.snapshot, p = client.player, w = p.weapon;
      interpolation.observe(snapshot, now);
      client.setViewTick?.(interpolation.renderTick);
      if (snapshot.tick !== lastTick) { lastTick = snapshot.tick; if (snapshot.zombies) applyWorld(snapshot.zombies); }
      curtain?.step(dt); curtain?.present();
      zombieView?.render(dt); animatePlayers(snapshot, dt); weapon(w.weapon);
      if (shown && shownName === w.weapon && dt > 0) {
        const cues = weaponEvents.consume();
        const visual = { ...p, ...frame.state, ...w, ...cues, adsAllowed: state().adsAllowed };
        if (cues.reloadAccepted) {
          visual.empty = cues.emptyReload;
          visual.reloadDuration = ((cues.emptyReload ? stats[w.weapon]?.reloadEmptyTime : 0) || stats[w.weapon]?.reloadTime || 1000) / 1000;
          if (p.perks?.includes('specialty_fastreload')) visual.reloadDuration *= .5;
          const sounds = stats[w.weapon]?.sounds;
          cueReload({ retailAudio: audio, alias: cues.emptyReload ? sounds?.reloadEmptySoundPlayer : sounds?.reloadSoundPlayer, gunAudio: guns.get(), weapon: w.weapon, empty: !!cues.emptyReload });
        }
        shown.viewmodel.command(command, visual); const pose = shown.viewmodel.update(dt); shown.rig.applyPose(pose.pose);
        for (const e of pose.events) if (e.name.startsWith('sndnt#')) audio?.play(e.name.slice(6));
        shown.rig.root.visible = w.phase !== 'occupied' && (!p.grenade || p.grenade.phase === 'idle');
        const movement = sway.step(command, visual, stats[w.weapon], dt);
        swayBlend = movement.adsBlend;
        renderer.setViewmodelMotion(movement);
        if (movement.ladderStep || movement.footstep) { cueStep({ retailAudio: audio, alias: movement.sprint ? SND.gearSprint : SND.gearRun, gunAudio: guns.get(), kind: movement.ladderStep ? 'ladder' : 'foot', sprint: !!movement.sprint }); noteFootstep({ trace: session?.trace?.bind?.(session), position: movementSim?.getState()?.position ?? p.position, sprint: !!movement.sprint, ladder: !!movement.ladderStep }); }
        if (movement.landed) audio?.play(SND.gearLand, { volume: .65 });
      }
      // Predicted feet, plus the controller's eased eye height. A small server
      // correction rides along as an offset that fades over about 100 ms.
      const offset = predictor?.offset(now) ?? [0, 0, 0];
      const feet = frame.state.position.map((n, i) => n + offset[i]);
      const position = frame.camera.position.map((n, i) => n + offset[i]);
      const ear = (frame.camera.ear ?? frame.camera.position).map((n, i) => n + offset[i]);
      const camera = { ...frame.camera, position, ear, viewmodelFov: viewmodelFov(shownName, swayBlend) };
      const eyePos = feet.map((n, i) => n + (i === 2 ? eye : 0));
      const allowed = snapshot.thirdPersonAllowed === true && frame.camera.thirdPersonAllowed === true;
      const camera = presentCamera({ ...frame.camera, position: eyePos, eye: eyePos, aimForward: frame.camera.aimForward ?? frame.camera.forward, thirdPerson: frame.camera.thirdPerson === true && allowed, thirdPersonAllowed: allowed, viewmodelFov: viewmodelFov(shownName, swayBlend) }, { trace: request => session?.trace?.(request) });
      const visual=player=>({...player,pos:player.position,vel:player.velocity,yaw:player.yaw*180/Math.PI,out:player.out||player.alive===false,dead:player.alive===false});
      const teams = snapshot.mode === 'tdm';
      const wear = (base, pc, team) => wornAppearance(base, pc, { teams, team });
      const local={...p,position:feet,velocity:frame.state.velocity,stance:frame.state.stance,sprint:frame.state.sprint,dive:frame.state.dive,yaw:frame.camera.yaw,pitch:frame.camera.pitch};
      operatorBodies?.step(dt,{...visual(local),appearance:wear(identity?.appearance,p.pc??chosen,p.team??0),viewForward:camera.forward,thirdPerson:!!camera.showBody,weapon:p.weapon?.weapon,paused:command.active===false,ads:!!command.ads,firing:!!command.fire},snapshot.players.filter(other=>other.id!==client.you&&!other.hidden).map(other=>{const shown=visual(shownPlayer(other));const hidden=personalMutes.hidesArt({id:other.id,name:other.name,clan:other.clan||''});return {...shown,...(hidden?{weaponFinish:'standard'}:{}),appearance:wear(null,other.pc,other.team??0)};}));
      for(const [id,remote]of remotes)if(operatorBodies?.ready(id))remote.handle?.setVisible(false);
      try { gunView?.sync(snapshot.gunDrops ?? [], camera); } catch (error) { console.error(error); }
      syncPredictedGrenades(snapshot.grenades, dt, request => session?.trace?.(request));
      renderer.render(camera); audio?.listen(camera.ear ?? camera.position, camera.forward); guns.listen(camera.ear ?? camera.position, camera.forward);
      const prompt = gunAimPrompt(snapshot.gunDrops, camera.ear ?? camera.position, camera.fire?.dir ?? camera.forward, p.weapon?.slots);
      operatorBodies?.step(dt,{...visual(local),appearance:wear(identity?.appearance,p.pc??chosen,p.team??0),viewForward:camera.aimForward??camera.forward,weapon:p.weapon?.weapon,thirdPerson:camera.thirdPerson===true,paused:command.active===false,ads:!!command.ads,firing:!!command.fire},snapshot.players.filter(other=>other.id!==client.you).map(other=>{const shown=visual(shownPlayer(other));const hidden=personalMutes.hidesArt({id:other.id,name:other.name,clan:other.clan||''});return {...shown,...(hidden?{weaponFinish:'standard'}:{}),appearance:wear(null,other.pc,other.team??0)};}));
      for(const [id,remote]of remotes)if(operatorBodies?.ready(id))remote.handle?.setVisible(false);
      try { gunView?.sync(snapshot.gunDrops ?? [], camera); } catch (error) { console.error(error); }
      syncPredictedGrenades(snapshot.grenades, dt, request => session?.trace?.(request));
      renderer.render(camera); audio?.listen(camera.eye ?? eyePos, camera.aimForward ?? camera.forward); guns.listen(camera.eye ?? eyePos, camera.aimForward ?? camera.forward);
      const prompt = gunAimPrompt(snapshot.gunDrops, camera.eye ?? eyePos, camera.aimForward ?? camera.forward, p.weapon?.slots);
      hudView.render(snapshot, prompt ? { ...p, hint: prompt } : p, frame, { status: client.status, result: client.result });
    },
    dispose() {
      if (disposed) return; disposed = true; guns.dispose(); interpolation.forget(); unsubscribe?.(); detachWii?.(); client?.dispose(); loading?.done(); hud?.remove();
      // Let in-flight asset loads settle before releasing their native heaps.
      if (!initializing) releaseGraphics();
    },
  };
}
