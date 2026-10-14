import { matchNet } from './match-net.mjs';
import { loadNativeKinoSession } from '../runtime/native-kino-session.mjs';
import { loadNativeMpSession } from '../runtime/native-mp-session.mjs';
import { createKinoRenderer } from './kino-renderer.mjs';
import { placeNativeSkybox, placeNativeStaticModels } from './native-scene-props.mjs';
import { createRigLibrary } from './kino-adapter.mjs';
import { createActorService, loadKinoActorData } from './kino-actors.mjs';
import { loadMpActorData } from './mp-adapter.mjs';
import { createKinoSnapshotView, loadKinoCoopMotions, kinoCoopBody } from './kino-coop-view.mjs';
import { loadMpPlayerMotion, createPoseMapper, selectPlayerClip } from './mp-player-anim.mjs';
import { TEAM_BODIES } from './mp-net-match.mjs';
import { createWeaponMovement } from './weapon-movement.mjs';
import { createKinoAudio } from './kino-audio.mjs';
import { attachWiiControls } from './wii-devices.mjs';
import { showLoadingScreen } from '../wii-loading.mjs';
import { POWERUP_MODELS } from './ai/zombie-powerups.mjs';

// Presentation only. The client does not instantiate Pmove, inventory, AI,
// points, round rules or a match recorder. Inputs still use the existing
// keyboard/controller/Wii layer, including pointer-relative aim and diving.
export function createDedicatedAdapter() {
  let client, session, renderer, rigs, shown, shownName, weaponLoading, actors, zombieView, motion, audio, hud, loading, detachWii;
  let stats = {}, disposed = false, initializing = false, lastTime = null, lastTick = -1, command = { yaw: 0, pitch: 0, moveX: 0, moveY: 0 }, failure = null;
  const brushes = new Map(), remotes = new Map(), props = new Map(), propLoads = new Map(), sway = createWeaponMovement();
  const get = async path => { const r = await fetch(path, { cache: 'no-store' }); if (!r.ok) throw Error('Dedicated presentation asset unavailable: ' + path); return r.json(); };
  const checkOpen = () => { if (disposed) throw Error('Dedicated launch cancelled.'); };
  function releaseGraphics() {
    zombieView?.dispose(); for (const r of remotes.values()) r.handle?.remove();
    actors?.dispose(); audio?.dispose(); rigs?.dispose(); renderer?.dispose(); session?.dispose();
  }
  function resetInput() { command = { yaw: command.yaw, pitch: command.pitch, moveX: 0, moveY: 0 }; client?.resetInput(); }
  function state() {
    const p = client.player, s = stats[p.weapon?.weapon] ?? {};
    return { ...p, empty: p.weapon?.empty, adsAllowed: ['ready', 'firing'].includes(p.weapon?.phase) && (!p.grenade || p.grenade.phase === 'idle'), adsFov: s.adsZoomFov1, adsInSeconds: s.adsTransInTime / 1000, adsOutSeconds: s.adsTransOutTime / 1000 };
  }
  async function weapon(name) {
    if (!name || name === shownName || name === weaponLoading) return;
    weaponLoading = name;
    try {
      const entry = await rigs.load(stats[name]?.rig ?? stats[name]?.rigStandIn ?? name);
      if (disposed || client.player.weapon?.weapon !== name) return;
      shown = entry; shownName = name; renderer.setViewmodel(entry.rig.root);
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
    for (const p of z.throwables) prop('thrown:' + p.id, p.name === 'zombie_cymbal_monkey' ? 'weapon_zombie_monkey_bomb' : 'weapon_m67_grenade', p.origin, p.angles);
    // Transient thrown instances must not accumulate over a long run.
    const live = new Set(z.throwables.map(p => 'thrown:' + p.id + ':'));
    for (const [id, instance] of props) if (id.startsWith('thrown:') && ![...live].some(prefix => id.startsWith(prefix))) { instance?.remove(); props.delete(id); }
  }
  function animatePlayers(snapshot, dt) {
    snapshot.players.forEach((p, i) => {
      if (p.id === client.you) return;
      if (!remotes.has(p.id)) {
        const remote = { handle: null, time: 0 }; remotes.set(p.id, remote);
        const body = snapshot.mode === 'zombies' ? kinoCoopBody(i) : { model: TEAM_BODIES[p.team] ?? TEAM_BODIES.ffa };
        actors.spawn({ ...body, origin: p.position, yaw: p.yaw * 180 / Math.PI }).then(h => { if (disposed) { h.remove(); return; } remote.handle = h; remote.map = createPoseMapper(motion.boneNames, h.skeleton); }, e => { failure = e; });
      }
      const r = remotes.get(p.id); if (!r.handle) return;
      r.handle.setTransform(p.position, p.yaw * 180 / Math.PI);
      const pick = selectPlayerClip({ vel: p.velocity, yaw: p.yaw * 180 / Math.PI, stance: p.downed ? 'prone' : p.stance, sprint: p.sprint });
      if (r.clip !== pick.clip) { r.clip = pick.clip; r.time = 0; }
      r.time += dt; r.handle.setPose(r.map(motion.sample(r.clip, r.time, { loop: true })));
    });
  }
  return {
    id: 'dedicated-browser-preview', ownsMatchClock: true,
    previewStage: { id: 'dedicated-browser-preview', summary: 'server-owned gameplay test; no ranked awards', deferred: ['combatLoop', 'originalActorsRendered', 'verifiedPlayableMap'] },
    capabilities: { originalWorldRendered: true, materialsBound: true, animatedViewmodel: true, playerCollision: true, combatLoop: false, originalActorsRendered: false, networked: true, playlists: ['tdm', 'ffa', 'zombies'] },
    movement: { step(packet) { command = packet; client.input(packet); return state(); }, getState: state, resetInput },
    async initialize(config, slice, { canvas, netLink = matchNet() } = {}) {
      initializing = true;
      try {
      checkOpen();
      client = netLink?.dedicated; if (!client) throw Error('A dedicated welcome is required.');
      const snapshot = client.snapshot, zombies = snapshot.mode === 'zombies';
      if (snapshot.mapId !== config.mapId) throw Error('Dedicated map differs from the selected map.');
      loading = showLoadingScreen({ title: zombies ? 'Kino der Toten' : 'Nuketown', mode: 'DEDICATED · UNRANKED TEST' });
      const THREE = await import('../vendor/three/three.module.js');
      const manifest = await get(zombies ? '/api/native-kino' : '/api/native-mp');
      session = zombies ? await loadNativeKinoSession(manifest) : await loadNativeMpSession(manifest, snapshot.mapId);
      checkOpen();
      const world = await session.loadWorld(), entities = await session.loadEntities();
      stats = (await get(zombies ? '/build/kino-weapons.json' : '/build/mp-weapons.json')).weapons;
      if (disposed) throw Error('Dedicated launch cancelled.');
      rigs = createRigLibrary(THREE, config.player.appearance);
      const name = client.player.weapon.weapon, first = await rigs.load(stats[name].rig ?? stats[name].rigStandIn ?? name);
      checkOpen();
      shown = first; shownName = name;
      renderer = createKinoRenderer(THREE, canvas, { world, worldspawn: entities.worldspawn, viewmodel: first.rig });
      placeNativeSkybox({ renderer, session, worldspawn: entities.worldspawn });
      await placeNativeStaticModels({ renderer, session, world });
      checkOpen();
      const vec = text => String(text ?? '0 0 0').split(/\s+/).map(Number);
      const map = zombies ? await get('/build/kino-map.json') : null;
      const placements = map?.brushEntities ?? entities.entities.filter(e => e.classname === 'script_brushmodel' && /^\*[1-9][0-9]*$/.test(e.model ?? '')).map(e => ({ model: Number(e.model.slice(1)), origin: vec(e.origin), angles: vec(e.angles) }));
      for (const p of placements) { const brush = renderer.addBrushModel(p.model); brush.setPose(p.origin, p.angles, !p.hidden); brushes.set(p.model, brush); }
      actors = createActorService({ THREE, scene: renderer.scene, session, actors: await (zombies ? loadKinoActorData() : loadMpActorData()), makeTexture: renderer.makeTexture, materialPresentation: renderer.materialPresentation });
      motion = await loadMpPlayerMotion();
      if (zombies) zombieView = createKinoSnapshotView({ actors, motions: await loadKinoCoopMotions() });
      audio = createKinoAudio({ session });
      if (disposed) throw Error('Dedicated launch cancelled.');
      if (!document.querySelector('[data-dedicated-hud-style]')) { const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('./dedicated-hud.css', import.meta.url).href; css.dataset.dedicatedHudStyle = ''; document.head.append(css); }
      hud = document.createElement('div'); hud.className = 'dedicated-hud';
      hud.innerHTML = '<div class="dedicated-status" data-status></div><div class="dedicated-reticle">+</div><div class="dedicated-vitals" data-vitals></div><div class="dedicated-ammo" data-ammo></div><div class="dedicated-hint" data-hint></div><div class="dedicated-capture" data-capture><b>Click to play · Esc to release</b><button data-wii-connect>Connect Wii Remote</button><label><input type="checkbox" data-pointer-mode>Pointer aim</label><span data-wii-status></span></div>';
      canvas.parentElement.classList.add('is-dedicated'); canvas.parentElement.append(hud);
      client.subscribe((s, events) => { for (const e of events) if (e.type === 'shot' && e.player === client.you) { renderer.muzzleFlash(); const sound = stats[e.weapon]?.sounds; audio?.play(sound?.fireSoundPlayer ?? sound?.fireSound); } });
      client.ready(); loading.done(); loading = null;
      return { controllerSettings: { fixedStep: 1 / 60, maxSteps: 6, yaw: client.player.yaw ?? 0, hipFov: 65 }, players: snapshot.players };
      } catch (error) { disposed = true; client?.dispose(); loading?.done(); hud?.remove(); throw error; }
      finally { initializing = false; if (disposed) releaseGraphics(); }
    },
    attachInput(input) { attachWiiControls(input, hud); hud.querySelector('[data-pointer-mode]').onchange = event => input.setPointerMode?.(event.target.checked); },
    setCaptured(captured) { if (hud) { hud.querySelector('[data-capture]').hidden = captured; hud.parentElement?.classList.toggle('is-captured', captured); } if (!captured) resetInput(); },
    step() {},
    render(frame) {
      if (failure) throw failure;
      if (!renderer) return;
      const now = performance.now(), dt = lastTime === null ? 0 : Math.min(.066, (now - lastTime) / 1000); lastTime = now;
      const snapshot = client.snapshot, p = client.player, w = p.weapon;
      if (snapshot.tick !== lastTick) { lastTick = snapshot.tick; if (snapshot.zombies) applyWorld(snapshot.zombies); }
      zombieView?.render(dt); animatePlayers(snapshot, dt); weapon(w.weapon);
      if (shown && dt > 0) {
        const visual = { ...p, ...w, adsAllowed: state().adsAllowed };
        shown.viewmodel.command(command, visual); const pose = shown.viewmodel.update(dt); shown.rig.applyPose(pose.pose);
        shown.rig.root.visible = w.phase !== 'occupied' && (!p.grenade || p.grenade.phase === 'idle');
        renderer.setViewmodelMotion(sway.step(command, visual, stats[w.weapon], dt));
      }
      const camera = { ...frame.camera, position: p.position.map((n, i) => n + (i === 2 ? p.eyeHeight : 0)), viewmodelFov: 65 };
      renderer.render(camera); audio?.listen(camera.position, camera.forward);
      const text = (selector, value) => { const el = hud.querySelector(selector); if (el.textContent !== value) el.textContent = value; };
      const result = client.result;
      text('[data-status]', result ? (snapshot.phase === 'ended' ? snapshot.zombies ? 'SURVIVORS ELIMINATED' : 'MATCH COMPLETE' : 'MATCH INTERRUPTED') : client.status !== 'playing' ? client.status.toUpperCase() : snapshot.zombies ? `ROUND ${snapshot.zombies.round} · DEDICATED TEST` : `${snapshot.mode.toUpperCase()} · ${Math.ceil(snapshot.remaining)}s · DEDICATED TEST`);
      text('[data-vitals]', `${Math.ceil(p.health)} HEALTH${snapshot.zombies ? ' · ' + p.points + ' POINTS' : ' · ' + p.kills + ' KILLS'}`);
      text('[data-ammo]', `${w.clip} / ${w.stock} · ${w.weapon ?? ''}${p.offhand ? ' · ' + (p.offhand.frag_grenade_zm ?? 0) + ' FRAGS' : ''}`);
      text('[data-hint]', result ? `${snapshot.zombies ? snapshot.completedRounds + ' ROUNDS COMPLETED · ' : ''}${p.kills} KILLS · ${result.recorded ? 'RESULT VERIFIED' : 'UNRANKED TEST · NOT ADDED TO LEADERBOARDS'}` : p.reviveProgress > 0 ? 'REVIVING…' : p.hint ?? '');
    },
    dispose() {
      if (disposed) return; disposed = true; detachWii?.(); client?.dispose(); loading?.done(); hud?.remove();
      // Let in-flight asset loads settle before releasing their native heaps.
      if (!initializing) releaseGraphics();
    },
  };
}
