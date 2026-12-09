// Asylum zombies (Zombies channel, map zm_asylum): the World at War Wii multiplayer map
// mp_asylum (the map Verrückt was built from) loaded through the cod5mp REL's own DB
// lifecycle (/api/native-t4mp: original zones, CM collision, GfxWorld + loose .sgm cells,
// MapEnts), with the Kino zombie rules on top:
//  - the zombies AI   web/game/ai/zombies-ai.mjs (AI thread) on the zm_asylum data built
//                     from the map (build/ai-asylum-*.json, web/game/ai/levels/zm_asylum.mjs)
//  - zombie bodies    the verified cross-map Kino zombie bundle (director-actors.mjs)
//  - windows          kino-barriers on the authored windows; each board is the map zone's
//                     own fx_wood_splinter01 plank (Wii asset), six per window
//  - doors            asylum-doors.mjs: 'enter_<zone>' flags, the map's anim_berlin_asylum_iron_gate
//                     drawn across each doorway, blocking the player until bought
//  - Mystery Box      the Kino box rules on the authored box spots (Kino box models)
// Player movement is the native Black Ops movement over WaW collision; weapons are the
// Kino weapons (WaW MP viewmodels are not decoded yet). A labelled preview (gameplayReady false).
import { loadNativeT4Session } from '../runtime/native-t4-session.mjs';
import { verifiedNativeBytes } from '../runtime/native-kino-session.mjs';
import { createNativeMovement } from '../runtime/native-movement.mjs';
import { createKinoPmove } from './kino-pmove.mjs';
import { createEntityCollision } from './kino-entity-collision.mjs';
import { createKinoRenderer, anglesToAxis } from './kino-renderer.mjs';
import {mountLocalOperator} from './operator-bodies.mjs';
import { viewPolicyForMatch } from './third-person-policy.mjs';
import { createPlayerColorSender, readStoredPlayerColor, wornAppearance } from './player-color.mjs';
import { createInventory, MASK_SHOT, methodOfDeath } from './kino-weapon.mjs';
import { matchNet } from './match-net.mjs';
import { presentCamera } from './third-person.mjs';
import { createPlayerGunDrops } from './gun-drops.mjs';
import { applyCarryLook, createGunDropView } from './gun-drop-view.mjs';
import { bindGunAudio, cueStep } from './gun-audio.mjs';
import { cueCityGunshot as cueGunshot, cueCityReload as cueReload } from './cc0-gun-sfx.mjs';
import { cueCityStrike } from './cc0-impact-sfx.mjs';
import { noteFootstep } from './feel-audio.mjs';
import { createDamageFeedback } from './damage-feedback.mjs';
import { damageIndicatorAngle } from './survival-world.mjs';
import { ladderVolumesFromSession, withLadderVolumes } from './map-ladders.mjs';
import { createDebugFire } from './debug-fire.mjs';
import { createRigLibrary, loadKinoWeaponStats, START_WEAPON } from './kino-adapter.mjs';
import { createKinoEffects } from './kino-effects.mjs';
import { createKinoEconomy } from './kino-economy.mjs';
import { createBarriers } from './kino-barriers.mjs';
import { createMysteryBox } from './kino-box.mjs';
import { loadKinoMap, createOffhand, zombieWeaponEquippable } from './kino-buyables.mjs';
import { chestPieceOffsets, placeChest, loadPropBundles } from './mp-box.mjs';
import { loadDirectorActors } from './director-actors.mjs';
import { createAsylumDoors } from './asylum-doors.mjs';
import { createKinoPower, createPackAPunch } from './kino-pap.mjs';
import { createWallBuys } from './kino-buyables.mjs';
import { createHudEventState } from './kino-hud-events.mjs';
import { createEndScreen } from './kino-end-screen.mjs';
import { postGamePlayers } from './lineup-cosmetics.mjs';
import { createMatchRecorder } from './match-results.mjs';
import { createCombatFeedback } from './combat-feedback.mjs';
import { createWeaponMovement } from './weapon-movement.mjs';
import { createWiimoteDriver } from './wiimote-hid.mjs';
import { showLoadingScreen } from '../wii-loading.mjs';
import { AI_HOOK_VERSION, loadAIModule, validateAIInstance } from './ai-hooks.mjs';
import { weaponDisplayName } from './armory-catalog.mjs';
import { createWeaponProjectiles } from './weapon-projectiles.mjs';
import { radiusDamageAt } from './kino-throwables.mjs';
import { createKinoAudio } from './kino-audio.mjs';
import { KINO_SOUND_EVENTS as SND, POWERUP_ANNOUNCERS, enemySound } from './kino-sound-events.mjs';
import { cueSoundSession } from './cue-sounds.mjs';
import { roundMarkup } from './round-ticker.mjs';
import { viewmodelFov, viewmodelConsolePresentation } from './viewmodel-framing.mjs';
import { createPillRun } from './zombie-pills.mjs';
import { createPillDispenser } from './pill-dispenser.mjs';
import {loadNativeMpSession} from '../runtime/native-mp-session.mjs';
import {loadNuketownZombies,fitNuketownStations,NUKETOWN_ZOMBIES,NUKETOWN_ZOMBIES_STAGE,remixPowerupVisual} from './nuketown-zombies.mjs';
import {placeNativeStaticModels,placeNativeSkybox} from './native-scene-props.mjs';
import {isLooseProp,createLooseProps} from './physics-props.mjs';
import {createPerks,PERKS,PERK_RELOAD_MULTIPLIER,PERK_RATE_MULTIPLIER} from './kino-perks.mjs';
import {createPerkBottleView,PERK_BOTTLES,perkDrinkPacket} from './perk-bottle-view.mjs';
import {sharedBoxMap} from './shared-weapons.mjs';

export const ASYLUM_MAP_ID = 'zm_asylum';
export const ASYLUM_LEVEL = 'mp_asylum';
export const ASYLUM_PREVIEW_STAGE = Object.freeze({ id: 'asylum-zombies-preview', label: 'Asylum preview', summary: 'original World at War Wii map and collision with the Kino zombie rules, zombies, boards, doors and box',
  deferred: Object.freeze(['combatLoop', 'originalActorsRendered', 'verifiedPlayableMap']) });
// Map-zone props drawn for the zombies systems (Wii models resident in mp_asylum / code_post_gfx_mp).
export const ASYLUM_PROPS = Object.freeze({ board: 'fx_wood_splinter01', door: 'anim_berlin_asylum_iron_gate' });
export const ASYLUM_START_POINTS = 500; // zombie_score_start_1p (Kino mp/zombiemode.csv)
const PLAYER_MINS = [-15, -15, 0], PLAYER_MAXS = [15, 15, 70];

async function importVerifiedModule(bytes) { const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' })); try { return (await import(url)).default; } finally { URL.revokeObjectURL(url); } }
async function loadAsylumData(fetcher = fetch) {
  const json = async name => { const r = await fetcher(`/build/ai-asylum-${name}.json`, { cache: 'no-store' }); if (!r.ok) throw new Error('Asylum zombies data is not built. Run node tools/ai-build-asylum-zombies.mjs.'); return r.json(); };
  const [paths, sources, blockers, map] = await Promise.all(['paths', 'sources', 'blockers', 'map'].map(json));
  if (sources.level !== ASYLUM_LEVEL || !Array.isArray(map.windows) || !Array.isArray(sources.doors) || !paths.nodes?.length) throw new Error('Invalid Asylum zombies data.');
  return { paths, sources, blockers, map };
}
function hudMarkup(stage=ASYLUM_PREVIEW_STAGE,title='Asylum') {
  return `<div class="kino-hud" aria-live="off">
    <div class="kino-crosshair" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <div class="kino-round" data-round hidden></div>
    <div class="kino-pill" data-pill hidden></div>
    <div class="kino-perks" data-perks></div>
    <div class="kino-points"><small>POINTS</small><b data-points>0</b></div>
    <div class="kino-ammo"><b data-clip>0</b><span>|</span><em data-stock>0</em><small data-weapon>M1911</small></div>
    <div class="kino-hint" data-hint hidden></div>
    <div class="kino-banner" data-banner hidden><span data-banner-text></span></div>
    <div class="mp-hurt" data-hurt></div>
    <div class="kino-stage" data-stage>${stage.label} · ${title}</div>
    <div class="kino-capture" data-capture hidden><b>Click to play</b><span>WASD move · Mouse aim / fire · R reload · E use (hold to rebuild) · F flashlight · Q switch · G drop gun · V melee · Space jump / mantle · Ctrl crouch · Sprint + Ctrl slide · Z prone · Sprint + Z dive · Shift sprint · Esc pause</span>
      <span>Wii Remote: Nunchuk stick move · Point to aim and turn · B fire · Z aim · A use (hold to rebuild) · C jump, hold crouch · − reload · Shake melee · D-pad switch · 1+2 drop gun · + pause</span>
      <span class="kino-wii"><button type="button" data-wii-connect>Connect Wii Remote</button><label><input type="checkbox" data-pointer-mode> Pointer aim (DolphinBar)</label><em data-wii-status></em></span></div>
  </div>`;
}

export function createAsylumAdapter({pillApi=null,remix=null}={}) {
  const nuketown=remix==='nuketown',stage=nuketown?NUKETOWN_ZOMBIES_STAGE:ASYLUM_PREVIEW_STAGE,title=nuketown?NUKETOWN_ZOMBIES.name:'Asylum',mapId=nuketown?NUKETOWN_ZOMBIES.mapId:ASYLUM_MAP_ID;
  let session, nativeMovement, pmove, inventory, renderer, rigs, hud, hitFeedback, THREE, stats, clip, actorService = null, ai = null, loading = null, loadingFraction = 0, playerGuns = null, gunView = null, gunRevision = -1;
  let economy, offhand, barriers, doors, box, data, effects, feedback, recorder, finishResult = () => null, endScreen = null, spawn = null, inputRef = null;
  let disposed = false, gameOver = false, shown = null, shownWeapon = null, presenting = null, started = false, lastCamera = null, lastRender = null, lastHudKey = '', round = 0, useHeld = 0, focus = null;
  let props = null, looseProps = null, notice = '', noticeUntil = 0, projectiles=null,audio=null,pillRun=null,pillDispenser=null,viewAds=0;
  const guns = bindGunAudio();
  let operatorBody=null, localPlayer=null, localLook=null, matchConfig=null, colors=createPlayerColorSender(null, readStoredPlayerColor(globalThis.localStorage));
  let perks=null,bottleView=null,powerSwitch=null,pap=null,barrierStates=null;
  const player = { health: 100, maxHealth: 100, downed: false, lastDamage: -Infinity, t: 0 };
  const flags = new Set(), interactables = [], pendingActorHits = [], hudEvents = createHudEventState(), weaponMovement = createWeaponMovement(), debugFire = createDebugFire();
  const listeners = new Map(), on = (event, fn) => { if (!listeners.has(event)) listeners.set(event, []); listeners.get(event).push(fn); };
  const fire = (event, payload) => { for (const fn of listeners.get(event) ?? []) try { fn(payload); } catch (error) { console.error(error); } };
  const setLoading = (text, fraction = null) => { if (fraction !== null) loadingFraction = fraction; loading?.progress(loadingFraction, text); };
  const ctx = () => ({ inventory, economy, offhand });
  const NOTICES = { no_money: 'Not enough points', ammo_full: 'Ammo is full', unavailable: 'Not available in this build yet', need_power: 'You must turn on the power first!', cannot_upgrade: 'This weapon cannot be upgraded', bottle_loading: 'Perk bottle is loading. Try again in a moment.' };
  // World, gate slabs and the actor hit boxes.
  const worldTrace = request => doors ? doors.trace(request, clip.trace(request)) : clip.trace(request);
  function shotTrace(request) {
    const w = worldTrace(request);
    if (request.mask !== MASK_SHOT || request.skipActors) return w;
    const h = actorService?.hitTest(request.start, request.end) ?? null;
    return h && h.fraction < w.fraction ? { ...w, fraction: h.fraction, normal: [0, 0, 1], contents: 0, surfaceFlags: 0, startSolid: false, allSolid: false, actor: h } : w;
  }
  function damagePlayer(amount, info = {}) {
    if (player.downed || gameOver) return { health: player.health, downed: player.downed };
    if (pillRun?.explosiveImmune && /SPLASH|GRENADE|PROJECTILE/.test(String(info.mod ?? ''))) return { health: player.health, downed: false, immune: true };
    amount*=pillRun?.damageScale??1;
    player.health = Math.max(0, player.health - Math.max(0, Number(amount) || 0)); player.lastDamage = player.t;
    if(info.mod==='MOD_MELEE')audio?.play(enemySound(String(info.attacker??'').split(':')[0],'attack'),{position:info.point,minInterval:.3});
    fire('player_damage', { amount, health: player.health, ...info });
    const angle = damageIndicatorAngle(pmove.getState().position, (lastCamera?.yaw ?? 0) * 180 / Math.PI, { point: info.point ?? null, direction: info.direction ?? null });
    hitFeedback?.hit({ amount, health: player.health, maxHealth: player.maxHealth, angle });
    if (player.health <= 0) { player.downed = true; recorder?.down();bottleView?.cancel();const result=perks?.playerDowned(ctx())??{selfRevive:false};fire('player_downed',result);try { ai?.onPlayerDowned(result); } catch (error) { console.error(error); } }
    return { health: player.health, downed: player.downed };
  }
  function onAIEvent(event, payload = {}) {
    if(event==='player_revived'){player.downed=false;player.health=player.maxHealth;player.lastDamage=player.t;}
    hudEvents.handle(event, payload);
    if (event === 'round_end') { recorder?.round(payload.round); pillRun?.trigger('round_end', payload); }
    if (event === 'round_start') {barriers?.resetRound();audio?.play(payload.dogs?SND.dogRoundStart:SND.roundStart,{maxDelay:5});playerGuns?.onRoundStart();}
    if (event === 'round_end') audio?.play(SND.roundOver,{maxDelay:5});
    if(event==='powerup')audio?.play(POWERUP_ANNOUNCERS[payload.name],{maxDelay:5});
    if(event==='enemy_death')audio?.play(enemySound(payload.kind,'death'),{position:payload.origin,maxDelay:1});
    if(event==='dog_explode'){effects?.explosion(payload.origin);audio?.play(SND.hellhoundExplode,{position:payload.origin,maxDelay:2});}
    if(event==='dog_spawn')audio?.play(SND.hellhoundSpawn,{position:payload.origin,maxDelay:2});
    if(event==='quad_explode'){effects?.gas(payload.origin,payload.gasRadius,payload.gasTime);audio?.play(SND.quadExplode,{position:payload.origin,maxDelay:2});}
    if (event === 'round_start' || event === 'round_end') { round = payload.round ?? round; const el = hud?.querySelector('[data-round]'); if (el) { el.hidden = !round; el.innerHTML=roundMarkup(round);el.dataset.phase=event; } }
    if (event === 'game_over') { playerGuns?.onDeath(); showGameOver(payload.round ?? round); }
  }
  function showGameOver(reached) {
    if (gameOver) return; gameOver = true; useHeld = 0;
    const parent = hud?.parentElement, canvasEl = parent?.querySelector('canvas'); if (!parent) return;
    try { if (parent.ownerDocument.pointerLockElement) parent.ownerDocument.exitPointerLock(); } catch {}
    hud.querySelector('[data-capture]')?.setAttribute('hidden', '');
    const result = recorder?.finish({ reached }), receipt = result ? finishResult(result) : null;
    parent.classList.add('is-ended');
    const you = localPlayer ?? {};
    endScreen = createEndScreen(parent, { round: reached, result, receipt, players: postGamePlayers([{ id: 'local', name: you.name, clan: you.clan, nameStyle: you.nameStyle, appearance: you.appearance }]), stage: { renderer, origin: spawn.origin, angles: spawn.angles, trace: r => clip.trace(r) }, restart: 'solo',
      onAction: action => (canvasEl ?? parent).dispatchEvent(new CustomEvent('codcity:match-exit', { bubbles: true, detail: { action } })) });
  }
  function updateFocus(position, eyeHeight, camera) {
    focus = null; if (!camera?.forward) return; let best = Infinity;
    const eye = [position[0], position[1], position[2] + eyeHeight];
    for (const item of interactables) {
      if (item.enabled && !item.enabled(ctx())) continue;
      const d = Math.hypot(...item.origin.map((n, i) => n - eye[i])); if (d > (item.radius ?? 96) || d >= best) continue;
      const to = item.origin.map((n, i) => (n - eye[i]) / (d || 1)); if (to[0] * camera.forward[0] + to[1] * camera.forward[1] + to[2] * camera.forward[2] < (item.minFacing ?? .55)) continue;
      best = d; focus = item;
    }
  }
  const presentWeapon = async name => {
    if (presenting === name) return; presenting = name;
    let entry; try { entry = await rigs.load(name); } catch (error) { console.error(error); presenting = null; return; }
    if (presenting === name) presenting = null;
    if (disposed || inventory.current?.name !== name) return;
    shown = entry; shownWeapon = name; renderer.setViewmodel(entry.rig.root);
    if (inventory.current?.name === name) applyCarryLook(entry.rig.root, inventory.current.cosmetic);
    entry.viewmodel.play(entry.viewmodel.supports('pullout') ? 'pullout' : 'idle', stats[name]?.raiseTime > 0 ? { duration: stats[name].raiseTime / 1000 } : {});
  };
  const movement = {
    step(packet, dt) {
      if (gameOver) return { ...pmove.getState(), ...inventory.state, fireAccepted: false };
      if (player.downed) packet = { ...packet, fire: false, moveX: 0, moveY: 0, wishMagnitude: 0, jumpRequested: false, pressed: {} };
      packet = debugFire.packet(packet);
      pillRun?.step(dt);if(packet.pressed?.usePill&&!player.downed&&pmove.getState().dive==='none'&&['ready','firing'].includes(inventory.state.phase))pillRun?.use();
      if(pillRun?.busy)packet={...packet,fire:false,reload:false,melee:false,switchWeapon:false,ads:false,sprint:false,diveRequested:false,pressed:{...packet.pressed,fire:false,reload:false,melee:false,switchWeapon:false}};
      if(inventory.drinking)packet=perkDrinkPacket(packet,pmove.getState());
      inventory.setPerkScales({reload:(perks?.has('specialty_fastreload')?PERK_RELOAD_MULTIPLIER:1)*(pillRun?.reloadScale??1),rate:perks?.has('specialty_rof')?PERK_RATE_MULTIPLIER:1,switchSpeed:pillRun?.state.active==='armamental-accomplishment'?.65:1,meleeSpeed:pillRun?.state.active==='armamental-accomplishment'?.65:1,meleeDamage:pillRun?.meleeScale??1,unlimitedAmmo:pillRun?.unlimitedAmmo,fireWhileSprint:pillRun?.fireWhileSprint,stockFire:pillRun?.stockFire});
      const p = pmove.step(packet, dt), w = inventory.step(packet, dt, p); debugFire.settle(w);
      if (w.reloadAccepted) { const weapon = inventory.current?.name, empty = !!w.empty, sounds = stats[weapon]?.sounds; cueReload({ retailAudio: audio, alias: empty ? sounds?.reloadEmptySoundPlayer : sounds?.reloadSoundPlayer, gunAudio: guns.get(), weapon, empty }); }
      perks?.step(dt,{inventory,economy,player:p});
      try { looseProps?.step(dt, [{ position: p.position }]); } catch (error) { console.error(error); }
      const motion=weaponMovement.step(packet, { ...p, ...w }, inventory.current?.stats, dt);viewAds=motion.adsBlend;renderer?.setViewmodelMotion(motion);
      if (motion.ladderStep || motion.footstep) { cueStep({ retailAudio: audio, alias: motion.sprint ? SND.gearSprint : SND.gearRun, gunAudio: guns.get(), kind: motion.ladderStep ? 'ladder' : 'foot', sprint: !!motion.sprint }); noteFootstep({ trace: worldTrace, position: p.position, sprint: !!motion.sprint, ladder: !!motion.ladderStep }); }
      projectiles?.step(dt);
      recorder?.tick(dt); player.t += dt;
      if (!player.downed && player.health < player.maxHealth && player.t - player.lastDamage > 2.5) player.health = player.maxHealth; // Kino regen (kino-adapter stepHealth)
      useHeld = packet.use ? useHeld + dt : 0;
      box?.step(dt, ctx());
      powerSwitch?.step(dt); pap?.step(dt);
      barriers?.step(dt, { player: p, holdingUse: useHeld > .25, economy, speedCola: !!perks?.has('specialty_fastreload') });
      if (nuketown && barriers) {
        const now = barriers.windows.map(w => w.chunks.map(c => c.state));
        if (barrierStates) now.forEach((states, wi) => states.forEach((s, ci) => { if (s !== barrierStates[wi][ci] && (s === 'mid_repair' || s === 'mid_tear')) audio?.play(s === 'mid_repair' ? SND.boardRepair : SND.boardBreak, { position: barriers.windows[wi].chunks[ci].origin, minInterval: .08 }); }));
        barrierStates = now;
      }
      for (const hit of pendingActorHits.splice(0)) {
        if (!ai) continue;
        try { const r = ai.damageActor(hit.actor.actorId, { amount: hit.damage, weapon: hit.weapon, hitLocation: hit.actor.hitLocation, bone: hit.actor.bone, point: hit.point, distance: hit.distance, mod: hit.mod ?? methodOfDeath(stats[hit.weapon]) }); feedback?.hit(r?.killed, hit.actor.hitLocation); if (r?.killed) recorder?.kill(hit.actor); } catch (error) { console.error(error); }
      }
      if (ai) try { ai.step(dt); } catch (error) { console.error(error); }
      return { ...p, ...w };
    },
    getState() { const p = pmove.getState(), w = inventory.state; return { ...p, empty: w.empty, adsAllowed: w.phase === 'ready' || w.phase === 'firing' }; },
    cameraTrace(request) { return worldTrace(request); },
    resetInput() { pmove?.resetInput(); },
  };

  return {
    id: stage.id, previewStage: stage,
    capabilities: { originalWorldRendered: true, materialsBound: true, animatedViewmodel: true, playerCollision: true, combatLoop: false, originalActorsRendered: false, networked: false, playlists: [], campaignTriggers: false },
    movement,
    viewPolicy() { return viewPolicyForMatch(matchConfig ?? { mode: 'zombies' }); },
    async initialize(config, slice, { canvas, preview = false, test = {}, onResult = () => null } = {}) {
      matchConfig = config ?? null;
      localLook = config.player;
      if (config.mode !== 'zombies' || config.mapId !== mapId || config.source !== (nuketown?'SC7E52':'RVYE52')) throw new Error('This adapter does not run the selected Zombies map.');
      localPlayer = config.player ?? null;
      finishResult = onResult; recorder = createMatchRecorder({ mode: 'zombies', map: title, assisted: test.unlimitedPoints === true });
      if (typeof document !== 'undefined' && !document.querySelector('link[data-kino-hud]')) { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./kino-hud.css', import.meta.url).href; link.dataset.kinoHud = ''; document.head.append(link); }
      if (canvas?.parentElement) { canvas.parentElement.insertAdjacentHTML('beforeend', hudMarkup(stage,title)); hud = canvas.parentElement.querySelector('.kino-hud'); hitFeedback = createDamageFeedback(hud); }
      if (typeof document !== 'undefined') loading = showLoadingScreen({ title, mode: 'ZOMBiES · ' + stage.label });
      setLoading('Verifying original map files… (the original Wii database code runs in this tab and may pause briefly)', .02);
      THREE = await import('../vendor/three/three.module.js');
      const [t4mp, mp] = await Promise.all([nuketown?'/api/native-mp':'/api/native-t4mp', '/api/native-mp'].map(async route => {
        const r=await fetch(route,{cache:'no-store'});
        if(!r.ok){const data=await r.json().catch(()=>null);throw new Error(typeof data?.error==='string'?data.error.slice(0,240):`The verified manifest ${route} is unavailable.`);}
        return r.json();
      }));
      [stats, data] = await Promise.all([loadKinoWeaponStats(), nuketown?loadNuketownZombies():loadAsylumData()]);
      const onProgress=p=>setLoading(`${title}: ${p.stage}${p.total ? ` ${p.completed + 1}/${p.total}` : ''}…`,p.stage==='zone'?.05+.4*p.completed/p.total:p.stage==='world-stream'?.5+.25*p.completed/p.total:null);
      session = nuketown?await loadNativeMpSession(mp,'mp_nuked',{onProgress}):await loadNativeT4Session(t4mp,ASYLUM_LEVEL,{kind:'multiplayer',onProgress});
      if (disposed) throw new Error('Match cancelled.');
      const world = await session.loadWorld(), entities = await session.loadEntities();
      setLoading('Starting original movement routines…', .8);
      const [moduleBytes, wasmBinary, movementRel, dol] = await Promise.all([verifiedNativeBytes(mp.movement.module), verifiedNativeBytes(mp.movement.wasm), verifiedNativeBytes(mp.movement.rel), verifiedNativeBytes(mp.executable.dol)]);
      const factory = await importVerifiedModule(moduleBytes), runtime = await factory({ wasmBinary, locateFile: () => mp.movement.wasm.route });
      nativeMovement = createNativeMovement(runtime, dol, movementRel);
      clip = createEntityCollision({ traceWorld: r => session.trace(r), traceModel: r => session.traceModel(r), brushModels: world.brushModels, anglesToAxis });
      if(nuketown)fitNuketownStations(data,r=>clip.trace(r));
      const startBox = data.sources.box.find(b => b.start) ?? data.sources.box[0];
      spawn = data.spawn??{ origin: startBox.origin.slice(), angles: [0, startBox.angles?.[1] ?? 0, 0] };
      economy = createKinoEconomy({ start: ASYLUM_START_POINTS, unlimited: preview === true && test?.unlimitedPoints === true });
      offhand = createOffhand(stats);
      projectiles=createWeaponProjectiles({trace:shotTrace,onMove:p=>effects?.energy(p.start,p.end,/upgraded/.test(p.weapon)),onImpact:p=>{
        effects?.energyImpact(p.origin,/upgraded/.test(p.weapon));if(p.actor)pendingActorHits.push({actor:p.actor,point:p.origin,damage:p.stats.damage,weapon:p.weapon,mod:'MOD_PROJECTILE'});
        const origin=p.origin.map((n,i)=>n+p.normal[i]*2);
        const self=pmove.getState(),centre=[self.position[0],self.position[1],self.position[2]+self.eyeHeight*.5],selfDamage=radiusDamageAt(Math.hypot(...centre.map((n,i)=>n-origin[i])),{radius:p.stats.explosionRadius,inner:p.stats.playerDamage??30,outer:0});
        if(selfDamage){const t=worldTrace({start:origin,end:centre,mask:MASK_SHOT});if(!t.startSolid&&t.fraction>=.99)damagePlayer(selfDamage,{weapon:p.weapon,mod:'MOD_PROJECTILE_SPLASH'});}
        for(const a of ai?.state.actors??[]){if(a.state==='dead')continue;const target=[a.pos[0],a.pos[1],a.pos[2]+30],amount=radiusDamageAt(Math.hypot(...target.map((n,i)=>n-origin[i])),{radius:p.stats.explosionRadius,inner:p.stats.explosionInnerDamage,outer:p.stats.explosionOuterDamage});if(!amount)continue;const t=worldTrace({start:origin,end:target,mask:MASK_SHOT});if(!t.startSolid&&t.fraction>=.99)pendingActorHits.push({actor:{actorId:a.handle??a.id,hitLocation:'torso_upper'},point:origin,damage:amount,weapon:p.weapon,mod:'MOD_PROJECTILE_SPLASH'});}
      }});
      inventory = createInventory({ stats, trace: shotTrace,onProjectile:p=>projectiles.launch(p), onShot: shot => { debugFire.shot(shot); renderer?.muzzleFlash(shot.weapon, shot); fire('player_fire', { origin: shot.origin, dir: shot.dir, weapon: shot.weapon }); const s = stats[shot.weapon]?.sounds; cueGunshot({ retailAudio: audio, alias: s?.fireSoundPlayer ?? s?.fireSound, gunAudio: guns.get(), weapon: shot.weapon, local: true }); }, meleeWeapon: stats.knife_zm ? 'knife_zm' : null });
      setLoading('Loading weapons…', .84);
      rigs = createRigLibrary(THREE, config.player?.appearance, { session, stats });
      inventory.give(START_WEAPON);
      const first = await rigs.load(START_WEAPON);
      setLoading('Building original map renderer…', .88);
      renderer = createKinoRenderer(THREE, canvas, { world, worldspawn: entities.worldspawn, viewmodel: first.rig });
      playerGuns = createPlayerGunDrops({ mode: 'zombies', trace: worldTrace, inventory, pose: () => { const p = pmove.getState(); return { position: p.position, yaw: lastCamera?.yaw ?? 0, pitch: lastCamera?.pitch ?? 0, eyeHeight: p.eyeHeight, alive: !gameOver, downed: !!player.downed }; } });
      gunView = createGunDropView({ THREE, scene: renderer.scene, trace: worldTrace, loadGun: async drop => {
        const entry = await rigs.load(stats[drop.weapon]?.rig ?? drop.weapon, { finish: drop.finish && drop.finish !== 'standard' ? drop.finish : null, world: true });
        return { root: entry.rig.root, dispose: () => entry.dispose() };
      } });
      if(nuketown){placeNativeSkybox({renderer,session,worldspawn:entities.worldspawn});const statics=await placeNativeStaticModels({renderer,session,world,loose:isLooseProp});looseProps=createLooseProps({trace:worldTrace,placements:statics.loose??[]});}
      operatorBody=mountLocalOperator({THREE,scene:renderer.scene,canvas,appearance:config.player.appearance,groundTrace:worldTrace,onEmoteState:hidden=>renderer.setWeaponHidden(hidden)});
      effects = createKinoEffects({ THREE, scene: renderer.scene });
      const cues=await fetch('/build/kino-audio-cues.json').then(r=>r.ok?r.json():null).catch(()=>null);
      audio=createKinoAudio({session:cueSoundSession(cues)});audio?.warm(Object.values(SND));
      if(nuketown){
        powerSwitch=data.map.power?.origin?createKinoPower(data.map):{on:true,packAPunchOn:true,perkOn:()=>true,step(){},onPower(){},handleRoll:()=>0,interactable:null};
        if(powerSwitch.interactable){interactables.push(powerSwitch.interactable);powerSwitch.onPower(()=>fire('power_on',{}));}
        bottleView=createPerkBottleView({library:rigs,sound:alias=>audio?.play(alias)});await Promise.all(PERK_BOTTLES.map(id=>bottleView.warm(id)));
        perks=createPerks({map:data.map,stats,power:powerSwitch,player,bottleReady:id=>bottleView.ready(id)});interactables.push(...perks.interactables);
      }
      pillRun=createPillRun({api:pillApi,ammo:()=>inventory.maxAmmo(),boards:()=>barriers?.repairAll({origin:pmove.getState().position}),heal:()=>{player.health=player.maxHealth;},points:n=>economy.setPillScalar(n),consume:p=>{recorder?.activity('pillsPopped');audio?.pillSwallow();onAIEvent('notice',{text:p.name});},notice:text=>onAIEvent('notice',{text}),canSwallow:()=>!gameOver&&!player.downed,onEffect:(kind,payload={})=>{const origin=pmove?.getState?.().position?.slice?.()??spawn?.origin??[0,0,0];if(kind==='powerup')ai?.spawnPowerup?.(payload.name,origin);else if(kind==='activate'&&payload.pill?.effect?.slowEnemies)ai?.setPillControl?.({slowSeconds:payload.pill.effect.seconds??0});else if(kind==='reserveAmmo')inventory.addReserve(payload.amount);else if(kind==='crawl')ai?.makeCrawlers?.(origin);else if(kind==='freeze')ai?.setPillControl?.({freezeSeconds:payload.pill?.effect?.seconds??0});else if(kind==='allPerks')perks?.grantAll?.();else if(kind==='randomPerk')perks?.grantRandom?.();else if(kind==='teleport')try{pmove.teleport(spawn?.origin??origin);}catch{}}});
      const ladders = nuketown ? ladderVolumesFromSession({ map: 'mp_nuked', entities: entities.entities, staticModels: world.staticModels, brushModels: world.brushModels, database: session.database }) : { volumes: [] };
      if (nuketown) console.info(`mp_nuked ladders: ${ladders.volumes.length} ${ladders.source} volumes (clip SURF_LADDER still climbs)`);
      pmove = createKinoPmove({ trace: withLadderVolumes(worldTrace, ladders.volumes), accelerate: input => nativeMovement.accelerate(input), clipVelocity: (v, n) => nativeMovement.clipVelocity(v, n), spawn,
        weaponSpeedScale: ads => { const s = inventory.current?.stats; if (!s) return 1; return (ads && s.adsMoveSpeedScale > 0 ? s.adsMoveSpeedScale : s.moveSpeedScale > 0 ? s.moveSpeedScale : 1) * (ads ? pillRun?.adsScale ?? 1 : 1); } });
      shown = first; shownWeapon = START_WEAPON;
      // Zombies systems: windows, doors, box.
      setLoading('Placing boards, doors and the Mystery Box…', .92);
      barriers = createBarriers({ windows: data.map.windows, trace: r => clip.trace(r), round: () => Math.max(1, round) });
      doors = createAsylumDoors({ doors: data.sources.doors, blockers: data.blockers, nodes: data.paths.nodes, flags, onOpen: d => { fire('door_open', { target: d.zone, flags: [d.flag] }); fire('zone_flag', { flag: d.flag }); } });
      interactables.push(...doors.interactables);
      const kinoMap = sharedBoxMap(await loadKinoMap(),stats), template = kinoMap.chests.find(c => c.name.includes('start_chest')) ?? kinoMap.chests[0], offsets = chestPieceOffsets(template);
      const chests = data.sources.box.map((b, i) => ({ ...placeChest(b.start ? 'start_chest' : `asylum_chest${i}`, b.origin, b.angles?.[1] ?? 0, offsets, template.cost ?? 950), startExclude: !b.start }));
      const displayName = n => weaponDisplayName({ id: n }) ?? n;
      const equippable = n => n === 'bowie_knife_zm' && !!stats[n] || zombieWeaponEquippable(stats, n);
      box = createMysteryBox({ map: { weapons: kinoMap.weapons, chests, box: { ...kinoMap.box, randomStart: false } }, equippable, displayName });
      interactables.push(...box.interactables);
      if (nuketown && data.map.wallBuys?.length) {
        const buys = data.map.wallBuys.map(b => { const info = kinoMap.weapons[b.weapon]; return { ...b, cost: info?.cost ?? b.cost, ammoCost: info?.ammoCost ?? b.ammoCost }; });
        interactables.push(...createWallBuys({ weapons: kinoMap.weapons, wallBuys: buys }, { displayName, equippable }));
      }
      if (nuketown && data.map.packAPunch) { pap = createPackAPunch({ map: { weapons: kinoMap.weapons, packAPunch: data.map.packAPunch }, stats, power: powerSwitch, equippable, displayName }); interactables.push(pap.interactable); }
      props = await placeProps();
      pillDispenser=createPillDispenser({THREE,scene:renderer.scene,spawn,trace:worldTrace,run:pillRun,collision:clip});if(pillDispenser)interactables.push(pillDispenser.interactable);
      // Zombies AI on the zm_asylum data (Kino rules); zombies wear the cross-map Kino bundle.
      setLoading('Waking the dead…', .96);
      try {
        actorService = await loadDirectorActors({ THREE, scene: renderer.scene, makeTexture: renderer.makeTexture, materialPresentation: renderer.materialPresentation, eyeTracers: true });
        const mod = await loadAIModule('zombies');
        if (!mod?.createAI) throw new Error('The zombie AI module is unavailable.');
        if (mod?.createAI) {
          const kinoData = await mod.loadAIData();
          const aiWorld = {
            version: AI_HOOK_VERSION, mode: 'zombies', mapId, THREE, scene: renderer.scene, makeTexture: renderer.makeTexture, actors: actorService, session,
            trace: worldTrace, traceWorld: r => session.trace(r), map: data.map, paths: data.paths, entities: entities.entities,
            aiData: { sources: data.sources, blockers: data.blockers, motion: kinoData.motion, dogMotion: kinoData.dogMotion, quadMotion: null },
            barriers: { windows: barriers.windows, tear: (index, count) => barriers.tear(index, count), repairAll: (options = {}) => barriers.repairAll({ origin: options.origin ?? pmove.getState().position, onDone: options.onDone }) },
            inventory: { maxAmmo: () => [...inventory.maxAmmo(), ...offhand.maxAmmo()] },
            box: { get moves() { return box.moves; }, fireSale: seconds => box.fireSale(seconds), get fireSaleActive() { return box.fireSaleActive; } },
            zoneFlags: () => flags, power: { get on() { return nuketown ? !!powerSwitch?.on : false; } },...(nuketown?{powerupVisual:p=>remixPowerupVisual(THREE,p)}:{}),
            player: { state: () => { const s = pmove.getState(); return { position: s.position, eyeHeight: s.eyeHeight, stance: s.stance, velocity: s.velocity, health: player.health, maxHealth: player.maxHealth, downed: player.downed }; }, damage: damagePlayer },
            perks: perks??{ has: () => false, playerDowned: () => ({ selfRevive: false }) },
            economy: { add: (points, reason) => economy.add(points, reason), get points() { return economy.points; } },
            on, emit: onAIEvent, random: Math.random,
          };
          ai = validateAIInstance(await mod.createAI(aiWorld));
        }
      } catch (error) { throw new Error(`${title} could not start. Please retry the match.`, { cause:error }); }
      loading?.progress(1, 'Ready'); loading?.done(); loading = null;
      feedback = createCombatFeedback(hud);
      hud?.querySelector('[data-capture]')?.removeAttribute('hidden');
      this.report = { stage: stage.id, level:nuketown?'mp_nuked':ASYLUM_LEVEL, surfaces: world.surfaces.length, entities: entities.entityCount, windows: barriers.windows.length, doors: doors.doors.length, chests: chests.length, wallBuys: data.map.wallBuys?.length ?? 0, power: !!data.map.power, packAPunch: !!data.map.packAPunch, layout: data.sources.layout?.id ?? null, props: props?.count ?? 0, ai: !!ai, gameplayReady: false };
      if (typeof window !== 'undefined' && preview === true && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) window.__codCityAsylum = { report: this.report, fire: () => debugFire.fire(),
        state: () => ({ player: pmove.getState(), health: player.health,maxHealth:player.maxHealth,perks:perks?.owned??[],weapon:inventory.state,presented:shownWeapon,presenting,modelVisible:shown?.rig.root.visible, points: economy.points, round, flags: [...flags], doors: doors.state, barriers: barriers.state, box: box.state, power: powerSwitch ? { on: !!powerSwitch.on, packAPunchOn: !!powerSwitch.packAPunchOn } : null, ai: ai?.state ?? null, focus: focus?.label ?? null }),
        buyPerk:id=>perks?.interactables.find(p=>p.perk===id)?.use(ctx()),equip:id=>{if(!zombieWeaponEquippable(stats,id))return false;inventory.give(id);return true;},
        teleport: o => pmove.teleport(o), trace: r => worldTrace(r), tearBoards: (i, n = 6) => barriers.tear(i, n), openDoor: flag => doors.open(flag), ai: () => ai, session };
      const v = first.motion.pack.variant, s = stats[START_WEAPON];
      return { controllerSettings: { fixedStep: 1 / 60, maxSteps: 6, yaw: spawn.angles[1] * Math.PI / 180, pitch: 0, hipFov: 65, adsFov: v.adsZoomFov?.[0] || 65, adsInSeconds: (s.adsTransInTime || v.timingMs.adsIn) / 1000, adsOutSeconds: (s.adsTransOutTime || v.timingMs.adsOut) / 1000 }, players: [] };
    },
    step(command, dt, rules, frame) {
      if (gameOver) return;
      playerGuns?.step(command, dt);
      if (playerGuns && playerGuns.revision !== gunRevision) { gunRevision = playerGuns.revision; shownWeapon = null; }
      const bottle=inventory.bottle;
      if(bottle){const entry=bottleView?.step(bottle);shown=entry;shownWeapon=entry?.id??null;renderer.setViewmodel(entry?.rig.root??null);return;}
      bottleView?.step(null);
      const held = inventory.current?.name;
      if (!started) { started = true; shown?.viewmodel.play(shown.viewmodel.supports('first_raise') ? 'first_raise' : 'idle'); }
      if (!held) { if (shown) { renderer.setViewmodel(null); shown = null; shownWeapon = null; } }
      else if (inventory.state.phase === 'dropping') { if (shown?.viewmodel.supports('putaway') && shown.viewmodel.action !== 'putaway') shown.viewmodel.play('putaway', { duration: Math.max(.05, (inventory.current?.stats.dropTime || 300) / 1000) }); }
      else if (held !== shownWeapon) presentWeapon(held);
      else if (shown) shown.viewmodel.command(frame.viewmodel.command, frame.viewmodel.state);
      for (const hit of inventory.takeHits()) { cueCityStrike({ retailAudio: audio, gunAudio: guns.get(), weapon: hit.weapon, hit, sounds: stats?.[hit.weapon]?.sounds }); if (hit.actor) pendingActorHits.push(hit); else renderer.addImpact(hit); }
      const p = pmove.getState();
      updateFocus(p.position, p.eyeHeight, frame.camera);
      if (command?.pressed?.use && focus && !player.downed&&!pillRun?.busy) {
        const r = focus.use(ctx());
        if (r?.bought && r.kind === 'power') { audio?.play(SND.powerSwitch); audio?.play(SND.perksPowerOn); }
        else if (r?.bought && (r.kind === 'door' || r.kind === 'weapon' || r.kind === 'ammo' || r.kind === 'melee' || r.kind === 'perk')) audio?.play(SND.purchase);
        else if (r?.bought && r.kind === 'pap') audio?.play(SND.jinglePackAPunch);
        if (r && !r.bought && NOTICES[r.reason]) { notice = NOTICES[r.reason]; noticeUntil = player.t + 1.5; }
      }
      lastCamera = frame.camera;
    },
    render(frame) {
      if (!renderer) return;
      const now = performance.now(), dt = lastRender === null ? 0 : Math.min(.25, Math.max(0, (now - lastRender) / 1000)); lastRender = now;
      if (shown) shown.rig.applyPose(shown.viewmodel.update(dt).pose);
      if (ai) try { ai.render(dt); } catch (error) { console.error(error); }
      props?.update(); effects?.update(gameOver ? 0 : dt);
      operatorBody?.step(dt,{...pmove.getState(),appearance:wornAppearance(localLook?.appearance,colors.pc,{teams:false}),yaw:(frame.camera.yaw??0)*180/Math.PI,viewForward:frame.camera.forward,thirdPerson:!!frame.camera.showBody,weapon:inventory?.current?.name,paused:frame.viewmodel.command.active===false,ads:frame.viewmodel.command.ads,firing:frame.viewmodel.command.fire,perks:perks?.owned??[],out:gameOver,dead:!!gameOver});
      pillDispenser?.update();renderer.setPillPresentation(shown?.hands?.palm,pillRun?.animation??0,pillRun?.color);
      const cameraFrame={...frame.camera,viewmodelFov:viewmodelFov(shownWeapon,viewAds)};renderer.render(endScreen?.camera?.(cameraFrame, dt) ?? cameraFrame);
      audio?.listen(frame.camera.ear ?? frame.camera.position,frame.camera.forward); guns.listen(frame.camera.ear ?? frame.camera.position, frame.camera.forward);
      operatorBody?.step(dt,{...pmove.getState(),appearance:wornAppearance(localLook?.appearance,colors.pc,{teams:false}),yaw:(frame.camera.yaw??0)*180/Math.PI,viewForward:frame.camera.aimForward??frame.camera.forward,weapon:inventory?.current?.name,thirdPerson:frame.camera.thirdPerson===true&&frame.camera.thirdPersonAllowed===true,paused:frame.viewmodel.command.active===false,ads:frame.viewmodel.command.ads,firing:frame.viewmodel.command.fire,perks:perks?.owned??[],out:gameOver,dead:!!gameOver});
      pillDispenser?.update();renderer.setPillPresentation(shown?.hands?.palm,pillRun?.animation??0,pillRun?.color);
      const eyeFrame={...frame.camera,viewmodelFov:viewmodelFov(shownWeapon,viewAds)};
      const cameraFrame=endScreen?.camera?.(eyeFrame, dt) ?? presentCamera(eyeFrame, { trace: request => session?.trace?.(request) });
      renderer.render(cameraFrame);
      const ear=frame.camera.eye??frame.camera.position, earForward=frame.camera.aimForward??frame.camera.forward;
      audio?.listen(ear, earForward); guns.listen(ear, earForward);
      endScreen?.poll({ wii: inputRef?.wiimote?.state ?? null, pad: [...(navigator.getGamepads?.() ?? [])].find(p => p?.connected && p.mapping === 'standard') ?? null });
      const cross = hud?.querySelector('.kino-crosshair'), ptr = frame.camera.pointer;
      feedback?.render(ptr, inventory.state);
      if (cross) { cross.style.left = ptr ? `calc(50% + ${ptr.x * 50}%)` : ''; cross.style.top = ptr ? `calc(50% + ${ptr.y * 50}%)` : ''; }
      const v = hudEvents.view(), banner = v.banner?.text ?? '';
      const pillEl=hud?.querySelector('[data-pill]');if(pillEl){pillEl.textContent=pillRun?.label??'';pillEl.hidden=!pillEl.textContent;}
      const perkRow=hud?.querySelector('[data-perks]');if(perkRow){const ids=(perks?.owned??[]).join(',');if(perkRow.dataset.owned!==ids){perkRow.dataset.owned=ids;perkRow.replaceChildren(...(perks?.owned??[]).map(id=>{const tag=document.createElement('span');tag.textContent=PERKS[id].short;tag.title=PERKS[id].name;return tag;}));}}
      const hint = player.t < noticeUntil ? notice : focus ? focus.hint(ctx()) : playerGuns?.hint || barriers?.hint(pmove.getState()) || '';
      try { gunView?.sync(playerGuns?.snapshot() ?? [], frame.camera); } catch (error) { console.error(error); }
      const w = inventory.state, key = [w.weapon, w.clip, w.stock, economy?.points, hint, banner].join(':');
      if (hud && key !== lastHudKey) {
        lastHudKey = key;
        hud.querySelector('[data-clip]').textContent = w.clip; hud.querySelector('[data-stock]').textContent = w.stock;
        hud.querySelector('[data-weapon]').textContent = w.weapon ? weaponDisplayName({ id: w.weapon }) ?? w.weapon : '';
        hud.querySelector('[data-points]').textContent = economy.unlimited ? '∞' : economy.points;
        const h = hud.querySelector('[data-hint]'); h.hidden = !hint; h.textContent = hint;
        const b = hud.querySelector('[data-banner]'); b.hidden = !banner; b.querySelector('[data-banner-text]').textContent = banner;
      }
    },
    setCaptured(captured) { hud?.parentElement?.classList.toggle('is-captured', captured); hud?.querySelector('[data-capture]')?.toggleAttribute('hidden', captured || gameOver);if(captured)audio?.resume(); },
    setPlayerColor(hex) { colors.set(hex); },
    thirdPersonAllowed() {
      const link = matchNet();
      if (!link) return null;
      if (link.dedicated) return link.dedicated.snapshot?.thirdPersonAllowed === true;
      return link.thirdPersonAllowed === true;
    },
    applyConsole(values, flags) { renderer?.setPresentation?.(viewmodelConsolePresentation(values, flags)); },
    toggleFlashlight() { return operatorBody?.toggleFlashlight(); },
    attachInput(input) {
      inputRef = input;
      input.setAimGeometry(() => { const c = lastCamera ?? { fov: 65 }, el = hud?.parentElement?.querySelector('canvas'), aspect = el ? el.clientWidth / Math.max(1, el.clientHeight) : 16 / 9; return { hfov: 2 * Math.atan(Math.tan((c.fov ?? 65) * Math.PI / 360) / (4 / 3) * aspect) * 180 / Math.PI, aspect }; });
      const status = hud?.querySelector('[data-wii-status]'), button = hud?.querySelector('[data-wii-connect]'), toggle = hud?.querySelector('[data-pointer-mode]'), driver = createWiimoteDriver();
      if (button) {
        if (!driver.supported) { button.disabled = true; button.title = 'WebHID needs Chrome or Edge'; }
        button.addEventListener('click', async event => { event.stopPropagation(); try { if (await driver.connect()) { input.setWiimote(driver); status.textContent = 'Wii Remote connected'; } } catch (error) { status.textContent = error.message; } });
      }
      let pointerMode = false; try { pointerMode = localStorage.getItem('cod-city:pointer-mode') === '1'; } catch {}
      if (toggle) { toggle.checked = pointerMode; input.setPointerMode(pointerMode); toggle.addEventListener('click', event => event.stopPropagation()); toggle.addEventListener('change', () => { input.setPointerMode(toggle.checked); try { localStorage.setItem('cod-city:pointer-mode', toggle.checked ? '1' : '0'); } catch {} }); }
      this.wiimote = driver;
    },
    dispose() {
      if (disposed) return; disposed = true; loading?.done(); loading = null;
      playerGuns?.dispose(); gunView?.dispose();
      endScreen?.dispose();
      audio?.dispose();guns.dispose();bottleView?.dispose();operatorBody?.dispose();hitFeedback?.dispose();pillDispenser?.dispose();pillRun?.dispose();projectiles?.clear();
      try { ai?.dispose(); } catch (error) { console.error(error); }
      try { props?.dispose(); effects?.dispose(); actorService?.dispose(); } catch (error) { console.error(error); }
      try { renderer?.dispose(); } finally { try { rigs?.dispose(); } finally { try { nativeMovement?.dispose(); } finally { session?.dispose(); hud?.remove(); if (typeof window !== 'undefined') delete window.__codCityAsylum; } } }
    },
  };

  // Boards (one map-zone plank per chunk), gates across closed doorways, the Kino box models.
  async function placeProps() {
    const load = name => { try { return session.loadModel(name); } catch (error) { console.warn(`Asylum prop ${name} unavailable:`, error.message); return null; } };
    // Nuketown's BO1 session has no WaW plank or asylum gate. Those openings use code meshes.
    const board = !nuketown && barriers.windows.length ? load(ASYLUM_PROPS.board) : null, gate = !nuketown && doors.doors.length ? load(ASYLUM_PROPS.door) : null;
    const bundles = await loadPropBundles(THREE).catch(error => { console.error('Original box models are unavailable:', error); return null; });
    const codeSolid = (size, color, { feet = false, map = null } = {}) => {
      const geo = new THREE.BoxGeometry(size[0], size[1], size[2]); if (feet) geo.translate(0, 0, size[2] / 2);
      const mat = new THREE.MeshLambertMaterial({ color, map }); const mesh = new THREE.Mesh(geo, mat); mesh.matrixAutoUpdate = false; renderer.scene.add(mesh);
      return { group: mesh, setPose(origin, angles, visible = true) { mesh.visible = !!visible; if (!visible) return; const { forward: f, right: r, up: u } = anglesToAxis(angles); mesh.matrix.set(f[0], -r[0], u[0], origin[0], f[1], -r[1], u[1], origin[1], f[2], -r[2], u[2], origin[2], 0, 0, 0, 1); mesh.matrixWorldNeedsUpdate = true; }, remove() { renderer.scene.remove(mesh); geo.dispose(); mat.dispose(); map?.dispose(); } };
    };
    const chalkTexture = text => { const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 128; const ctx = canvas.getContext('2d'); ctx.fillStyle = '#161614'; ctx.fillRect(0, 0, 256, 128); ctx.strokeStyle = '#e7e0cc'; ctx.lineWidth = 6; ctx.strokeRect(10, 10, 236, 108); ctx.fillStyle = '#f3ecd4'; ctx.font = 'bold 42px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, 128, 68); const map = new THREE.CanvasTexture(canvas); map.needsUpdate = true; return map; };
    const boards = board ? barriers.windows.map(w => w.chunks.map(() => renderer.addProp(board))) : nuketown ? barriers.windows.map(w => w.chunks.map(() => codeSolid([56, 4, 6], 0x8a5a32))) : [];
    const gates = gate ? doors.doors.map(d => d.slabs.map(s => { const g = renderer.addProp(gate); g.setPose(s.origin, [0, s.yaw * 180 / Math.PI + 90, 0]); return g; })) : nuketown ? doors.doors.map(d => d.slabs.map(s => { const g = codeSolid([16, 112, 104], d.kind === 'debris' ? 0x6e655c : 0x31443c, { feet: true }); g.setPose(s.origin, [0, s.yaw * 180 / Math.PI, 0]); return g; })) : [];
    const chestViews = new Map();
    const place = (obj, origin, angles) => { if (!obj) return; const { forward: f, right: r, up: u } = anglesToAxis(angles); obj.matrixAutoUpdate = false; obj.matrix.set(f[0], -r[0], u[0], origin[0], f[1], -r[1], u[1], origin[1], f[2], -r[2], u[2], origin[2], 0, 0, 0, 1); obj.matrixWorldNeedsUpdate = true; };
    const machines=[];
    if(nuketown&&bundles)for(const p of data.map.perks){const off=bundles.instance('zombie_vending_'+PERKS[p.perk].machine),on=bundles.instance('zombie_vending_'+PERKS[p.perk].machine+'_on');for(const model of [off,on])if(model){place(model,p.machine.origin,p.machine.angles);renderer.scene.add(model);}machines.push({off,on});clip.addBox('perk:'+p.perk,{mins:p.machine.origin.map((n,i)=>n+(i===2?0:-20)),maxs:p.machine.origin.map((n,i)=>n+(i===2?70:20))});}
    const lever=nuketown&&data.map.power?.origin?codeSolid([14,14,48],0xd6a423,{feet:true}):null;
    if(data.map.power?.seated)clip.addBox('power',{mins:data.map.power.origin.map((n,i)=>n+(i===2?0:-22)),maxs:data.map.power.origin.map((n,i)=>n+(i===2?72:22))});
    const papOff=nuketown&&bundles&&data.map.packAPunch?bundles.instance('zombie_vending_packapunch'):null,papOn=nuketown&&bundles&&data.map.packAPunch?bundles.instance('zombie_vending_packapunch_on'):null;
    for(const model of [papOff,papOn])if(model)renderer.scene.add(model);
    const papBox=nuketown&&data.map.packAPunch&&!papOff?codeSolid([40,40,72],0x6b3fa0,{feet:true}):null;
    if(data.map.packAPunch?.seated)clip.addBox('pap',{mins:data.map.packAPunch.machine.origin.map((n,i)=>n+(i===2?0:-24)),maxs:data.map.packAPunch.machine.origin.map((n,i)=>n+(i===2?80:24))});
    const chalks=nuketown?(data.map.wallBuys??[]).map(b=>{const g=codeSolid([36,2,20],0xffffff,{feet:true,map:chalkTexture(b.chalk??b.weapon)});g.setPose([b.origin[0],b.origin[1],b.origin[2]+36],b.angles??[0,0,0]);return g;}):[];
    if (bundles) for (const c of box.view().chests) { const view = { box: bundles.instance('zombie_treasure_box'), lid: bundles.instance('zombie_treasure_box_lid') }; for (const o of Object.values(view)) if (o) renderer.scene.add(o); chestViews.set(c.name, view); }
    let float = null, floatName = null;
    return {
      count: boards.flat().length + gates.flat().length + chestViews.size * 2+machines.length+chalks.length+(lever?1:0)+(papBox?1:0),
      update() {
        barriers.windows.forEach((w, wi) => w.chunks.forEach((c, ci) => boards[wi]?.[ci]?.setPose(c.pose.origin, c.pose.angles, c.state !== 'destroyed')));
        doors.doors.forEach((d, di) => gates[di]?.forEach(g => { g.group.visible = !d.open; }));
        const perkView=perks?.view?.()??[];
        machines.forEach((m,i)=>{const v=perkView[i];if(!v)return;const powered=String(v.model).endsWith('_on');if(m.off){m.off.visible=!powered&&v.visible!==false;place(m.off,v.origin,v.angles);}if(m.on){m.on.visible=!!powered&&v.visible!==false;place(m.on,v.origin,v.angles);}if(!m.on&&m.off)m.off.visible=v.visible!==false;});
        if(lever&&data.map.power)lever.setPose(data.map.power.handle?.origin??data.map.power.origin,[data.map.power.angles[0],data.map.power.angles[1],(data.map.power.angles[2]??0)+(powerSwitch?.handleRoll?.()??0)]);
        if(pap&&data.map.packAPunch){const view=pap.view(),on=String(view.machine.model).endsWith('_on');if(papOff){papOff.visible=!on;place(papOff,view.machine.origin,view.machine.angles);}if(papOn){papOn.visible=on;place(papOn,view.machine.origin,view.machine.angles);}papBox?.setPose(view.machine.origin,view.machine.angles,true);}
        const v = box.view();
        for (const c of v.chests) {
          const view = chestViews.get(c.name); if (!view) continue;
          for (const o of Object.values(view)) if (o) o.visible = c.piecesVisible;
          const lift = [0, 0, c.rise];
          place(view.box, c.box.origin.map((n, i) => n + lift[i]), c.box.angles);
          place(view.lid, c.lid.origin.map((n, i) => n + lift[i]), [c.lid.angles[0], c.lid.angles[1], c.lid.angles[2] + c.lidRoll]);
        }
        const f = v.floating, name = f?.weapon === 'zombie_teddybear' ? 'zombie_teddybear' : null;
        if (floatName !== name) { if (float) renderer.scene.remove(float); float = name && bundles ? bundles.instance(name) : null; floatName = name; if (float) renderer.scene.add(float); }
        if (float && f) place(float, f.origin, f.angles);
      },
      dispose() { for (const m of machines) { if (m.off) renderer.scene.remove(m.off); if (m.on) renderer.scene.remove(m.on); } for (const model of [papOff, papOn]) if (model) renderer.scene.remove(model); lever?.remove(); papBox?.remove(); for (const g of [...boards.flat(), ...gates.flat(), ...chalks]) g.remove(); for (const v of chestViews.values()) for (const o of Object.values(v)) if (o) renderer.scene.remove(o); if (float) renderer.scene.remove(float); },
    };
  }
}
