// Campaign (Co-op channel) preview on World at War Wii Makin (RVYE52, mak):
// the verified T4 session (zones, WaW collision, GfxWorld + loose .sgm cells,
// MapEnts, WaW bodies) drawn by the Kino renderer, with
//  - world.triggers   from the clip map's brush models (cmodel_t, entity-relative)
//  - world.infantry   WaW bodies by team (US Raiders / Imperial Japanese
//                     infantry) animated by the original Black Ops pb_* clips
//                     through the bone-name pose mapper (same IW bone names)
//  - the campaign AI  web/game/ai/campaign-ai.mjs (AI thread) via the hook contract.
// Player movement is the native Black Ops movement over WaW collision; the
// player carries Kino M1911 / MP40 rigs as stand-ins until WaW viewmodels
// decode. Everything is a labelled preview (gameplayReady false).
import { loadNativeT4Session } from '../runtime/native-t4-session.mjs';
import { verifiedNativeBytes } from '../runtime/native-kino-session.mjs';
import { createNativeMovement } from '../runtime/native-movement.mjs';
import {mountLocalOperator} from './operator-bodies.mjs';
import { viewPolicyForMatch } from './third-person-policy.mjs';
import { createKinoPmove } from './kino-pmove.mjs';
import { createEntityCollision } from './kino-entity-collision.mjs';
import { createKinoRenderer, anglesToAxis } from './kino-renderer.mjs';
import { createInventory, MASK_SHOT, methodOfDeath } from './kino-weapon.mjs';
import { matchNet } from './match-net.mjs';
import { presentCamera } from './third-person.mjs';
import { bindGunAudio, cueGunshot, cueReload } from './gun-audio.mjs';
import { createDebugFire } from './debug-fire.mjs';
import { createRigLibrary, loadKinoWeaponStats } from './kino-adapter.mjs';
import { viewmodelFov } from './viewmodel-framing.mjs';
import { createActorService } from './kino-actors.mjs';
import { createSurvivalWorld, damageIndicatorAngle } from './survival-world.mjs';
import { createKinoEffects } from './kino-effects.mjs';
import { loadMpPlayerMotion } from './mp-player-anim.mjs';
import { createMapTriggers } from './map-triggers.mjs';
import { AI_HOOK_VERSION, loadAIModule, validateAIInstance } from './ai-hooks.mjs';
import { attachWiiControls } from './wii-devices.mjs';
import { showLoadingScreen } from '../wii-loading.mjs';
import { weaponDisplayName } from './armory-catalog.mjs';
import { createCampaignObjectives } from './campaign-objectives.mjs';
import { createCampaignBrushes } from './campaign-brushes.mjs';
import { createEndScreen } from './kino-end-screen.mjs';
import { postGamePlayers } from './lineup-cosmetics.mjs';
import { createMatchRecorder } from './match-results.mjs';
import { createWeaponMovement } from './weapon-movement.mjs';

export const CAMPAIGN_PREVIEW_STAGE = Object.freeze({ id: 'campaign-makin-preview', label: 'Campaign preview', summary: 'Makin (World at War Wii): original map, collision, entities and soldiers; WaW weapons not decoded yet',
  deferred: Object.freeze(['combatLoop', 'originalActorsRendered', 'verifiedPlayableMap']) });
export const CAMPAIGN_LEVEL = 'mak';
export const CAMPAIGN_LOADOUT = Object.freeze({ primary: 'mp40_zm', secondary: 'm1911_zm' });
// Team bodies (the verified WaW bodies); heroes by their aitype classname.
export const CAMPAIGN_BODIES = Object.freeze({ allies: Object.freeze(['charw_usa_raider_1', 'charw_usa_raider_2', 'charw_usa_raider_3', 'charw_usa_raider_4']), axis: Object.freeze(['charw_jap_impinf_body5_1', 'charw_jap_impinf_body5_2', 'charw_jap_impinf_body5_3']),
  hero1: Object.freeze(['charw_usa_raider_sullivan']), hero2: Object.freeze(['charw_usa_raider_roebuck']) });
export function campaignBodyKind({ team, classname = '' }) { return /hero1/.test(classname) ? 'hero1' : /hero2/.test(classname) ? 'hero2' : team === 'axis' ? 'axis' : 'allies'; }

const vec = s => { const v = String(s ?? '0 0 0').trim().split(/\s+/).map(Number); return v.length === 3 && v.every(Number.isFinite) ? v : [0, 0, 0]; };
async function importVerifiedModule(bytes) { const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' })); try { return (await import(url)).default; } finally { URL.revokeObjectURL(url); } }
function hudMarkup() {
  return `<div class="kino-hud mp-hud" aria-live="off">
    <div class="kino-crosshair" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <div class="kino-ammo"><b data-clip>0</b><span>|</span><em data-stock>0</em><small data-weapon></small></div>
    <div class="kino-hint" data-hint hidden></div>
    <section class="campaign-objective" aria-label="Mission objective"><small>SEMPER FI · MAKIN</small><b data-objective>Regroup with the Marine raiders</b><span data-bearing></span></section>
    <div class="campaign-damage" data-damage aria-hidden="true"></div>
    <div class="mp-indicator" data-indicator hidden aria-hidden="true"><i></i></div>
    <div class="campaign-use" data-use hidden><span>Hold E / Wii A · Plant charge</span><progress max="1" value="0" aria-label="Planting charge"></progress></div>
    <div class="kino-stage">${CAMPAIGN_PREVIEW_STAGE.label} · Makin · original World at War Wii map, collision and soldiers</div>
    <div class="kino-capture" data-capture hidden><b>Click to play</b><span>WASD move · Mouse aim / fire · R reload · E use · F flashlight · Q switch · Space jump / mantle · Ctrl crouch · Z prone · Shift sprint · Sprint + Ctrl slide · Sprint + Z dive · Y all chat · U team chat · Esc pause</span>
      <span>Wii Remote: Nunchuk stick move · Point to aim and turn · B fire · Z aim · C jump, hold crouch · − reload · D-pad switch · + pause</span>
      <span class="kino-wii"><button type="button" data-wii-connect>Connect Wii Remote</button><em data-wii-status></em></span></div>
  </div>`;
}

export function createCampaignAdapter() {
  let operatorBody=null, localPlayer=null, matchConfig=null;
  let session, nativeMovement, pmove, inventory, renderer, rigs, hud, THREE, stats, clip, actorService, sw, ai = null, loading = null, loadingFraction = 0;
  let disposed = false, shown = null, shownWeapon = null, presenting = null, lastCamera = null, lastRender = null, lastHudKey = '', started = false, inputRef = null;
  let objectives, brushes, effects, indicator, root, endScreen, onResult, ended = false, interaction = {}, markerUntil = 0;
  const recorder = createMatchRecorder({ mode: 'coop', map: 'Makin · campaign preview' }), weaponMovement = createWeaponMovement(), guns = bindGunAudio();
  const player = { health: 100, maxHealth: 100, downed: false, lastDamage: -Infinity, t: 0 };
  // Loopback test hook (fire()): see debug-fire.mjs.
  const debugFire = createDebugFire();
  const listeners = new Map(), on = (event, fn) => { if (!listeners.has(event)) listeners.set(event, []); listeners.get(event).push(fn); };
  const fire = (event, data) => { for (const fn of listeners.get(event) ?? []) try { fn(data); } catch (error) { console.error(error); } };
  const setLoading = (text, fraction = null) => { if (fraction !== null) loadingFraction = fraction; loading?.progress(loadingFraction, text); };
  const pendingActorHits = [];
  function finish(outcome) {
    if (ended) return; ended = true;
    if (outcome !== 'victory') recorder.down();
    const result = recorder.finish({ outcome }), receipt = onResult?.(result);
    if (!root) return;
    root.classList.add('is-ended'); inputRef?.clear();
    if (root.ownerDocument.pointerLockElement) root.ownerDocument.exitPointerLock();
    const you = localPlayer ?? {};
    endScreen = createEndScreen(root, { result, receipt, players: postGamePlayers(you.appearance || you.name ? [{ id: 'local', name: you.name, clan: you.clan, nameStyle: you.nameStyle, appearance: you.appearance }] : []), onAction: action => root.dispatchEvent(new CustomEvent('codcity:match-exit', { detail: { action } })) });
  }
  function missionEvent(event, data) {
    brushes?.event(event, data);
    sw?.onEvent(event, data);
    objectives?.event(event, data); fire('hud_' + event, data);
    if (event === 'mission_complete') finish('victory');
    if (event === 'mission_failed' || event === 'player_downed') finish('defeat');
    if (event === 'ai_death' && data?.team === 'axis' && data?.by === 'player') recorder.kill(data);
  }
  function shotTrace(request) {
    const w = clip.trace(request);
    if (request.mask !== MASK_SHOT || request.skipActors) return w;
    let h = actorService?.hitTest(request.start, request.end) ?? null;
    const a = ai?.hitTest ? ai.hitTest({ start: request.start, end: request.end }) : null;
    if (a && (!h || a.fraction < h.fraction)) h = a;
    return h && h.fraction < w.fraction ? { ...w, fraction: h.fraction, normal: [0, 0, 1], contents: 0, surfaceFlags: 0, startSolid: false, allSolid: false, actor: h } : w;
  }
  function damagePlayer(amount, info = {}) {
    if (player.downed || ended) return { health: player.health, downed: player.downed };
    player.health = Math.max(0, player.health - Math.max(0, amount)); player.lastDamage = player.t;
    const angle = damageIndicatorAngle(pmove.getState().position, (lastCamera?.yaw ?? 0) * 180 / Math.PI, info);
    if (angle !== null) indicator = {angle, until: player.t + 1.2};
    if (player.health <= 0) { player.downed = true; finish('defeat'); }
    fire('player_damage', { amount, health: player.health, ...info });
    return { health: player.health, downed: player.downed };
  }
  const presentWeapon = async name => {
    if (presenting === name) return; presenting = name;
    let entry; try { entry = await rigs.load(name); } catch (error) { console.error(error); presenting = null; return; }
    if (presenting === name) presenting = null;
    if (disposed || inventory.current?.name !== name) return;
    shown = entry; shownWeapon = name; renderer.setViewmodel(entry.rig.root);
    entry.viewmodel.play(entry.viewmodel.supports('pullout') ? 'pullout' : 'idle');
  };
  const movement = {
    step(packet, dt) {
      if (ended) return { ...pmove.getState(), ...inventory.state };
      packet = debugFire.packet(packet);
      if (packet.pressed?.melee) fire('player_melee', {});
      const body = pmove.getState();
      interaction = objectives.step({ position: body.position, height: body.eyeHeight, use: packet.use, blocked: !!ai?.playerSequence || body.mantling }, dt);
      if (interaction.planting || ai?.playerSequence) packet = { ...packet, fire: false, ads: false, reload: false, wishMagnitude: 0, sprint: false, jumpRequested: false, diveRequested: false, pressed: {} };
      const p = pmove.step(packet, dt), w = inventory.step(packet, dt, { ...p, weaponBlocked: interaction.planting || !!ai?.playerSequence }); debugFire.settle(w);
      if (w.reloadAccepted) cueReload({ gunAudio: guns.get(), weapon: inventory.current?.name, empty: !!w.empty });
      renderer?.setViewmodelMotion(weaponMovement.step(packet, { ...p, ...w }, inventory.current?.stats, dt));
      recorder.tick(dt);
      player.t += dt;
      if (!player.downed && player.health < player.maxHealth && player.t - player.lastDamage > 5) player.health = Math.min(player.maxHealth, player.health + dt * 35);
      for (const hit of pendingActorHits.splice(0)) if (ai) { ai.damageActor(hit.actor.actorId, { amount: hit.damage, weapon: hit.weapon, hitLocation: hit.actor.hitLocation, point: hit.point, mod: hit.mod ?? methodOfDeath(stats[hit.weapon]) }); markerUntil = player.t + .12; }
      if (ai && !ended) ai.step(dt);
      return { ...p, ...w };
    },
    getState() { const p = pmove.getState(), w = inventory.state; return { ...p, empty: w.empty, adsAllowed: w.phase === 'ready' || w.phase === 'firing' }; },
    cameraTrace(request) { return clip?.trace?.(request); },
    resetInput() { pmove?.resetInput(); },
  };

  return {
    id: CAMPAIGN_PREVIEW_STAGE.id, previewStage: CAMPAIGN_PREVIEW_STAGE,
    capabilities: { originalWorldRendered: true, materialsBound: true, animatedViewmodel: true, playerCollision: true, combatLoop: false, originalActorsRendered: false, networked: false, playlists: [], campaignTriggers: true },
    movement,
    viewPolicy() { return viewPolicyForMatch(matchConfig ?? { mode: 'coop' }); },
    async initialize(config, slice, { canvas, onResult: receiveResult } = {}) {
      matchConfig = config ?? null;
      if (config.mode !== 'coop' || config.source !== 'RVYE52') throw new Error('This adapter runs the World at War campaign preview only.');
      localPlayer = config.player ?? null;
      root = canvas?.parentElement; onResult = receiveResult;
      if (typeof document !== 'undefined' && !document.querySelector('link[data-kino-hud]')) { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./kino-hud.css', import.meta.url).href; link.dataset.kinoHud = ''; document.head.append(link); }
      if (canvas?.parentElement) { canvas.parentElement.insertAdjacentHTML('beforeend', hudMarkup()); hud = canvas.parentElement.querySelector('.mp-hud'); }
      if (typeof document !== 'undefined') loading = showLoadingScreen({ title: 'Makin', mode: 'CAMPAiGN · ' + CAMPAIGN_PREVIEW_STAGE.label });
      setLoading('Verifying original World at War files… (the original Wii database code runs in this tab and may pause briefly)', .02);
      THREE = await import('../vendor/three/three.module.js');
      const [t4, mp] = await Promise.all(['/api/native-t4', '/api/native-mp'].map(async route => { const r = await fetch(route, { cache: 'no-store' }); if (!r.ok) throw new Error(`The verified manifest ${route} is unavailable.`); return r.json(); }));
      stats = await loadKinoWeaponStats();
      session = await loadNativeT4Session(t4, CAMPAIGN_LEVEL, { onProgress: p => setLoading(`Makin: ${p.stage}${p.total ? ` ${p.completed + 1}/${p.total}` : ''}…`, p.stage === 'zone' ? .05 + .4 * p.completed / p.total : p.stage === 'world-stream' ? .5 + .3 * p.completed / p.total : null) });
      if (disposed) throw new Error('Match cancelled.');
      const world = await session.loadWorld(), entities = await session.loadEntities();
      setLoading('Starting original movement routines…', .85);
      const [moduleBytes, wasmBinary, movementRel, dol] = await Promise.all([verifiedNativeBytes(mp.movement.module), verifiedNativeBytes(mp.movement.wasm), verifiedNativeBytes(mp.movement.rel), verifiedNativeBytes(mp.executable.dol)]);
      const factory = await importVerifiedModule(moduleBytes), runtime = await factory({ wasmBinary, locateFile: () => mp.movement.wasm.route });
      nativeMovement = createNativeMovement(runtime, dol, movementRel);
      clip = createEntityCollision({ traceWorld: r => session.trace(r), traceModel: r => session.traceModel(r), brushModels: world.brushModels, anglesToAxis });
      const start = entities.entities.find(e => e.classname === 'info_player_start');
      const spawn = { origin: vec(start?.origin), angles: vec(start?.angles) };
      inventory = createInventory({ stats, trace: shotTrace, onShot: shot => { debugFire.shot(shot); renderer?.muzzleFlash(); fire('player_fire', { origin: shot.origin, dir: shot.dir, weapon: shot.weapon }); cueGunshot({ gunAudio: guns.get(), weapon: shot.weapon, local: true }); } });
      setLoading('Loading weapons…', .9);
      rigs = createRigLibrary(THREE, config.player?.appearance ?? {}, { session, stats });
      inventory.give(CAMPAIGN_LOADOUT.secondary); inventory.give(CAMPAIGN_LOADOUT.primary);
      const first = await rigs.load(CAMPAIGN_LOADOUT.primary);
      setLoading('Building original map renderer…', .94);
      renderer = createKinoRenderer(THREE, canvas, { world, worldspawn: entities.worldspawn, viewmodel: first.rig });
      operatorBody=mountLocalOperator({THREE,scene:renderer.scene,canvas,appearance:config.player.appearance,groundTrace:request=>clip.trace(request),onEmoteState:hidden=>renderer.setWeaponHidden(hidden)});
      effects = createKinoEffects({THREE, scene: renderer.scene});
      brushes = createCampaignBrushes({ entities: entities.entities, brushModels: world.brushModels, clip, renderer, level: CAMPAIGN_LEVEL, world, traceModel: request => session.traceModel(request), map: CAMPAIGN_LEVEL });
      pmove = createKinoPmove({ trace: r => clip.trace(r), accelerate: input => nativeMovement.accelerate(input), clipVelocity: (v, n) => nativeMovement.clipVelocity(v, n), spawn,
        weaponSpeedScale: ads => { const s = inventory.current?.stats; if (!s) return 1; return ads && s.adsMoveSpeedScale > 0 ? s.adsMoveSpeedScale : s.moveSpeedScale > 0 ? s.moveSpeedScale : 1; } });
      shown = first; shownWeapon = CAMPAIGN_LOADOUT.primary;
      // Triggers from the clip map's brush models; WaW soldiers through the actor service.
      const triggers = createMapTriggers({ entities: entities.entities, brushModels: session.clipModels() });
      objectives = createCampaignObjectives({ triggers, emit: fire });
      setLoading('Placing original soldiers…', .97);
      try {
        actorService = createActorService({ THREE, scene: renderer.scene, session, actors: session.actors(), makeTexture: renderer.makeTexture, materialPresentation: renderer.materialPresentation });
        const motion = await loadMpPlayerMotion();
        sw = createSurvivalWorld({ actors: actorService, motions: { player: motion }, models: CAMPAIGN_BODIES, effects });
        const infantry = {
          spawn: (opts = {}) => sw.infantry.spawn({ ...opts, kind: campaignBodyKind(opts) }),
          get count() { return sw.infantry.count; },
        };
        const mod = await loadAIModule('campaign');
        if (mod?.createAI) {
          const aiWorld = {
            version: AI_HOOK_VERSION, mode: 'campaign', mapId: CAMPAIGN_LEVEL, map: { id: CAMPAIGN_LEVEL, name: 'Makin', title: 'Makin' }, THREE, scene: renderer.scene, makeTexture: renderer.makeTexture, actors: actorService, session,
            trace: request => clip.trace({ ...request, mask: request.mask === 1 ? 0x2810011 : request.mask ?? 0x2810011 }), traceWorld: request => session.trace(request), entities: entities.entities, triggers, infantry,
            player: { state: () => { const s = pmove.getState(); return { position: s.position, eyeHeight: s.eyeHeight, stance: s.stance, velocity: s.velocity, health: player.health, maxHealth: player.maxHealth, downed: player.downed }; }, damage: damagePlayer },
            on, emit: missionEvent, random: Math.random, interactiveUse: true,
          };
          ai = validateAIInstance(await mod.createAI(aiWorld));
        }
        if (!ai) throw new Error('The campaign AI module is unavailable.');
      } catch (error) { throw new Error('Campaign AI could not start: ' + error.message, { cause: error }); }
      loading?.progress(1, 'Ready'); loading?.done(); loading = null;
      hud?.querySelector('[data-capture]')?.removeAttribute('hidden');
      this.report = { stage: CAMPAIGN_PREVIEW_STAGE.id, level: CAMPAIGN_LEVEL, surfaces: world.surfaces.length, entities: entities.entityCount, triggers: triggers.count, ai: !!ai, gameplayReady: false };
      if (typeof window !== 'undefined' && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(window.location?.hostname ?? '')) window.__codCityCampaign = { report: this.report, fire: () => debugFire.fire(), state: () => ({ player: pmove.getState(), health: player.health, ai: ai?.state ?? null, infantry: sw?.infantry.count ?? 0, camera: lastCamera ? { origin: lastCamera.origin ?? lastCamera.position ?? null, angles: [(lastCamera.pitch ?? 0) * 180 / Math.PI, (lastCamera.yaw ?? 0) * 180 / Math.PI, 0], yaw: lastCamera.yaw ?? null, pitch: lastCamera.pitch ?? null, fov: lastCamera.fov ?? null } : null }), teleport: o => pmove.teleport(o), triggers, ai: () => ai, session };
      const v = first.motion.pack.variant;
      return { controllerSettings: { fixedStep: 1 / 60, maxSteps: 6, yaw: spawn.angles[1] * Math.PI / 180, pitch: 0, hipFov: 65, adsFov: v.adsZoomFov?.[0] || 65, adsInSeconds: (stats[CAMPAIGN_LOADOUT.primary].adsTransInTime || v.timingMs.adsIn) / 1000, adsOutSeconds: (stats[CAMPAIGN_LOADOUT.primary].adsTransOutTime || v.timingMs.adsOut) / 1000 }, players: [] };
    },
    step(command, dt, rules, frame) {
      if (ended) return;
      const held = inventory.current?.name;
      if (!started) { started = true; shown?.viewmodel.play(shown.viewmodel.supports('first_raise') ? 'first_raise' : 'idle'); }
      if (!held) { if (shown) { renderer.setViewmodel(null); shown = null; shownWeapon = null; } }
      else if (inventory.state.phase === 'dropping') { if (shown?.viewmodel.supports('putaway') && shown.viewmodel.action !== 'putaway') shown.viewmodel.play('putaway', { duration: Math.max(.05, (inventory.current?.stats.dropTime || 300) / 1000) }); }
      else if (held !== shownWeapon) presentWeapon(held);
      else if (shown) shown.viewmodel.command(frame.viewmodel.command, frame.viewmodel.state);
      for (const hit of inventory.takeHits()) { if (hit.actor) pendingActorHits.push(hit); else renderer.addImpact(hit); }
      lastCamera = frame.camera;
    },
    render(frame) {
      if (!renderer) return;
      const now = performance.now(), dt = lastRender === null ? 0 : Math.min(.25, Math.max(0, (now - lastRender) / 1000)); lastRender = now;
      if (shown) shown.rig.applyPose(shown.viewmodel.update(dt).pose);
      if (ai) try { ai.render?.(dt); } catch (error) { console.error(error); }
      sw?.render(dt);
      effects?.update(ended ? 0 : dt);
      operatorBody?.step(dt,{...pmove.getState(),yaw:(frame.camera.yaw??0)*180/Math.PI,viewForward:frame.camera.forward,thirdPerson:!!frame.camera.showBody,weapon:inventory?.current?.name,paused:frame.viewmodel.command.active===false,ads:frame.viewmodel.command.ads,firing:frame.viewmodel.command.fire,out:ended||!!ai?.playerSequence,dead:player.health<=0});
      renderer.render({ ...frame.camera, viewmodelFov: viewmodelFov(shownWeapon, frame.camera.adsBlend) }); guns.listen(frame.camera.ear ?? frame.camera.position, frame.camera.forward);
      operatorBody?.step(dt,{...pmove.getState(),yaw:(frame.camera.yaw??0)*180/Math.PI,viewForward:frame.camera.aimForward??frame.camera.forward,weapon:inventory?.current?.name,thirdPerson:frame.camera.thirdPerson===true&&frame.camera.thirdPersonAllowed===true,paused:frame.viewmodel.command.active===false,ads:frame.viewmodel.command.ads,firing:frame.viewmodel.command.fire,out:ended||!!ai?.playerSequence,dead:player.health<=0});
      const eyeFrame = { ...frame.camera, viewmodelFov: viewmodelFov(shownWeapon, frame.camera.adsBlend) };
      const cameraFrame = presentCamera(eyeFrame, { trace: request => clip?.trace?.(request) });
      renderer.render(cameraFrame); guns.listen(frame.camera.eye ?? frame.camera.position, frame.camera.aimForward ?? frame.camera.forward);
      endScreen?.poll({ wii: inputRef?.wiimote?.state, pad: [...(navigator.getGamepads?.() ?? [])].find(p => p?.connected && p.mapping === 'standard') });
      if (hud && objectives) {
        const objective = objectives.state;
        hud.querySelector('[data-objective]').textContent = objective.text;
        const bearing = hud.querySelector('[data-bearing]');
        if (objective.target) { const from = frame.camera.ear ?? frame.camera.position; const dx = objective.target[0] - from[0], dy = objective.target[1] - from[1], angle = Math.atan2(Math.sin(Math.atan2(dy, dx) - frame.camera.yaw), Math.cos(Math.atan2(dy, dx) - frame.camera.yaw)); bearing.textContent = (Math.abs(angle) < .35 ? '↑' : angle > 0 ? '←' : '→') + ' ' + Math.round(Math.hypot(dx, dy) * .0254) + ' m'; }
        hud.querySelector('[data-damage]').style.opacity = String((1 - player.health / player.maxHealth) * .8);
        const direction = hud.querySelector('[data-indicator]');
        direction.hidden = ended || !indicator || indicator.until < player.t;
        if (!direction.hidden) direction.firstElementChild.style.transform = `rotate(${indicator.angle}deg)`;
        hud.querySelector('[data-use]').hidden = !interaction.available || ended;
        hud.querySelector('[data-use] progress').value = interaction.progress || 0;
        const hint = hud.querySelector('[data-hint]'); hint.hidden = !ai?.playerSequence || ended; hint.textContent = 'V / Shake · Counter the bayonet';
        hud.classList.toggle('campaign-hit', player.t < markerUntil);
      }
      const cross = hud?.querySelector('.kino-crosshair'), ptr = frame.camera.pointer;
      if (cross) { cross.style.left = ptr ? `calc(50% + ${ptr.x * 50}%)` : ''; cross.style.top = ptr ? `calc(50% + ${ptr.y * 50}%)` : ''; }
      const w = inventory.state, key = [w.weapon, shownWeapon, w.clip, w.stock, player.health].join(':');
      if (hud && key !== lastHudKey) {
        lastHudKey = key;
        hud.querySelector('[data-clip]').textContent = w.clip; hud.querySelector('[data-stock]').textContent = w.stock;
        hud.querySelector('[data-weapon]').textContent = shownWeapon ? weaponDisplayName({ id: shownWeapon }) ?? shownWeapon : '';
      }
    },
    thirdPersonAllowed() {
      const link = matchNet();
      if (!link) return null;
      if (link.dedicated) return link.dedicated.snapshot?.thirdPersonAllowed === true;
      return link.thirdPersonAllowed === true;
    },
    setCaptured(captured) { hud?.querySelector('[data-capture]')?.toggleAttribute('hidden', captured || ended); },
    toggleFlashlight() { return operatorBody?.toggleFlashlight(); },
    attachInput(input) {
      inputRef = input;
      input.setAimGeometry(() => { const c = lastCamera ?? { fov: 65 }, el = hud?.parentElement?.querySelector('canvas'), aspect = el ? el.clientWidth / Math.max(1, el.clientHeight) : 16 / 9; return { hfov: 2 * Math.atan(Math.tan((c.fov ?? 65) * Math.PI / 360) / (4 / 3) * aspect) * 180 / Math.PI, aspect }; });
      attachWiiControls(input, hud);
    },
    dispose() { guns.dispose();
      if (disposed) return; disposed = true; loading?.done(); loading = null;
      endScreen?.dispose();
      try { ai?.dispose?.(); } catch (error) { console.error(error); }
      try { sw?.dispose(); } catch (error) { console.error(error); }
      effects?.dispose();operatorBody?.dispose();
      try { actorService?.dispose?.(); } catch (error) { console.error(error); }
      try { renderer?.dispose(); } finally { try { rigs?.dispose(); } finally { try { nativeMovement?.dispose(); } finally { session?.dispose(); hud?.remove(); if (typeof window !== 'undefined') delete window.__codCityCampaign; } } }
    },
  };
}
