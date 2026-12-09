// Kino der Toten preview adapter: the original map, spawn and collision with
// the Kino systems being rebuilt in order (weapons first). Native pieces:
// six-zone DB, GfxWorld, MapEnts, zombiemode.csv points, CM_BoxTrace,
// PM_Accelerate/PM_ClipVelocity, and weapon stats read through the original
// WeaponFullDef field table (build/kino-weapons.json). Zombies, rounds and
// rendered actors now run in the local build. The conservative capability
// flags remain false until the full gameplay acceptance run is recorded, so
// this can only launch through the explicitly labelled local-development path.
import { loadNativeKinoSession, verifiedNativeBytes } from '../runtime/native-kino-session.mjs';
import { createMatchRecorder } from './match-results.mjs';
import { createPlayerColorSender, readStoredPlayerColor, unpackPlayerColor, wornAppearance } from './player-color.mjs';
import { moderateRemoteBody } from './personal-mute.mjs';
import { createMatchPresentation } from './match-presentation.mjs';
import { postGamePlayers } from './lineup-cosmetics.mjs';
import { resolveWeaponCosmetic, applyWeaponFinish } from '../weapon-cosmetics.mjs';
import { createCombatFeedback } from './combat-feedback.mjs';
import { createDamageFeedback } from './damage-feedback.mjs';
import { damageIndicatorAngle } from './survival-world.mjs';
import { createNativeMovement } from '../runtime/native-movement.mjs';
import { zombieStartingPoints } from '../runtime/native-map-ents.mjs';
import { createKinoPmove } from './kino-pmove.mjs';
import { createInventory, methodOfDeath } from './kino-weapon.mjs';
import { createPlayerGunDrops } from './gun-drops.mjs';
import { applyCarryLook, createGunDropView } from './gun-drop-view.mjs';
import { createHudEventState } from './kino-hud-events.mjs';
import { createKinoEffects, createShellshock, loadKinoShocks } from './kino-effects.mjs';
import { createMapTriggers } from './map-triggers.mjs';
import { createKinoEconomy } from './kino-economy.mjs';
import { loadKinoMap, createOffhand, createWallBuys, zombieWeaponEquippable } from './kino-buyables.mjs';
import { createKinoRenderer } from './kino-renderer.mjs';
import { placeNativeSkybox, placeNativeStaticModels } from './native-scene-props.mjs';
import { isToolModelName, keepBrushVisible } from './tool-brushes.mjs';
import { createTheaterCurtain, isCurtainStatic } from './kino-curtain.mjs';
import { createMysteryBox } from './kino-box.mjs';
import { createKinoPower, createPackAPunch } from './kino-pap.mjs';
import { createBarriers } from './kino-barriers.mjs';
import { createDoors } from './kino-doors.mjs';
import { createPerks, PERKS } from './kino-perks.mjs';
import { purchaseStat } from '../player-stats.mjs';
import { createEntityCollision } from './kino-entity-collision.mjs';
import { anglesToAxis } from './kino-renderer.mjs';
import { AI_HOOK_VERSION, loadAIModule, validateAIInstance } from './ai-hooks.mjs';
import { createActorService, loadKinoActorData } from './kino-actors.mjs';
import { MASK_SHOT } from './kino-weapon.mjs';
import { bindGunAudio, cueStep } from './gun-audio.mjs';
import { cueCityGunshot as cueGunshot, cueCityReload as cueReload } from './cc0-gun-sfx.mjs';
import { cueCityStrike } from './cc0-impact-sfx.mjs';
import { noteFootstep } from './feel-audio.mjs';
import { createDebugFire } from './debug-fire.mjs';
import { matchNet } from './match-net.mjs';
import { presentCamera } from './third-person.mjs';
import { createKinoCoop, isKinoCoopNet, TEAM_POWERUP_REASONS } from './kino-coop.mjs';
import { loadKinoCoopMotions } from './kino-coop-view.mjs';
import { loadMpPlayerMotion } from './mp-player-anim.mjs';
import { createKinoAudio } from './kino-audio.mjs';
import { KINO_SOUND_EVENTS as SND, POWERUP_ANNOUNCERS, enemySound } from './kino-sound-events.mjs';
import { createWeaponProjectiles } from './weapon-projectiles.mjs';
import { roundMarkup } from './round-ticker.mjs';
import { viewmodelFov, viewmodelConsolePresentation } from './viewmodel-framing.mjs';
import { viewPolicyForMatch } from './third-person-policy.mjs';
import { createPillRun } from './zombie-pills.mjs';
import {bindWeaponRigs,sharedBoxMap} from './shared-weapons.mjs';
import { createPillDispenser } from './pill-dispenser.mjs';
import { createPerkBottleView, PERK_BOTTLES, perkDrinkPacket } from './perk-bottle-view.mjs';
import {createOperatorBodies} from './operator-bodies.mjs';
import { attachWiiControls } from './wii-devices.mjs';
import { createEndScreen } from './kino-end-screen.mjs';
import { createTraps } from './kino-traps.mjs';
import { createTeleporter } from './kino-teleporter.mjs';
import { createThrowables, radiusDamageAt } from './kino-throwables.mjs';
import { createGrenadeActions } from './kino-grenades.mjs';
import { createWeaponMovement } from './weapon-movement.mjs';
import { createWeaponRig } from './weapon-rig.mjs';
import { attachViewmodelHands, isUsableRetailViewhands } from './viewmodel-hands.mjs';
import { VIEW_HAND_MODELS, describeViewmodelSkeleton } from '../runtime/wii-viewmodel.mjs';
import { loadViewmodelMotion, WeaponViewmodel } from './viewmodel-motion.mjs';
import { weaponDisplayName } from './armory-catalog.mjs';
import { loadCustomizationCatalog, validateWeaponBundle, configureOriginalSampler } from '../customization-preview.mjs';
import { sha256Hex } from '../runtime/slice-loader.mjs';
import { showLoadingScreen } from '../wii-loading.mjs';

export const KINO_PREVIEW_STAGE = Object.freeze({ id: 'kino-systems-preview', label: 'Kino preview', summary: 'original map, zombies, rounds, powerups and the Kino systems', deferred: Object.freeze(['combatLoop', 'originalActorsRendered', 'verifiedPlayableMap']) });
export const START_WEAPON = 'm1911_zm';
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function importVerifiedModule(bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
  try { return (await import(url)).default; } finally { URL.revokeObjectURL(url); }
}

export async function loadKinoWeaponStats(fetcher = fetch) {
  const response = await fetcher('/build/kino-weapons.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('Original Kino weapon stats are not built. Run node tools/build-kino-weapons.mjs.');
  const report = await response.json();
  if (report?.schemaVersion !== 1 || report.status !== 'original-kino-weapon-stats-from-retail-field-table' || report.gameplayReady !== false || !report.weapons?.m1911_zm) throw new Error('Invalid original Kino weapon stats.');
  const catalog=await loadCustomizationCatalog(fetcher);
  return bindWeaponRigs(report.weapons,catalog);
}

// One original rig + motion pack per weapon, loaded on demand and cached.
export function createRigLibrary(THREE, appearance = {}, { session = null, stats = null, fetcher = fetch } = {}) {
  const cache = new Map(); let catalog = null, retailHands = null, retailResolved = false;
  function retailViewhands() {
    if (retailResolved) return retailHands;
    retailResolved = true; retailHands = null;
    for (const name of VIEW_HAND_MODELS) {
      try {
        const character = session?.loadCharacter?.(name);
        if (isUsableRetailViewhands(character)) {
          const names = character.model?.boneNames;
          if (Array.isArray(names) && names.every(name => typeof name === 'string' && /^[A-Za-z0-9_]+$/.test(name))) {
            try {
              character.rig = describeViewmodelSkeleton({ boneNames: names, parents: character.model.parents, numRootBones: character.model.numRootBones, bindPose: character.model.bindPose });
            } catch { /* a usable mesh with an unexpected bone header still draws */ }
          }
          retailHands = character;
          break;
        }
      } catch { /* streamed .xgm or a title that does not ship this viewhands name */ }
    }
    return retailHands;
  }
  const get = async (url, sha) => { const r = await fetcher(url, { cache: 'no-store' }); if (!r.ok) throw new Error('Original weapon asset unavailable.'); const b = new Uint8Array(await r.arrayBuffer()); if (await sha256Hex(b) !== sha) throw new Error('Original weapon asset hash mismatch.'); return b; };
  async function build(id,finishOverride=null,{world=false}={}) {
    catalog ??= await loadCustomizationCatalog(fetcher);
    const entry = catalog.weapons.find(w => w.id === id);
    if (!entry?.motion) throw new Error(`The original ${id} rig/motion is not in the local armory bundle.`);
    const bundle = validateWeaponBundle(JSON.parse(new TextDecoder().decode(await get(entry.route, entry.sha256))));
    const motion = await loadViewmodelMotion(entry.motion, fetcher);
    if (motion.pack.model !== bundle.name || motion.pack.boneNames.length !== bundle.bindPose.length) throw new Error(`Original ${id} animation rig mismatch.`);
    const originals = entry.textures ?? [{ route: entry.textureRoute, sha256: entry.textureSha256 }], resources = [], bitmaps = [], images = new Map();
    const image = async (t, sampler, color = true) => {
      const key = t.route + ':' + sampler + ':' + color; if (images.has(key)) return images.get(key);
      const bitmap = await createImageBitmap(new Blob([await get(t.route, t.sha256)], { type: 'image/png' })); bitmaps.push(bitmap);
      const texture = new THREE.Texture(bitmap); texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace; texture.flipY = false;
      if (sampler !== null) configureOriginalSampler(THREE, texture, sampler); texture.needsUpdate = true; resources.push(texture); images.set(key, texture); return texture;
    };
    const materials = [];
    for (const [i, s] of bundle.surfaces.entries()) {
      const sampler = bundle.materials?.[i]?.links?.find(l => l.semantic === 3 && l.nameHash === 2695565377)?.samplerState ?? null, map = await image(originals[s.textureIndex ?? 0], sampler);
      const m = s.normals.length ? new THREE.MeshStandardMaterial({ map, roughness: .78, metalness: .15, side: THREE.DoubleSide }) : new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, transparent: true });
      materials.push(m); resources.push(m);
    }
    const {finish,finishId}=resolveWeaponCosmetic(catalog,id,finishOverride===null?appearance:{...appearance,weaponSkins:{[id]:finishOverride}});
    await applyWeaponFinish({THREE,entry,bundle,finish,materials,resources,bitmaps,image:(route,sha256,color,sampler)=>image({route,sha256},sampler,color)});
    const rig = createWeaponRig(THREE, bundle, materials, materials, { hiddenBoneIndices: entry.visibility?.hiddenBoneIndices ?? [] });rig.root.userData.finishId=finishId;
    for (const mesh of rig.meshes) {
      mesh.renderOrder = 5;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (!m) continue;
        m.polygonOffset = true; m.polygonOffsetFactor = -4; m.polygonOffsetUnits = -4; m.depthTest = true; m.depthWrite = true;
      }
    }
    rig.bones.forEach((bone,i)=>{bone.name=motion.pack.boneNames[i];});
    const viewmodel = new WeaponViewmodel(motion.pack, motion.data);
    let hands;
    const pitch = stats?.[id]?.adsAimPitch;
    if (!world) try { hands = await attachViewmodelHands({ THREE, catalog, entry, appearance, rig, get, weaponMotion: motion, retailHands: retailViewhands(), fetcher, aimPitch: Number.isFinite(pitch) && Math.abs(pitch) < 20 ? pitch * Math.PI / 180 : 0 }); }
    catch (error) { rig.dispose(); resources.forEach(r => r.dispose()); bitmaps.forEach(b => b.close()); throw error; }
    if (hands) { const update = viewmodel.update.bind(viewmodel); viewmodel.update = dt => { const frame = update(dt); hands.update(frame); return frame; }; }
    return { id, finishId, name: weaponDisplayName(entry), rig, motion, viewmodel, hands, dispose() { hands?.dispose(); rig.dispose(); resources.forEach(r => r.dispose()); bitmaps.forEach(b => b.close()); } };
  }
  return {
    load(id,{finish=null,fresh=false,world=false}={}) { if (fresh || world) return build(id, finish, { world: true }); const key=finish===null?id:id+':'+finish; if (!cache.has(key)) { const p = build(id,finish); cache.set(key, p); p.catch(() => cache.delete(key)); } return cache.get(key); },
    async dispose() { for (const p of cache.values()) try { (await p).dispose(); } catch {} cache.clear(); },
  };
}

function hudMarkup() {
  return `<div class="kino-hud" aria-live="off">
    <div class="kino-crosshair" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <div class="kino-round" data-round hidden></div>
    <div class="kino-perks" data-perks></div>
    <div class="kino-pill" data-pill hidden><i data-pill-icon aria-hidden="true"></i><span><b data-pill-name></b><em data-pill-state></em><u><small data-pill-progress></small></u></span></div>
    <div class="kino-points"><small>POINTS</small><b data-points>0</b></div>
    <div class="kino-ammo"><b data-clip>0</b><span>|</span><em data-stock>0</em><small data-weapon>M1911</small><small class="kino-offhands" data-offhands aria-label="Grenades"></small></div>
    <div class="kino-hint" data-hint hidden></div>
    <div class="kino-banner" data-banner hidden><img data-banner-icon alt="" hidden><span data-banner-text></span></div>
    <div class="kino-flash" data-flash></div>
    <div class="kino-stage" data-stage>PREVIEW · KINO DER TOTEN</div>
    <div class="kino-capture" data-capture hidden><b>Click to play</b><span>WASD move · Mouse aim / fire · R reload · E use · F flashlight · Q switch · 3 knife · 4 frag · G drop gun · C cook frag · H Masterkey · T monkey bomb · X Claymore · 5 PiLL · B emote · Hold B wheel · N next · Tab scores · Tilde console · Space jump / mantle · Ctrl crouch · Z prone · Shift sprint · Sprint + Ctrl slide · Sprint + Z dive · Y all chat · U team chat · K voice · Hold M menu · Esc pause</span>
      <span>Wii Remote: Nunchuk stick move · Point to aim and turn · B fire · Z aim · A use (hold to rebuild) · C jump, hold crouch · − reload · Shake melee · D-pad switch · 1+2 drop gun · 1 + D-pad down Claymore · Home menu · + pause</span>
      <span class="kino-wii"><button type="button" data-wii-connect>Connect Wii Remote</button><label><input type="checkbox" data-pointer-mode> Pointer aim (DolphinBar)</label><em data-wii-status></em></span></div>
  </div>`;
}

const STAGES = { executables: 'Verifying original executables', zone: 'Loading original zones', 'm1911-stream': 'Binding original M1911 stream', collision: 'Loading original Kino collision', 'components-loaded-not-gameplay': 'Original components loaded', 'world-stream': 'Streaming original map cells', 'world-geometry-loaded-not-gameplay': 'Original map geometry resolved', 'map-entities': 'Reading original map entities' };

export function createKinoAdapter({pillApi=null}={}) {
  let session, nativeMovement, pmove, inventory, economy, offhand, renderer, rigs, hud, hitFeedback, THREE, stats, disposed = false, lastHudKey = '', lastRender = null, lastShot = null;
  let box = null, power = null, pap = null, props = null, barriers = null, doors = null, perks = null, clip = null, brushes = new Map(), curtain = null, useHeld = 0;
  let ai = null, actorService = null, round = 0, gameOver = false, endScreen = null, inputRef = null, lastStep = null;
  let recorder, finishResult = () => null, feedback, presentation;
  let traps = null, teleporter = null, throwables = null, grenadeActions = null, trapFire = null, projectiles = null, pillRun = null, pillDispenser=null, bottleView=null;
  let operatorBodies=null, identity=null, playerGuns=null, gunView=null, gunRevision=-1, matchConfig=null;
  let coop = null, spawnPoint = null, resetMatch = null, audio = null, nextVocal = 0; // co-op (kino-coop.mjs) when the lobby started a zombies match
  let colors = createPlayerColorSender(null, readStoredPlayerColor(globalThis.localStorage));
  const guns = bindGunAudio();
  // AI hooks: game events (ai-hooks.mjs) and the player's health.
  // Loopback test hook (fire()): see debug-fire.mjs.
  const debugFire = createDebugFire();
  const listeners = new Map(), on = (event, fn) => { if (!listeners.has(event)) listeners.set(event, []); listeners.get(event).push(fn); }, fire = (event, data) => { for (const fn of listeners.get(event) ?? []) try { fn(data); } catch (error) { console.error(error); } };
  const playerHealth = { lastDamage: -Infinity, downed: false, t: 0 };
  let barrierStates = null;
  const PLAYER_MINS = [-15, -15, 0], PLAYER_MAXS = [15, 15, 70];
  let notice = '', noticeUntil = 0, lastCamera = null, lastPoints = null;
  const NOTICES = { no_money: 'Not enough points', ammo_full: 'Ammo is full', unavailable: 'Not available in this build yet', bottle_loading: 'Perk bottle is loading. Try again in a moment.', need_power: 'You must turn on the power first!', cannot_upgrade: 'This weapon cannot be upgraded' };
  const ctx = () => ({ inventory, economy, offhand, grenade: grenadeActions?.state });
  let shown = null, shownWeapon = null, started = false, viewAds = 0; // presented rig/viewmodel
  let selectedOffhand = null, shownGrenadeSerial = 0, shownGrenadePhase = 'idle', knifeSwinging = false;
  const interactables = []; // filled by later Kino systems (wall buys, box, doors, perks)
  let focus = null;
  const weaponMovement = createWeaponMovement();
  const movement = {
    step(packet, dt) {
      // Game over: the simulation (movement, weapons, buyables, AI) stops.
      // Co-op keeps relaying (the final 'over' snapshot reaches the clients).
      if (gameOver && lastStep) { coop?.step(dt, { player: lastStep, packet: {}, w: null, yaw: (lastCamera?.yaw ?? 0) * 180 / Math.PI, pitch: (lastCamera?.pitch ?? 0) * 180 / Math.PI }); return lastStep; }
      packet = debugFire.packet(packet);
      pillRun?.step(dt);
      if(packet.pressed?.usePill&&!playerHealth.downed&&pmove.getState().dive==='none'&&!inventory.drinking&&['ready','firing'].includes(inventory.state.phase)&&!grenadeActions?.busy)pillRun?.use();
      inventory.setPerkScales({reload:(perks?.has('specialty_fastreload') ? .5:1)*(pillRun?.reloadScale??1),rate:perks?.has('specialty_rof') ? .75:1,switchSpeed:pillRun?.state.active==='armamental-accomplishment'?.65:1,meleeSpeed:pillRun?.state.active==='armamental-accomplishment'?.65:1,meleeDamage:pillRun?.meleeScale??1,unlimitedAmmo:pillRun?.unlimitedAmmo,fireWhileSprint:pillRun?.fireWhileSprint,stockFire:pillRun?.stockFire});
      if (coop) packet = coop.filterPacket(packet);
      if (inventory.drinking) packet = perkDrinkPacket(packet, pmove.getState());
      if (packet.pressed?.readyKnife && stats[inventory.meleeWeapon]) selectedOffhand = selectedOffhand === inventory.meleeWeapon ? null : inventory.meleeWeapon;
      if (packet.pressed?.readyGrenade && offhand.has('frag_grenade_zm')) selectedOffhand = selectedOffhand === 'frag_grenade_zm' ? null : 'frag_grenade_zm';
      if (packet.pressed?.switchWeapon || inventory.drinking || playerHealth.downed) selectedOffhand = null;
      if (selectedOffhand === 'frag_grenade_zm' && !offhand.count('frag_grenade_zm') && !grenadeActions?.busy) selectedOffhand = null;
      if (selectedOffhand === inventory.meleeWeapon) packet = { ...packet, fire: false, ads: false, melee: packet.fire || packet.melee, pressed: { ...packet.pressed, fire: false, melee: !!packet.pressed?.fire || !!packet.pressed?.melee } };
      else if (selectedOffhand === 'frag_grenade_zm') packet = { ...packet, fire: false, ads: false, throwLethal: packet.fire || packet.throwLethal, pressed: { ...packet.pressed, fire: false, throwLethal: !!packet.pressed?.fire || !!packet.pressed?.throwLethal } };
      const canThrow = !pillRun?.busy&&!inventory.drinking && !playerHealth.downed && !coop?.lastStand.out && ['ready', 'firing'].includes(inventory.state.phase) && pmove.getState().dive === 'none' && !pmove.getState().mantling;
      grenadeActions?.step(packet, dt, pmove.getState(), canThrow);
      const busy = grenadeActions?.busy||pillRun?.busy;
      if (busy) packet = { ...packet, fire: false, reload: false, melee: false, switchWeapon: false, underbarrel: false, ads: false, sprint: false, diveRequested: false, pressed: { ...packet.pressed, fire: false, reload: false, melee: false, switchWeapon: false, underbarrel: false } };
      const player = pmove.step(packet, dt), w = inventory.step(packet, dt, player); debugFire.settle(w);
      if (w.reloadAccepted) { const weapon = inventory.current?.name, empty = !!w.empty, sounds = stats[weapon]?.sounds; cueReload({ retailAudio: audio, alias: empty ? sounds?.reloadEmptySoundPlayer : sounds?.reloadSoundPlayer, gunAudio: guns.get(), weapon, empty }); }
      if (busy) w.adsAllowed = false;
      stepWeaponPresentation(packet, dt, player, w);
      if (packet.pressed?.fire && w.empty && !w.fireAccepted) audio?.play(stats[inventory.current?.name]?.sounds?.emptyFireSoundPlayer, { minInterval: .2 });
      coop?.step(dt, { player, packet, w, yaw: (lastCamera?.yaw ?? 0) * 180 / Math.PI, pitch: (lastCamera?.pitch ?? 0) * 180 / Math.PI });
      power?.step(dt); curtain?.step(dt); pap?.step(dt); box?.step(dt, ctx()); perks?.step(dt, { ...ctx(), player });
      // use_button_held: use held longer than g_useholdtime (250 ms on Wii).
      useHeld = packet.use ? useHeld + dt : 0;
      throwables?.step(dt);
      projectiles?.step(dt);
      traps?.step(dt, { player: { position: player.position, health: perks.player.health, downed: playerHealth.downed }, perks, damagePlayer: (amount, info) => { if (info.shellshock) shock.start(info.shellshock.duration, info.shellshock.name); damagePlayer(amount, info); } });
      if (teleporter) for (const ev of teleporter.step(dt, { teleportPlayer: origin => pmove.teleport(origin) })) fire(ev.name, ev.data);
      barriers?.step(dt, { player, holdingUse: useHeld > .25, economy, speedCola: !!perks?.has('specialty_fastreload') });
      doors?.step(dt, { touching: p => clip.touching('brush:' + p.model, player.position, PLAYER_MINS, PLAYER_MAXS) });
      syncSolids(); watchBarriers(); stepHealth(dt);
      for (const hit of pendingActorHits.splice(0)) damageActor(hit);
      if (ai) try { ai.step(dt); } catch (error) { console.error(error); }
      playerGuns?.step(packet, dt);
      if (playerGuns && playerGuns.revision !== gunRevision) { gunRevision = playerGuns.revision; shownWeapon = null; }
      if (packet.pressed?.use || packet.use) useFocus(player, !!packet.pressed?.use);
      return (lastStep = { ...player, ...w, ...aimSettings() });
    },
    getState() { const p = pmove.getState(), w = inventory.state; return { ...p, empty: w.empty, adsAllowed: !grenadeActions?.busy && (w.phase === 'ready' || w.phase === 'firing'), ...aimSettings() }; },
    cameraTrace(request) { return clip?.trace?.(request) ?? session?.trace?.(request); },
    resetInput() { pmove?.resetInput(); },
  };
  function aimSettings() { const s = inventory.current?.stats; return { adsFov: s?.adsZoomFov1, adsInSeconds: s?.adsTransInTime / 1000, adsOutSeconds: s?.adsTransOutTime / 1000 }; }
  function stepWeaponPresentation(packet, dt, player, w) {
    const motion = weaponMovement.step(packet, { ...player, ...w }, inventory.current?.stats, dt);
    viewAds=motion.adsBlend;
    renderer?.setViewmodelMotion(motion);
    if (motion.ladderStep || motion.footstep) { cueStep({ retailAudio: audio, alias: motion.sprint ? SND.gearSprint : SND.gearRun, gunAudio: guns.get(), kind: motion.ladderStep ? 'ladder' : 'foot', sprint: !!motion.sprint }); noteFootstep({ trace: request => clip.trace(request), position: player.position, sprint: !!motion.sprint, ladder: !!motion.ladderStep }); }
    if (motion.landed) audio?.play(SND.gearLand, { volume: .65 });
    const bottle = inventory.bottle;
    if (bottle) {
      const entry = bottleView?.step(bottle);
      shown = entry; shownWeapon = entry?.id ?? null; renderer.setViewmodel(entry?.rig.root ?? null);
      viewAds = 0; renderer.setViewmodelMotion({ offset: [0,0,0], angles: [0,0,0] });
      return; // Never send fire/ADS/reload commands into the native drink clip.
    }
    bottleView?.step(null);
    const grenade = grenadeActions?.state;
    const held = grenadeActions?.busy ? grenade.name : selectedOffhand ?? inventory.current?.name;
    if (!started) { started = true; if (shown) { const action = shown.viewmodel.supports('first_raise') ? 'first_raise' : 'idle'; shown.viewmodel.play(action, action === 'first_raise' ? { duration: Math.max(.01, (inventory.current?.stats.firstRaiseTime || 500) / 1000) } : {}); shown.raisedBefore = true; } }
    if (!held || inventory.state.phase === 'occupied') { if (shown) { renderer.setViewmodel(null); shown = null; shownWeapon = null; } }
    else if (inventory.state.phase === 'dropping' || inventory.state.phase === 'dropping-to-drink') { if (shown?.viewmodel.supports('putaway') && shown.viewmodel.action !== 'putaway') shown.viewmodel.play('putaway', { duration: Math.max(.01, (inventory.current?.stats.dropTime || 300) / 1000) }); }
    else if (held !== shownWeapon) presentWeapon(held);
    else if (grenadeActions?.busy && shownWeapon === grenade.name) {
      if (grenade.serial !== shownGrenadeSerial) {
        shownGrenadeSerial = grenade.serial;
        const pin = shown.motion.pack.clips.find(c => /(?:pullpin|hold_fire)/.test(c.name));
        if (pin) shown.viewmodel.playClip(pin.name);
      }
      if (grenade.phase === 'recover' && shownGrenadePhase !== 'recover' && shown.viewmodel.supports('fire')) shown.viewmodel.play('fire');
    } else if (selectedOffhand === inventory.meleeWeapon && shownWeapon === selectedOffhand) {
      if (w.meleeing && !knifeSwinging) {
        const swing = shown.motion.pack.clips.find(c => /knife_melee/.test(c.name));
        if (swing) shown.viewmodel.playClip(swing.name);
      }
      knifeSwinging = !!w.meleeing;
    } else shown?.viewmodel.command(packet, { ...player, ...w });
    shownGrenadePhase = grenade?.phase ?? 'idle';
    if (shown) {
      const result = shown.viewmodel.update(dt); shown.rig.applyPose(result.pose);
      for (const event of result.events) if (event.name.startsWith('sndnt#')) audio?.play(event.name.slice(6));
      shown.rig.root.visible = true;
    }
  }
  function eyeOf(player) { return [player.position[0], player.position[1], player.position[2] + player.eyeHeight]; }
  function useFocus(player, pressed) {
    if (!focus || !pressed || inventory.drinking||pillRun?.busy) return; // is_drinking() blocks every buy
    if (coop && (coop.lastStand.downed || coop.lastStand.out)) return; // no buys in last stand
    const result = focus.use({ player, ...ctx() });
    if (result?.bought && result.carry) { recorder?.assist(); notice = 'Wii carry trick · extra weapon retained'; noticeUntil = performance.now() + 2000; }
    coop?.bought(focus, result);
    playPurchase(focus, result);
    if (result && !result.bought && NOTICES[result.reason]) { notice = NOTICES[result.reason]; noticeUntil = performance.now() + 1500; }
  }
  // Original purchase sounds: cha-ching, deny, perk bottle + sting, box music, power lever.
  const PERK_STINGS = { specialty_armorvest: SND.jingleJuggernog, specialty_fastreload: SND.jingleSpeed, specialty_rof: SND.jingleDoubleTap, specialty_quickrevive: SND.jingleRevive };
  function playPurchase(item, result) {
    const activity = purchaseStat(result); if (activity) recorder?.activity(activity);
    if (!audio || !result) return;
    if (!result.bought) { if (result.reason === 'no_money' || result.reason === 'owned') audio.play(item.kind === 'perk' ? SND.perkDeny : SND.deny, { minInterval: .3 }); return; }
    if (result.kind === 'perk') { audio.play(SND.purchase); audio.play(PERK_STINGS[result.perk], { position: item.origin }); }
    else if (result.kind === 'box') { audio.play(SND.purchase); audio.play(SND.boxOpen, { position: item.origin }); }
    else if (result.kind === 'power') { audio.play(SND.powerSwitch, { position: item.origin }); audio.play(SND.perksPowerOn); }
    else if (result.kind === 'pap') { audio.play(SND.purchase); audio.play(SND.jinglePackAPunch, { position: item.origin }); }
    else if (result.kind === 'weapon' || result.kind === 'box-weapon') { audio.play(SND.purchase); audio.play(stats[result.weapon ?? item.weapon]?.sounds?.pickupSoundPlayer); }
    else audio.play(SND.purchase);
  }
  // remove_chunk/replace_chunk and door_activate/door_solid_thread solidity.
  function syncSolids() {
    if (!clip) return;
    if (barriers) for (const w of barriers.windows) for (const c of w.chunks) clip.set('brush:' + c.model, { origin: c.pose.origin, angles: c.pose.angles, solid: c.state === 'repaired' });
    if (doors) for (const g of doors.groups) if (g.open) for (const p of g.pieces) clip.set('brush:' + p.model, { origin: p.pose.origin, angles: p.pose.angles, solid: p.solid });
    // revive_solo_fx: the machine clip drops away and is deleted with the machine.
    if (perks?.reviveMachineGone) for (const e of kinoMapRef.brushEntities ?? []) if (e.targetname === 'vending_revive' && e.noteworthy === 'clip') clip.set('brush:' + e.model, { solid: false });
  }
  // Player health for AI damage: perks set maxHealth (Juggernog 160).
  // Regeneration: full health 2.5 s after the last hit (borrowed approximation
  // of the IW player regen; the Wii player_regen values are not recovered).
  function stepHealth(dt) {
    playerHealth.t += dt;
    const p = perks?.player; if (!p || playerHealth.downed) return;
    if (p.health < p.maxHealth && playerHealth.t - playerHealth.lastDamage > 2.5) p.health = p.maxHealth;
  }
  function damagePlayer(amount, info = {}) {
    const p = perks?.player; if (!p || playerHealth.downed || gameOver) return { health: p?.health ?? 0, downed: playerHealth.downed };
    if (pillRun?.explosiveImmune && /SPLASH|GRENADE|PROJECTILE/.test(String(info.mod ?? ''))) return { health: p.health, downed: false, immune: true };
    amount*=pillRun?.damageScale??1;
    p.health = Math.max(0, p.health - Math.max(0, amount)); playerHealth.lastDamage = playerHealth.t;
    const source = info.point ?? info.attackerOrigin ?? null;
    const angle = damageIndicatorAngle(pmove.getState().position, (lastCamera?.yaw ?? 0) * 180 / Math.PI, { point: source, direction: info.direction ?? null });
    hitFeedback?.hit({ amount, health: p.health, maxHealth: p.maxHealth, angle });
    if (info.mod === 'MOD_MELEE') audio?.play(enemySound(String(info.attacker??'').split(':')[0],'attack'), { position: info.point ?? pmove.getState().position, minInterval: .35 });
    fire('player_damage', { amount, health: p.health, ...info });
    if (p.health <= 0) { recorder?.down(); grenadeActions?.cancel(); bottleView?.cancel(); }
    if (p.health <= 0 && coop) {
      // Co-op: last stand (pistol, crawl, 45 s bleed-out) until a teammate revives.
      playerHealth.downed = true; perks.playerDowned(ctx()); coop.lastStand.down();
      return { health: p.health, downed: true };
    }
    if (p.health <= 0) {
      playerHealth.downed = true;
      const revive = perks.playerDowned(ctx());
      fire('player_downed', { selfRevive: revive.selfRevive });
      if (ai) try { ai.onPlayerDowned(); } catch (error) { console.error(error); }
      // Solo Quick Revive: self revive with full health (laststand flow is the AI side's to extend).
      if (revive.selfRevive) { playerHealth.downed = false; p.health = p.maxHealth; fire('player_revived', {}); }
    }
    return { health: p.health, downed: playerHealth.downed };
  }
  // barrier_chunk events for AI (states change through tear/rebuild).
  function watchBarriers() {
    if (!barriers) return;
    const now = barriers.windows.map(w => w.chunks.map(c => c.state));
    if (barrierStates) now.forEach((states, wi) => states.forEach((s, ci) => { if (s !== barrierStates[wi][ci]) { fire('barrier_chunk', { window: wi, model: barriers.windows[wi].chunks[ci].model, state: s }); if (s === 'mid_repair' || s === 'mid_tear') audio?.play(s === 'mid_repair' ? SND.boardRepair : SND.boardBreak, { position: barriers.windows[wi].chunks[ci].origin, minInterval: .08 }); } }));
    barrierStates = now;
  }
  // Bullets: nearest of world/brush entities and actor hit boxes.
  const pendingActorHits = [];
  function shotTrace(request) {
    const w = clip.trace(request);
    if (request.mask !== MASK_SHOT || request.skipActors) return w;
    const h = actorService ? actorService.hitTest(request.start, request.end) : ai?.hitTest ? ai.hitTest({ start: request.start, end: request.end }) : null;
    if (h && h.fraction < w.fraction) return { ...w, fraction: h.fraction, normal: [0, 0, 1], contents: 0, surfaceFlags: 0, startSolid: false, allSolid: false, actor: h };
    return w;
  }
  // RadiusDamage for thrown offhands: every live actor within the radius takes
  // the original inner-to-outer falloff through the AI's damageActor path.
  function blast({ weapon, origin, radius, inner, outer, mod, owner = null }) {
    let hits = 0;
    const visible = point => { const t = clip.trace({ start: origin, end: point, mins: [0, 0, 0], maxs: [0, 0, 0], mask: MASK_SHOT }); return !t.startSolid && t.fraction >= .99; };
    const p = pmove.getState(), centre = p.position.map((n, i) => n + (i === 2 ? p.eyeHeight * .5 : 0));
    // The Ray Gun's WeaponDef has a separate playerDamage value (30), not
    // the 1500-point AI splash. Do not turn a floor shot into an instant down.
    const playerDamage=stats[weapon]?.weaponType===2&&stats[weapon]?.playerDamage>0?stats[weapon].playerDamage:null;
    const selfDamage = radiusDamageAt(Math.hypot(...centre.map((n, i) => n - origin[i])), { radius, inner:playerDamage??inner, outer:playerDamage===null?outer:0 });
    if ((owner === null || owner === coop?.localId) && selfDamage && visible(centre)) damagePlayer(selfDamage, { mod, weapon });
    let kills = 0;
    for (const a of ai?.state?.actors ?? []) {
      if (a.state === 'dead') continue;
      const d = Math.hypot(a.pos[0] - origin[0], a.pos[1] - origin[1], a.pos[2] + 36 - origin[2]), amount = radiusDamageAt(d, { radius, inner, outer });
      if (!amount || !visible([a.pos[0], a.pos[1], a.pos[2] + 36])) continue;
      try {
        const result = ai.damageActor(a.handle ?? a.id, { amount, weapon, mod, point: origin.slice(), hitLocation: 'torso_upper', ...(owner && owner !== coop?.localId ? { playerId: owner } : {}) });
        if (owner === null || owner === coop?.localId) { if (result?.killed) recorder?.kill(); feedback?.hit(result?.killed, 'torso_upper'); } hits++; if (result?.killed) kills++;
      } catch (error) { console.error(error); }
    }
    if (owner && owner !== coop?.localId) coop?.grenadeResult(owner, { hits, kills });
    return hits;
  }
  function damageActor(hit) {
    if (coop?.hit(hit, hit.damage)) return; // co-op client: the host applies it
    if (!ai) return;
    try { const r = ai.damageActor(hit.actor.actorId, { amount: hit.damage, weapon: hit.weapon, hitLocation: hit.actor.hitLocation, bone: hit.actor.bone, point: hit.point, distance: hit.distance, mod: hit.mod ?? methodOfDeath(stats[hit.weapon]) }); feedback?.hit(r?.killed, hit.actor.hitLocation); if (r?.killed) recorder?.kill(hit.actor); } catch (error) { console.error(error); }
  }
  function updateFocus(player, camera) {
    focus = null; let best = Infinity;
    const eye = eyeOf(player);
    for (const item of interactables) {
      if (item.enabled && !item.enabled(ctx())) continue;
      const d = Math.hypot(item.origin[0] - eye[0], item.origin[1] - eye[1], item.origin[2] - eye[2]);
      if (d > (item.radius ?? 96) || d >= best) continue;
      // Must face it and see it (original collision blocks hints through walls).
      const to = item.origin.map((n, i) => (n - eye[i]) / (d || 1)), facing = to[0] * camera.forward[0] + to[1] * camera.forward[1] + to[2] * camera.forward[2];
      if (facing < (item.minFacing ?? .55)) continue;
      const t = session.trace({ start: eye, end: item.origin, mask: 1 });
      if (t.fraction < .98 && d * (1 - t.fraction) > 24) continue;
      best = d; focus = item;
    }
  }
  let presenting = null;
  const presentWeapon = async name => {
    if (presenting === name) return; presenting = name;
    let entry;
    try { entry = await rigs.load(name === 'bowie_knife_zm' ? 'knife_zm' : name); } catch (error) { console.error(error); presenting = null; return; }
    if (presenting === name) presenting = null;
    const desired = grenadeActions?.busy ? grenadeActions.state.name : selectedOffhand ?? inventory.current?.name;
    if (disposed || desired !== name) return;
    shown = entry; shownWeapon = name; renderer.setViewmodel(entry.rig.root);
    if (inventory.current?.name === name) applyCarryLook(entry.rig.root, inventory.current.cosmetic);
    const action = entry.viewmodel.supports('first_raise') && !entry.raisedBefore ? 'first_raise' : entry.viewmodel.supports('pullout') ? 'pullout' : 'idle';
    const duration = action === 'first_raise' ? stats[name]?.firstRaiseTime : action === 'pullout' ? stats[name]?.raiseTime : null;
    entry.viewmodel.play(action, duration > 0 ? { duration: duration / 1000 } : {});
    audio?.warm([...Object.values(stats[name]?.sounds ?? {}), ...entry.motion.pack.clips.flatMap(c => c.notifies.filter(n => n.name.startsWith('sndnt#')).map(n => n.name.slice(6)))]);
    entry.raisedBefore = true;
    if (name === 'aug_acog_mk_upgraded_zm') rigs.load('mk_aug_upgraded_zm').catch(error => console.error(error));
  };
  // Prop instances driven by the box / power / Pack-a-Punch views each frame.
  async function createPropScene() {
    const load = name => session.loadProp(name).then(p => p, error => { console.error(error); return null; });
    const fixedNames = ['zombie_treasure_box', 'zombie_treasure_box_lid', 'zombie_coast_bearpile', 'zombie_teddybear', 'zombie_vending_packapunch', 'zombie_vending_packapunch_on', 'zombie_power_lever_handle',
      ...['jugg', 'sleight', 'revive', 'doubletap'].flatMap(p => [`zombie_vending_${p}`, `zombie_vending_${p}_on`]),
      'zombie_zapper_handle', 'zombie_zapper_cagelight_red', 'zombie_zapper_cagelight_green', 'weapon_zombie_monkey_bomb', 'weapon_m67_grenade', 'weapon_claymore_no_legs_zm'];
    const loaded = new Map((await Promise.all(fixedNames.map(async n => [n, await load(n)]))).filter(([, p]) => p));
    const make = name => loaded.has(name) ? renderer.addProp(loaded.get(name)) : null;
    const chests = new Map(box.view().chests.map(c => [c.name, { lid: make('zombie_treasure_box_lid'), box: make('zombie_treasure_box'), rubble: c.rubble.map(() => make('zombie_coast_bearpile')) }]));
    const machineOff = make('zombie_vending_packapunch'), machineOn = make('zombie_vending_packapunch_on'), handle = make('zombie_power_lever_handle');
    // Perk machines: off and on models per machine, swapped by turn_*_on.
    const perkMachines = new Map(perks.view().map(v => { const base = v.model.replace(/_on$/, ''); return [v.perk, { off: make(base), on: make(base + '_on') }]; }));
    // Floating models: original world models (WeaponDef worldModel[0]) + teddy.
    const floating = new Map(), pending = new Set(), trapProps = new Map(), thrown = new Map();
    const modelFor = weapon => weapon === 'zombie_teddybear' ? 'zombie_teddybear' : stats[weapon]?.worldModel ?? null;
    const floatInstance = (model, slot) => {
      const key = model + ':' + slot;
      if (floating.has(key)) return floating.get(key);
      if (loaded.has(model)) { const inst = renderer.addProp(loaded.get(model)); floating.set(key, inst); return inst; }
      if (!pending.has(model)) { pending.add(model); load(model).then(p => { if (p && !disposed) loaded.set(model, p); }); }
      return null;
    };
    // Warm the box pool's world models in the background.
    for (const w of box.pool) { const m = modelFor(w); if (m && !pending.has(m)) { pending.add(m); load(m).then(p => { if (p && !disposed) loaded.set(m, p); }); } }
    return {
      update() {
        const v = box.view();
        for (const c of v.chests) {
          const inst = chests.get(c.name); if (!inst) continue;
          // Original Vibrate is an angular shake; approximated on pitch/roll.
          const lift = [0, 0, c.rise], shake = [c.vibrate * .3, 0, c.vibrate * .3];
          inst.box?.setPose(c.box.origin.map((n, i) => n + lift[i]), c.box.angles.map((n, i) => n + shake[i]), c.piecesVisible);
          inst.lid?.setPose(c.lid.origin.map((n, i) => n + lift[i]), [c.lid.angles[0] + shake[0], c.lid.angles[1], c.lid.angles[2] + c.lidRoll + shake[2]], c.piecesVisible);
          c.rubble.forEach((r, i) => inst.rubble[i]?.setPose(r.origin, r.angles, c.rubbleVisible));
        }
        for (const inst of floating.values()) inst.group.visible = false;
        const show = (f, offset) => {
          if (!f) return; const model = modelFor(f.weapon); if (!model) return;
          floatInstance(model, 0)?.setPose(f.origin, f.angles);
          if (f.dualWield) floatInstance(model, 1)?.setPose(f.origin.map((n, i) => n + offset[i]), f.angles);
        };
        show(v.floating, [-3, -3, -3]);
        const p = pap.view();
        machineOff?.setPose(p.machine.origin, p.machine.angles, p.machine.model === 'zombie_vending_packapunch');
        machineOn?.setPose(p.machine.origin, p.machine.angles, p.machine.model === 'zombie_vending_packapunch_on');
        show(p.gun, [3, 3, 3]);
        for (const v of perks.view()) { const m = perkMachines.get(v.perk); const on = v.model.endsWith('_on'); m?.off?.setPose(v.origin, v.angles, v.visible && !on); m?.on?.setPose(v.origin, v.angles, v.visible && on); }
        const h = kinoMapRef.power.handle;
        handle?.setPose(h.origin, [h.angles[0], h.angles[1], h.angles[2] + power.handleRoll()]);
        // Traps: zapper handles rotatepitch 180 while active; cage lights red / green.
        for (const t of traps?.view() ?? []) {
          t.handles.forEach((p, i) => { const key = `${t.name}:h${i}`; trapProps.set(key, trapProps.get(key) ?? make('zombie_zapper_handle')); trapProps.get(key)?.setPose(p.origin, [p.angles[0] + t.handlePitch, p.angles[1], p.angles[2]]); });
          t.lights.forEach((p, i) => { for (const colour of ['red', 'green']) { const key = `${t.name}:l${i}:${colour}`; trapProps.set(key, trapProps.get(key) ?? make(`zombie_zapper_cagelight_${colour}`)); trapProps.get(key)?.setPose(p.origin, p.angles, t.light === colour); } });
        }
        // Thrown offhands in flight / at rest.
        for (const inst of thrown.values()) inst.group.visible = false;
        for (const p of throwables?.live ?? []) {
          const model = p.name === 'zombie_cymbal_monkey' ? 'weapon_zombie_monkey_bomb' : p.name === 'claymore_zm' ? 'weapon_claymore_no_legs_zm' : 'weapon_m67_grenade';
          if (!thrown.has(p.id) && loaded.has(model)) thrown.set(p.id, renderer.addProp(loaded.get(model)));
          thrown.get(p.id)?.setPose(p.origin, p.angles, true);
        }
        for (const [id, inst] of thrown) if (!(throwables?.live ?? []).some(p => p.id === id)) { inst.remove(); thrown.delete(id); }
      },
      get loaded() { return [...loaded.keys()]; },
    };
  }
  let kinoMapRef = null;
  const hudEvents = createHudEventState();
  let effects = null, shock = createShellshock({});
  const vec3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  function onAIEvent(event, data = {}) {
    if (event === 'powerup' && (data.collector === 'local' || coop && data.collector === coop.localId)) recorder?.activity('powerupsCollected');
    if (event === 'round_end') { recorder?.round(data.round); pillRun?.trigger('round_end', data); }
    const wasDogRound=hudEvents.view().dogRound;
    const view = hudEvents.handle(event, data);
    if (event === 'quad_explode' && vec3(data.origin)) effects?.gas(data.origin, Number.isFinite(data.gasRadius) ? data.gasRadius : 150, Number.isFinite(data.gasTime) ? data.gasTime : 5);
    if(event==='quad_explode')audio?.play(SND.quadExplode,{position:data.origin,maxDelay:2});
    if(event==='enemy_death')audio?.play(enemySound(data.kind,'death'),{position:data.origin,maxDelay:1});
    if(event==='dog_explode'&&vec3(data.origin)){effects?.explosion(data.origin);audio?.play(SND.hellhoundExplode,{position:data.origin,maxDelay:2});}
    if (event === 'shellshock' && Number.isFinite(data.duration)) shock.start(data.duration, typeof data.name === 'string' ? data.name : undefined);
    if (event === 'zombie_gib' && vec3(data.origin)) effects?.gib(data.origin);
    if (event === 'zombie_rise' && vec3(data.origin)) { effects?.rise(data.origin, !!data.inWater); audio?.play(SND.zombieAmbient, { position: data.origin, minInterval: .25 }); }
    if (event === 'dog_spawn') audio?.play(SND.hellhoundSpawn, { position: vec3(data.origin) ? data.origin : null, minInterval: .3 });
    if (event === 'powerup') {audio?.play(SND.powerupGrab,{maxDelay:2});audio?.play(POWERUP_ANNOUNCERS[data.name],{maxDelay:5});}
    if (event === 'round_start') {audio?.play(view.dogRound ? SND.dogRoundStart : SND.roundStart,{maxDelay:5});if(view.dogRound)audio?.play(SND.announceDogs,{maxDelay:5});}
    if (event === 'round_end') audio?.play(wasDogRound?SND.dogRoundEnd:SND.roundOver,{maxDelay:5});
    if (event === 'game_over') audio?.play(SND.gameOver,{maxDelay:5});
    // round_think: every player's rebuild_barrier_reward_reset() at round start.
    if (event === 'round_start') { barriers?.resetRound(); coop?.lastStand.roundStart(); offhand?.awardRound(data.round, { survivor: !playerHealth.downed && !coop?.lastStand.out }); playerGuns?.onRoundStart(); }
    if (event === 'round_start' || event === 'round_end') { round = data.round ?? round; const el = hud?.querySelector('[data-round]'); if (el) { el.hidden = !round; el.innerHTML = roundMarkup(round); el.dataset.phase=event;el.classList.toggle('dogs', view.dogRound); el.title = view.dogRound ? 'Hellhound round' : ''; } }
    if (event === 'game_over' && !gameOver) { if (!coop) playerGuns?.onDeath(); showGameOver(data.round ?? round); }
    if (event === 'trap_kill') traps?.noteKill();
    if (event === 'powerup' && view.banner?.icon) bannerIcon(view.banner.icon);
    if (event === 'powerup' && coop?.isHost) coop.powerup(data.name, data.collector === 'local' ? coop.localId : data.collector);
  }
  // game_over (fires once; the AI freezes its actors, spawns and timers): stop
  // the simulation, release the pointer and show Restart / Back to menu. The
  // host relaunches the mode for Restart, so points, doors, box, barriers,
  // perks, power and the round all start over from the original scripts.
  function showGameOver(reached) {
    if (gameOver) return;
    gameOver = true; notice = ''; noticeUntil = 0; useHeld = 0;
    const parent = hud?.parentElement, canvasEl = parent?.querySelector('canvas');
    if (!parent) return;
    try { if (parent.ownerDocument.pointerLockElement) parent.ownerDocument.exitPointerLock(); } catch {}
    hud.querySelector('[data-capture]')?.setAttribute('hidden', '');
    // Co-op: only the host restarts (relayed; every peer resets in place); the others wait.
    const result = recorder?.finish({ reached }), receipt = result ? finishResult(result) : null;
    parent.classList.add('is-ended');
    endScreen = createEndScreen(parent, { round: reached, result, receipt, players: endPlayers(), stage:{renderer,origin:spawnPoint.origin,angles:spawnPoint.angles,trace:r=>clip.trace(r)}, restart: coop ? (coop.isHost ? 'host' : 'waiting') : 'solo',
      onAction: action => { if (action === 'restart' && coop?.isHost) { coop.restartRequest(); resetMatch?.(); return; } (canvasEl ?? parent).dispatchEvent(new CustomEvent('codcity:match-exit', { bubbles: true, detail: { action } })); } });
  }
  function endPlayers() {
    const presented = presentation?.players?.() ?? [];
    const live = new Map();
    for (const remote of coop?.session?.remotes?.values?.() ?? []) if (remote.state?.appearance) live.set(remote.id, remote.state.appearance);
    const me = identity ?? {};
    const local = coop?.localId ?? 'local';
    const people = presented.map(player => ({
      ...player,
      appearance: player.appearance ?? live.get(player.id) ?? (player.id === local ? me.appearance : null),
    }));
    if (!people.some(player => player.id === local) && (me.name || me.appearance)) {
      people.unshift({ id: local, name: me.name, clan: me.clan, nameStyle: me.nameStyle, appearance: me.appearance });
    }
    return postGamePlayers(people);
  }
  const bannerIcons = new Map();
  function bannerIcon(shader) {
    if (!bannerIcons.has(shader)) {
      let url = null;
      try {
        const image = session.materialImage(shader), canvas = document.createElement('canvas');
        canvas.width = image.width; canvas.height = image.height;
        canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(image.rgba), image.width, image.height), 0, 0);
        url = canvas.toDataURL();
      } catch { /* shader not decodable: text only */ }
      bannerIcons.set(shader, url);
    }
    return bannerIcons.get(shader);
  }
  // Banner, dog-spawn flash and dog-round marker, refreshed every frame.
  function renderHudEvents() {
    if (!hud) return;
    const v = hudEvents.view(), banner = hud.querySelector('[data-banner]');
    if (banner) {
      const text = v.banner?.text ?? '', icon = v.banner?.icon ? bannerIcons.get(v.banner.icon) : null;
      if (banner.dataset.text !== text) { banner.dataset.text = text; banner.hidden = !text; banner.querySelector('[data-banner-text]').textContent = text; }
      const img = banner.querySelector('[data-banner-icon]');
      if ((img.dataset.src ?? '') !== (icon ?? '')) { img.dataset.src = icon ?? ''; img.hidden = !icon; if (icon) img.src = icon; }
    }
    const flash = hud.querySelector('[data-flash]'), p = pmove?.getState().position;
    // A spawn flash fades with time and with distance (lightning at the origin).
    const strength = p ? Math.max(0, ...v.flashes.map(f => f.strength * Math.max(0, 1 - Math.hypot(...f.origin.map((n, i) => n - p[i])) / 1500))) : 0;
    if (flash) flash.style.opacity = (strength * .55).toFixed(3);
  }
  const PERK_SHADERS = { specialty_armorvest: 'specialty_juggernaut_zombies', specialty_quickrevive: 'specialty_quickrevive_zombies', specialty_fastreload: 'specialty_fastreload_zombies', specialty_rof: 'specialty_doubletap_zombies' };
  const perkIcons = new Map();
  function perkIcon(perk) {
    if (!perkIcons.has(perk)) {
      let url = null;
      try {
        const image = session.materialImage(PERK_SHADERS[perk]), canvas = document.createElement('canvas');
        canvas.width = image.width; canvas.height = image.height;
        canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(image.rgba), image.width, image.height), 0, 0);
        url = canvas.toDataURL();
      } catch (error) { console.error(error); }
      perkIcons.set(perk, url);
    }
    const url = perkIcons.get(perk), el = document.createElement(url ? 'img' : 'span');
    if (url) { el.src = url; el.alt = PERKS[perk].name; } else el.textContent = PERKS[perk].short;
    el.title = PERKS[perk].name;
    const slot=document.createElement('span');slot.className='perk-slot';slot.append(el);return slot;
  }
  let loading = null, loadingFraction = 0;
  const setLoading = (text, fraction = null) => { if (fraction !== null) loadingFraction = fraction; loading?.progress(loadingFraction, text); };
  return {
    id: KINO_PREVIEW_STAGE.id,
    previewStage: KINO_PREVIEW_STAGE,
    // Keep these acceptance flags conservative until the end-to-end browser
    // run is recorded; the local-development gate is the only waived path.
    capabilities: { originalWorldRendered: true, materialsBound: true, animatedViewmodel: true, playerCollision: true, combatLoop: false, originalActorsRendered: false, networked: true, playlists: ['zombies'], campaignTriggers: false },
    movement,
    interactables,
    viewPolicy() { return viewPolicyForMatch(matchConfig ?? {}); },
    // netLink: a match-net.mjs link; local split-screen play passes one per player.
    async initialize(config, slice, { canvas, preview = false, test = {}, onResult = () => null, netLink = matchNet() } = {}) {
      identity = config?.player ?? null;
      matchConfig = config ?? null;
      const newRecorder = () => { presentation?.dispose(); presentation=createMatchPresentation(config.player,netLink); return createMatchRecorder({ mode: 'zombies', map: 'Kino der Toten', partySize: netLink?.players?.length ?? 1, assisted: test.unlimitedPoints === true }); };
      recorder = newRecorder(); finishResult = onResult;
      if (config.mode !== 'zombies' || config.mapId !== 'zombie_theater') throw new Error('This adapter only runs Kino der Toten.');
      if (typeof document !== 'undefined' && !document.querySelector('link[data-kino-hud]')) { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./kino-hud.css', import.meta.url).href; link.dataset.kinoHud = ''; document.head.append(link); }
      if (canvas?.parentElement) { canvas.parentElement.insertAdjacentHTML('beforeend', hudMarkup()); hud = canvas.parentElement.querySelector('.kino-hud'); hitFeedback = createDamageFeedback(hud); }
      if (typeof document !== 'undefined') { loading = showLoadingScreen({ title: 'Kino der Toten', mode: 'ZOMBiES · PREVIEW' }); setLoading('Verifying original data…', .02); }
      THREE = await import('../vendor/three/three.module.js');
      const manifestResponse = await fetch('/api/native-kino', { cache: 'no-store' });
      if (!manifestResponse.ok) throw new Error('The verified native Kino manifest is unavailable. Run node tools/verify-native-database.mjs.');
      const manifest = await manifestResponse.json();
      // Code-owned extra cue descriptors refer only to existing protected PAK ranges.
      const cues=await fetch('/build/kino-audio-cues.json').then(r=>r.ok?r.json():null).catch(()=>null);
      if(cues?.schema===1&&Array.isArray(cues.banks)&&cues.aliases)manifest.sounds={banks:[...new Set([...(manifest.sounds?.banks??[]),...cues.banks])],aliases:{...manifest.sounds?.aliases,...cues.aliases}};
      if (!manifest.mapEnts || !manifest.movement) throw new Error('The native Kino manifest predates map entities/movement. Re-run node tools/verify-native-database.mjs.');
      stats = await loadKinoWeaponStats();
      const kinoMap = sharedBoxMap(await loadKinoMap(),stats); kinoMapRef = kinoMap;
      const displayName = id => weaponDisplayName({ id, name: id });
      session = await loadNativeKinoSession(manifest, { retainExecutables: true, onProgress: p => setLoading((STAGES[p.stage] ?? p.stage) + (p.total ? ` ${p.completed + 1}/${p.total}` : '') + '…', p.stage === 'zone' ? .05 + .35 * p.completed / p.total : p.stage === 'world-stream' ? .45 + .35 * p.completed / p.total : null) });
      if (disposed) throw new Error('Match cancelled.');
      const [world, entities] = await Promise.all([session.loadWorld(), session.loadEntities()]);
      const startingPoints = zombieStartingPoints(session.stringTable('mp/zombiemode.csv'), 1, 1);
      setLoading('Starting original movement routines…', .85);
      const [moduleBytes, wasmBinary] = await Promise.all([verifiedNativeBytes(manifest.movement.module), verifiedNativeBytes(manifest.movement.wasm)]);
      const factory = await importVerifiedModule(moduleBytes), runtime = await factory({ wasmBinary, locateFile: () => manifest.movement.wasm.route });
      nativeMovement = createNativeMovement(runtime, session.executables.dol, session.executables.rel);
      // Co-op: the lobby's zombies match (host runs the AI); each player takes the next initial_spawn_points struct.
      const net = netLink, coopNet = isKinoCoopNet(net) ? net : null, coopIndex = coopNet ? Math.max(0, coopNet.players.findIndex(p => p.id === coopNet.you)) : 0;
      colors = createPlayerColorSender(coopNet ? data => coopNet.relay('color', data) : null, readStoredPlayerColor(globalThis.localStorage));
      colors.announce();
      const coopHost = !coopNet || coopNet.players.find(p => p.id === coopNet.you)?.host !== false;
      const spawn = entities.spawns[coopIndex % entities.spawns.length]; spawnPoint = spawn;
      // World + script_brushmodel clipping (doors, boards, clips) with the
      // original CM_BoxTrace / CM_TransformedBoxTrace.
      clip = createEntityCollision({ traceWorld: r => session.trace(r), traceModel: r => session.traceModel(r), brushModels: world.brushModels, anglesToAxis });
      for (const e of kinoMap.brushEntities ?? []) clip.add('brush:' + e.model, { model: e.model, origin: e.origin, angles: e.angles });
      // world.triggers: original trigger volumes (brush-model bounds at the entity).
      const mapTriggers = createMapTriggers({ entities: entities.entities, brushModels: world.brushModels });
      const trace = request => clip.trace(request);
      pmove = createKinoPmove({ trace, accelerate: input => nativeMovement.accelerate(input), clipVelocity: (v, n) => nativeMovement.clipVelocity(v, n), spawn,
        // The weapon's original move scale, times an active shock's bg_shock_movement.
        weaponSpeedScale: ads => { const s = inventory.current?.stats, m = shock.state().movement; if (!s) return m; return (ads && s.adsMoveSpeedScale > 0 ? s.adsMoveSpeedScale : s.moveSpeedScale > 0 ? s.moveSpeedScale : 1) * m * (ads ? pillRun?.adsScale ?? 1 : 1); } });
      setLoading('Loading original weapons…', .9);
      rigs = createRigLibrary(THREE, config.player.appearance, { session, stats });
      const first = await rigs.load(START_WEAPON);
      for (const id of ['knife_zm', 'frag_grenade_zm']) void rigs.load(id).catch(error => console.warn(`${id} viewmodel unavailable:`, error.message));
      setLoading('Building original map renderer…', .95);
      renderer = createKinoRenderer(THREE, canvas, { world, worldspawn: entities.worldspawn, viewmodel: first.rig });
      void createOperatorBodies({THREE,scene:renderer.scene,canvas,appearance:config.player.appearance,groundTrace:request=>clip.trace(request),onEmoteState:hidden=>renderer.setWeaponHidden(hidden),onError:error=>console.warn('Operator visual unavailable:',error.message)}).then(value=>{if(disposed)value.dispose();else operatorBodies=value;}).catch(error=>console.warn('Operator body unavailable:',error.message));
      placeNativeSkybox({ renderer, session, worldspawn: entities.worldspawn });
      const statics = await placeNativeStaticModels({ renderer, session, world, skip: p => isToolModelName(p.name) && !isCurtainStatic(p), loose: p => isCurtainStatic(p) });
      effects = createKinoEffects({ THREE, scene: renderer.scene }); shock = createShellshock(await loadKinoShocks());
      // Original Wii sounds (verified banks); warm the starting weapon and the common cues.
      audio = createKinoAudio({ session });
      audio?.warm([...Object.values(stats[START_WEAPON]?.sounds ?? {}), SND.purchase, SND.deny, SND.zombieAmbient, SND.zombieAttack, SND.zombieDeath, SND.boardRepair, SND.boardBreak,
        // Round stings are long stereo streams: decode them before the first round so they are never dropped as stale.
        ...Object.values(SND)]);
      bottleView = createPerkBottleView({ library: rigs, sound: alias => audio?.play(alias, { group: 'perk-bottle' }),
        warmSounds: aliases => audio?.warm(aliases), stopSounds: () => audio?.stopGroup('perk-bottle'),
        onError: (id,error) => console.warn(`Perk bottle ${id} unavailable:`, error.message) });
      for (const id of PERK_BOTTLES) void bottleView.warm(id);
      // script_brushmodel entities (boards, doors, debris, screens) at their
      // MapEnts placement; the world renderer no longer draws them at 0,0,0.
      for (const e of kinoMap.brushEntities ?? []) {
        const entity = { classname: 'script_brushmodel', ...e };
        if (!keepBrushVisible(entity, { world, map: 'zombie_theater', traceModel: request => session.traceModel(request) })) continue;
        const inst = renderer.addBrushModel(e.model); inst.setPose(e.origin, e.angles, !e.hidden);
        brushes.set(e.model, { entity: e, instance: inst });
      }
      const scriptCurtains = entities.entities.filter(e => e.classname === 'script_model' || e.classname === 'misc_model');
      curtain = createTheaterCurtain({
        entities: [...(kinoMap.brushEntities ?? []), ...scriptCurtains],
        statics: statics.loose ?? [],
        brushModels: world.brushModels,
        map: 'zombie_theater',
        poseBrush: (model, origin, angles, visible) => brushes.get(model)?.instance?.setPose(origin, angles, visible),
      });
      for (const piece of curtain.pieces) if (piece.kind === 'prop' && piece.prop) {
        session.loadProp(piece.prop).then(data => {
          if (disposed || !data) return;
          piece.instance = renderer.addProp(data);
          curtain.present();
        }, error => console.warn(`Theater curtain ${piece.prop} is unavailable:`, error.message));
      }
      curtain.present();
      // The match's gameplay systems from the original scripts + MapEnts. A
      // co-op restart rebuilds them in place (resetMatch), so everything starts
      // over without reloading the map.
      const equippable = id => zombieWeaponEquippable(stats, id);
      const buildSystems = () => {
      curtain?.reset();
      interactables.length = 0;
      offhand = createOffhand(stats);
      weaponMovement.reset();
      offhand.equipFrags();
      interactables.push(...createWallBuys(kinoMap, { displayName, equippable: id => id === 'frag_grenade_zm' || id === 'bowie_knife_zm' && !!stats[id] || stats[id]?.viewmodelRig === true }));
      // Unlimited points is a loopback test toggle only (preview = server-attested dev unlock).
      economy = createKinoEconomy({ start: startingPoints, unlimited: preview === true && test.unlimitedPoints === true });
      projectiles?.clear();
      projectiles=createWeaponProjectiles({trace:shotTrace,onMove:p=>effects?.energy(p.start,p.end,/upgraded/.test(p.weapon)),onImpact:p=>{
        effects?.energyImpact(p.origin,/upgraded/.test(p.weapon));
        if(coop&&!coop.isHost)return;
        if(p.actor){const r=ai?.damageActor(p.actor.actorId,{amount:p.stats.damage,weapon:p.weapon,mod:'MOD_PROJECTILE',hitLocation:p.actor.hitLocation,point:p.origin,...(p.owner&&p.owner!==coop?.localId?{playerId:p.owner}:{})});if(!p.owner||p.owner===coop?.localId){feedback?.hit(r?.killed,p.actor.hitLocation);if(r?.killed)recorder?.kill(p.actor);}else if(r?.killed)coop?.grenadeResult(p.owner,{hits:1,kills:1});}
        blast({weapon:p.weapon,origin:p.origin.map((n,i)=>n+p.normal[i]*2),radius:p.stats.explosionRadius,inner:p.stats.explosionInnerDamage,outer:p.stats.explosionOuterDamage,mod:'MOD_PROJECTILE_SPLASH',owner:p.owner});
      }});
      inventory = createInventory({ stats, wiiCarry: true, trace: request => shotTrace(request),onProjectile:p=>{projectiles.launch({...p,owner:coop?.localId??null});coop?.projectile({weapon:p.weapon,origin:p.origin,dir:p.dir});}, onShot: shot => { lastShot = shot; debugFire.shot(shot); renderer?.muzzleFlash(shot.weapon, shot); fire('player_fire', { origin: shot.origin, dir: shot.dir, weapon: shot.weapon }); const s = stats[shot.weapon]?.sounds; cueGunshot({ retailAudio: audio, alias: s?.fireSoundPlayer ?? s?.fireSound, gunAudio: guns.get(), weapon: shot.weapon, local: true }); } });
      inventory.give(START_WEAPON);
      // Mystery Box, power and Pack-a-Punch.
      power = createKinoPower(kinoMap);
      pap = createPackAPunch({ map: kinoMap, stats, power, equippable, displayName });
      box = createMysteryBox({ map: kinoMap, equippable, displayName });
      box.setPackAPunchWeapon(() => pap.currentWeapon);
      interactables.push(...box.interactables, power.interactable, pap.interactable);
      barriers = createBarriers({ windows: kinoMap.windows ?? [], trace: request => session.trace(request), round: () => Math.max(1, round) });
      doors = createDoors({ doors: kinoMap.doors ?? [], power });
      interactables.push(...doors.interactables);
      bottleView?.cancel();
      perks = createPerks({ map: kinoMap, stats, power, solo: !coopNet, bottleReady: id => bottleView.ready(id) });
      pillRun?.dispose();
      pillRun=createPillRun({api:pillApi,ammo:()=>inventory.maxAmmo(),boards:()=>barriers.repairAll({origin:pmove.getState().position}),heal:()=>{perks.player.health=perks.player.maxHealth;},points:n=>economy.setPillScalar(n),consume:p=>{recorder?.activity('pillsPopped');audio?.pillSwallow();onAIEvent('notice',{text:p.name});},notice:text=>onAIEvent('notice',{text}),canSwallow:()=>!gameOver&&!playerHealth.downed&&!coop?.lastStand.out,onEffect:(kind,data={})=>{
        const origin=pmove?.getState?.().position?.slice?.()??spawnPoint?.origin??[0,0,0];
        if(kind==='powerup')ai?.spawnPowerup?.(data.name,origin);
        else if(kind==='activate'&&data.pill?.effect?.slowEnemies)ai?.setPillControl?.({slowSeconds:data.pill.effect.seconds??0});
        else if(kind==='reserveAmmo')inventory.addReserve(data.amount);
        else if(kind==='crawl')ai?.makeCrawlers?.(origin);
        else if(kind==='freeze')ai?.setPillControl?.({freezeSeconds:data.pill?.effect?.seconds??0});
        else if(kind==='teleport')try{pmove.teleport(spawnPoint?.origin??origin);blast({weapon:'frag_grenade_zm',origin,radius:120,inner:180,outer:40,mod:'MOD_PILL_CONCUSSION'});}catch{}
        else if(kind==='allPerks')perks?.grantAll?.();
        else if(kind==='randomPerk')perks?.grantRandom?.();
        else if(kind==='reviveSquad')coop?.reviveAll?.();
        else if(kind==='respinBox')box?.respin?.();
        else if(kind==='end')onAIEvent('notice',{text:`${data.pill?.name??'PiLL'} ended`});
      }});
      // Every co-op peer places the same cabinet, not one at their own spawn.
      pillDispenser?.dispose();pillDispenser=createPillDispenser({THREE,scene:renderer.scene,spawn:entities.spawns[0],trace:r=>clip.trace(r),run:pillRun,collision:clip});
      if(pillDispenser)interactables.push(pillDispenser.interactable);
      interactables.push(...perks.interactables);
      // Traps (4 electric + fire), the stage teleporter and thrown offhands.
      traps = createTraps({ map: kinoMap, power, brushModels: world.brushModels });
      interactables.push(...traps.interactables);
      teleporter = createTeleporter({ map: kinoMap, power });
      interactables.push(...teleporter.interactables);
      throwables = createThrowables({ stats, trace: request => clip.trace(request), targets: () => ai?.state?.actors ?? [],
        onTrigger: e => audio?.play('claymore_activated_SP', { position: e.origin }),
        onBounce: e => audio?.play(SND.grenadeBounce, { position: e.origin, minInterval: .08 }),
        onLand: e => { if (e.name === 'zombie_cymbal_monkey') fire('cymbal_monkey_land', { id: e.id, origin: e.origin }); },
        onExplode: e => { effects?.explosion?.(e.origin); audio?.play(SND.grenadeExplode, { position: e.origin }); if (e.name === 'zombie_cymbal_monkey') fire('cymbal_monkey_explode', { id: e.id, origin: e.origin }); },
        radiusDamage: blast });
      grenadeActions = createGrenadeActions({ stats, offhand,
        onPrepare: ({ name }) => { if (name === 'frag_grenade_zm') audio?.play(SND.grenadePin); },
        onThrow: ({ name, ...request }) => { const id = throwables.throw(name, { ...request, owner: coop?.localId ?? null }); coop?.throwGrenade({ name, ...request }); if (!request.inHand) audio?.play(stats[name]?.sounds?.fireSoundPlayer ?? SND.grenadeThrow); fire('offhand_throw', { id, weapon: name }); } });
      audio?.warm([SND.grenadePin, SND.grenadeThrow, SND.grenadeBounce, SND.grenadeExplode, SND.gearRun, SND.gearSprint, SND.gearLand]);
      // zombie_theater_movie_screen.gsc: the stage curtain clip goes NotSolid at power_on.
      // The visual curtain is already drawn; power starts o_zombie_theatre_curtain.
      power.onPower(() => {
        curtain?.powerOn();
        for (const e of kinoMap.brushEntities ?? []) if (e.targetname === 'theater_curtains_clip') clip.set('brush:' + e.model, { solid: false });
      });
      doors.onOpen(g => { fire('door_open', { target: g.target, flags: g.triggers.flatMap(t => t.flags) }); for (const f of g.triggers.flatMap(t => t.flags)) fire('zone_flag', { flag: f }); });
      power.onPower(() => fire('power_on', {}));
      };
      buildSystems();
      const fireTrap = traps?.view().find(t => t.type === 'fire');
      if (fireTrap?.fx?.length) trapFire = effects.flameField(fireTrap.fx);
      if (manifest.props) { setLoading('Placing original Mystery Box, power and Pack-a-Punch models…', .97); props = await createPropScene(); }
      // AI module (web/game/ai/zombies-ai.mjs, owned by the AI thread). Missing
      // module = no zombies; a failing module is reported and the game goes on.
      let actorData = null;
      try {
        actorData = await loadKinoActorData();
        actorService = createActorService({ THREE, scene: renderer.scene, session, actors: actorData, makeTexture: renderer.makeTexture, materialPresentation: renderer.materialPresentation, eyeTracers: true });
      } catch (error) { console.error('Original actors are unavailable.', error); }
      if (coopNet) {
        setLoading('Joining co-op match…', .98);
        const [playerMotion, zombieMotions] = await Promise.all([loadMpPlayerMotion().catch(error => { console.error(error); return null; }), coopHost ? null : loadKinoCoopMotions().catch(error => { console.error(error); return null; })]);
        coop = createKinoCoop({ net: coopNet, actors: actorService, playerMotion, zombieMotions, game: {emote:()=>operatorBodies?.emote,weaponFinish:()=>shown?.finishId,
          appearance:config.player.appearance,playerColor:()=>colors.pc,visualBodyReady:id=>operatorBodies?.ready(id),
          interactables, ai: () => ai, box: () => box, barriers: () => barriers, economy: () => economy, inventory: () => inventory, perks: () => perks, ctx,
          damageLocal: (amount, info) => damagePlayer(amount, info),
          receiveGrenade: (request, owner) => { const { name, ...flight } = request; throwables.throw(name, { ...flight, owner }); },
          receiveProjectile:(request,owner)=>projectiles?.launch({...request,stats:stats[request.weapon],owner}),
          onGrenadeResult: ({ hits, kills }) => { for (let i = 0; i < kills; i++) recorder?.kill(); if (hits) feedback?.hit(kills > 0, 'torso_upper'); },
          // A powerup the host's player or AI grabbed: this player's banner and share of it.
          onPowerup: (name, collector) => { onAIEvent('powerup', { name, collector }); if (name === 'full_ammo') { inventory.maxAmmo(); offhand.maxAmmo(); } if (name === 'fire_sale') box?.fireSale(30); },
          onDown: () => { inventory.lastStand(); fire('player_downed', { selfRevive: false, coop: true }); if (ai) { try { ai.onPlayerDowned(); } catch (error) { console.error(error); } } else fire('player_down_coop', { player: 'local' }); },
          onRevived: by => { inventory.endLastStand(); playerHealth.downed = false; perks.player.health = perks.player.maxHealth; fire('player_revived', { by }); },
          onBleedOut: () => { playerGuns?.onDeath(); fire('player_bled_out', {}); },
          // zombiemode spectator respawn: back at the start with the M1911, points kept.
          onRespawn: () => { grenadeActions.cancel(); offhand.equipFrags(); inventory.endLastStand(); for (const w of inventory.weapons) inventory.take(w.name); inventory.give(START_WEAPON); try { pmove.teleport(spawnPoint.origin); } catch (error) { console.error(error); } playerHealth.downed = false; perks.player.health = perks.player.maxHealth; fire('player_respawned', {}); },
          onSnapshot: snap => { if (snap?.curtain) curtain?.apply(snap.curtain); else if (snap?.power) curtain?.catchUp(); },
          worldSnapshot: () => ({ power: !!power?.on, curtain: curtain?.state ?? null }),
          roundStart: r => onAIEvent('round_start', { round: r }),
          roundComplete: r => recorder?.round(r),
          onHitResult: hit => { feedback?.hit(hit.killed, hit.hitLocation); if (hit.killed) recorder?.kill(hit); },
          gameOver: r => { if (!gameOver) showGameOver(r); },
          restart: () => resetMatch?.(),
        } });
      }
      playerGuns = createPlayerGunDrops({
        mode: 'zombies', trace: request => session.trace(request), net: coopNet ?? null, localId: coopNet?.you ?? 'local', inventory,
        pose: () => { const p = pmove.getState(); return { position: p.position, yaw: lastCamera?.yaw ?? 0, pitch: lastCamera?.pitch ?? 0, eyeHeight: p.eyeHeight, alive: !gameOver && !coop?.lastStand?.out, downed: !!playerHealth.downed }; },
      });
      gunView = createGunDropView({ THREE, scene: renderer.scene, trace: request => session.trace(request), loadGun: async drop => {
        const name = stats[drop.weapon]?.rig ?? stats[drop.weapon]?.rigStandIn ?? drop.weapon;
        const entry = await rigs.load(name, { finish: drop.finish && drop.finish !== 'standard' ? drop.finish : null, world: true });
        return { root: entry.rig.root, dispose: () => entry.dispose() };
      } });
      const buildAI = async () => { try {
        const mod = actorService && coopHost ? await loadAIModule('zombies') : null;
        if (mod?.createAI) {
          const paths = await fetch('/build/kino-paths.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null, () => null);
          const world = {
            version: AI_HOOK_VERSION, THREE, scene: renderer.scene, makeTexture: renderer.makeTexture, actors: actorService, actorData, session,
            trace: request => clip.trace(request), traceWorld: request => session.trace(request), map: kinoMap, paths, entities: entities.entities, triggers: mapTriggers,
            barriers: { windows: barriers.windows, tear: (index, count) => barriers.tear(index, count), repairAll: (options = {}) => barriers.repairAll({ origin: options.origin ?? pmove.getState().position, onDone: options.onDone }) },
            // full_ammo_powerup walks GetWeaponsList: both slots and the offhands.
            inventory: { maxAmmo: () => [...inventory.maxAmmo(), ...offhand.maxAmmo()] },
            box: { get moves() { return box.moves; }, fireSale: seconds => box.fireSale(seconds), get fireSaleActive() { return box.fireSaleActive; } },
            // Active trap volumes, polled by the AI each tick.
            traps: { active: () => traps.active() },
            teleporter: { get teleporting() { return teleporter.teleporting; } },
            zoneFlags: () => new Set(doors.flags), power: { get on() { return power.on; } },
            player: { state: () => { const s = pmove.getState(); return { position: s.position, eyeHeight: s.eyeHeight, stance: s.stance, velocity: s.velocity, health: perks.player.health, maxHealth: perks.player.maxHealth, downed: playerHealth.downed, targetable: !coop?.lastStand.out && !pillRun?.untargeted }; }, damage: damagePlayer,
              // ShellShock(name, seconds): original shock/*.shock values (default "explosion").
              shellshock: (seconds, name) => shock.start(seconds, name) },
            perks: { has: p => perks.has(p), playerDowned: () => perks.playerDowned(ctx()) },
            economy: { add: (points, reason) => { economy.add(points, reason); if (TEAM_POWERUP_REASONS.includes(reason)) coop?.awardAll(points, reason); }, get points() { return economy.points; } },
            ...(coop ? coop.aiWorld : {}),
            on, emit: (event, data) => onAIEvent(event, data), random: Math.random,
          };
          ai = validateAIInstance(await mod.createAI(world));
          if (ai?.snapshot) {
            const rawSnapshot = ai.snapshot.bind(ai);
            ai.snapshot = () => ({ ...rawSnapshot(), power: !!power?.on, curtain: curtain?.state ?? null });
          }
        }
      } catch (error) { console.error('AI module failed to start; continuing without zombies.', error); ai = null; } };
      await buildAI();
      // Co-op restart (the host's Restart, relayed to every peer): the same match
      // starts over in place - systems, boards, doors, AI, last stand, spawn.
      resetMatch = async () => {
        recorder = newRecorder(); hud?.parentElement?.classList.remove('is-ended');
        try { ai?.dispose(); } catch (error) { console.error(error); } ai = null;
        try { endScreen?.dispose(); } catch {} endScreen = null;
        gameOver = false; lastStep = null; round = 0; notice = ''; noticeUntil = 0; useHeld = 0; barrierStates = null; pendingActorHits.length = 0;
        const roundEl = hud?.querySelector('[data-round]'); if (roundEl) { roundEl.hidden = true; roundEl.textContent = ''; }
        for (const [model, b] of brushes) { b.instance?.setPose(b.entity.origin, b.entity.angles, !b.entity.hidden); clip.set('brush:' + model, { origin: b.entity.origin, angles: b.entity.angles, solid: true }); }
        playerHealth.downed = false; playerHealth.lastDamage = -Infinity;
        buildSystems();
        if (shown) renderer.setViewmodel(null); shown = null; shownWeapon = null; presenting = null; started = false; selectedOffhand = null; shownGrenadeSerial = 0; shownGrenadePhase = 'idle'; knifeSwinging = false;
        try { pmove.teleport(spawnPoint.origin); } catch (error) { console.error(error); }
        coop?.reset();
        await buildAI();
        hud?.querySelector('[data-capture]')?.removeAttribute('hidden');
        fire('match_restart', {});
      };
      shown = first; shownWeapon = START_WEAPON;
      this.entities = entities.entities; this.session = session;
      loading?.progress(1, 'Ready'); loading?.done(); loading = null;
      hud?.querySelector('[data-capture]')?.removeAttribute('hidden');
      feedback = createCombatFeedback(hud);
      const yaw = spawn.angles[1] * Math.PI / 180, v = first.motion.pack.variant;
      this.report = { stage: KINO_PREVIEW_STAGE.id, spawn: pmove.spawn, render: renderer.stats, entities: entities.entityCount, startingPoints: economy.points, unlimitedPoints: economy.unlimited, gameplayReady: false };
      if (typeof window !== 'undefined' && preview === true && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) window.__codCityKino = {
        fire: () => debugFire.fire(),
        // Original sounds: verified aliases, decode one (rate, samples per variant).
        sounds: () => session.sounds, loadSound: alias => session.loadSound(alias).then(list => list.map(d => [d.rate, d.pcm.length])), audioState: () => audio?.context.state ?? null,
        presentation: () => ({ grenade: grenadeActions.state, audio: audio?.diagnostics, aimed: !!shown?.viewmodel.aimHold }),
        // Co-op state for two-tab tests.
        coop: () => coop && { isHost: coop.isHost, you: coop.localId, lastStand: coop.lastStand.state, bleedout: +coop.lastStand.bleedout.toFixed(1), reviving: coop.lastStand.reviving, players: coop.session.players(), drawnZombies: coop.view?.count ?? null, round: coop.isHost ? round : coop.round, points: economy.points, weapons: inventory.state.slots, hint: coop.hint(pmove.getState().position) },
        report: this.report,
        state: () => ({ player: pmove.getState(), weapon: inventory.state, weapons: inventory.weapons, points: economy.points, traces: pmove.traces, lastShot, impacts: renderer.stats.impacts ?? 0, viewmodel: { weapon: shownWeapon, action: shown?.viewmodel.action, clip: shown?.viewmodel.clip?.name }, focus: focus?.label ?? null, camera: lastCamera && { yaw: lastCamera.yaw, pitch: lastCamera.pitch }, offhand: offhand.all }),
        // Loopback-only test hook (preview implies the server-attested dev unlock).
        give: name => inventory.give(name), setViewmodelOffset: (x, y, z) => renderer.setViewmodelOffset(x, y, z),
        teleport: origin => pmove.teleport(origin), interactables: () => interactables.map(i => ({ kind: i.kind, label: i.label, origin: i.origin, enabled: i.enabled ? i.enabled(ctx()) : true })), offhand: () => offhand.all,
        doors: () => doors.state, zoneFlags: () => [...doors.flags],
        ai: () => ai?.state ?? null, health: () => ({ ...perks.player, downed: playerHealth.downed }),
        // Loopback test: place an original actor in its bind pose (actor service check).
        spawnTestActor: (model = 'c_ger_honorguard_body1_zt', attachments = ['c_ger_zombie_head1'], origin, yaw = 0) => actorService.spawn({ model, attachments, origin: origin ?? pmove.getState().position.map((n, i) => i === 0 ? n + 80 : n), yaw }).then(h => ({ id: h.id, bones: h.skeleton.names.length })),
        actorHit: (start, end) => actorService.hitTest(start, end),
        tearBoards: (index, count = 6) => barriers.tear(index, count), barriers: () => barriers.state, windows: () => barriers.windows.map(w => ({ name: w.name, origin: w.origin, angles: w.angles, trigger: w.triggerPos, states: w.chunks.map(c => c.state) })),
        traps: () => traps?.state ?? null, teleporter: () => teleporter?.state ?? null, thrown: () => throwables?.live ?? [],
        giveOffhand: name => offhand.giveStart(name), powerOn: () => power.interactable.use(ctx()),
        perks: () => perks.state, damage: amount => damagePlayer(amount, { mod: 'MOD_MELEE', attacker: 'test' }), gameOver: () => gameOver,
        box: () => box.state, boxEligible: () => box.eligible(ctx()), pap: () => pap.state, power: () => ({ on: power.on, packAPunchOn: power.packAPunchOn, curtain: curtain?.state ?? null }), props: () => props?.loaded ?? [],
      };
      return { controllerSettings: { fixedStep: 1 / 60, maxSteps: 6, yaw, pitch: 0, hipFov: 65, adsFov: v.adsZoomFov?.[0] || 65, adsInSeconds: (stats[START_WEAPON].adsTransInTime || v.timingMs.adsIn) / 1000, adsOutSeconds: (stats[START_WEAPON].adsTransOutTime || v.timingMs.adsOut) / 1000 }, players: [] };
    },
    step(command, dt, rules, frame) {
      if (gameOver) return;
      recorder?.tick(dt);
      presentation?.tick(dt,inventory.current?.name);
      for (const hit of inventory.takeHits()) { cueCityStrike({ retailAudio: audio, gunAudio: guns.get(), weapon: hit.weapon, hit, sounds: stats?.[hit.weapon]?.sounds }); if (hit.actor) { pendingActorHits.push(hit); if (hit.point) effects?.blood?.(hit.point); } else renderer.addImpact(hit); }
      updateFocus(frame.state, frame.camera); lastCamera = frame.camera;
    },
    render(frame) {
      if (!renderer) return;
      const now = performance.now(), dt = lastRender === null ? 0 : Math.min(.25, Math.max(0, (now - lastRender) / 1000)); lastRender = now;
      props?.update();
      pillDispenser?.update(dt);renderer.setPillPresentation(shown?.hands?.palm,pillRun?.animation??0,pillRun?.color);
      trapFire?.setActive(traps?.view().some(t => t.type === 'fire' && t.phase === 'active'));
      if (ai) try { ai.render(dt); } catch (error) { console.error(error); }
      try { gunView?.sync(playerGuns?.snapshot() ?? [], frame.camera); } catch (error) { console.error(error); }
      coop?.render(dt);
      const wear = (base, pc) => wornAppearance(base, pc, { teams: false, team: 0 });
      operatorBodies?.step(dt,{...pmove.getState(),appearance:wear(identity?.appearance,colors.pc),yaw:(frame.camera.yaw??0)*180/Math.PI,viewForward:frame.camera.forward,thirdPerson:!!frame.camera.showBody,weapon:inventory?.current?.name,paused:frame.viewmodel.command.active===false,ads:frame.viewmodel.command.ads,firing:frame.viewmodel.command.fire,perks:perks?.owned??[],out:gameOver||!!coop?.lastStand.out,dead:!!(gameOver||coop?.lastStand.out)},(coop?.visualPlayers()??[]).map(r=>{const look=moderateRemoteBody(r,{id:r.id,name:r.name,clan:r.clan||''});return {...look,appearance:wear(look.appearance,look.pc)};}));
      operatorBodies?.step(dt,{...pmove.getState(),appearance:wear(identity?.appearance,colors.pc),yaw:(frame.camera.yaw??0)*180/Math.PI,viewForward:frame.camera.aimForward??frame.camera.forward,weapon:inventory?.current?.name,thirdPerson:frame.camera.thirdPerson===true&&frame.camera.thirdPersonAllowed===true,paused:frame.viewmodel.command.active===false,ads:frame.viewmodel.command.ads,firing:frame.viewmodel.command.fire,perks:perks?.owned??[],out:gameOver||!!coop?.lastStand.out,dead:!!(gameOver||coop?.lastStand.out)},(coop?.visualPlayers()??[]).map(r=>{const look=moderateRemoteBody(r,{id:r.id,name:r.name,clan:r.clan||''});return {...look,appearance:wear(look.appearance,look.pc)};}));
      for(const [id,remote]of coop?.session.remotes??[])if(operatorBodies?.ready(id))remote.handle?.setVisible(false);
      if (barriers) for (const w of barriers.windows) for (const c of w.chunks) brushes.get(c.model)?.instance?.setPose(c.pose.origin, c.pose.angles, c.state !== 'destroyed');
      if (doors) for (const g of doors.groups) if (g.open) for (const p of g.pieces) brushes.get(p.model)?.instance?.setPose(p.pose.origin, p.pose.angles, true);
      curtain?.present();
      effects?.update(dt);
      const cameraFrame={...frame.camera,viewmodelFov:viewmodelFov(shownWeapon,viewAds)};
      renderer.render(endScreen?.camera(cameraFrame,dt) ?? cameraFrame);
      if (audio && frame.camera.position && frame.camera.forward) {
        audio.listen(frame.camera.ear ?? frame.camera.position, frame.camera.forward);
        guns.listen(frame.camera.ear ?? frame.camera.position, frame.camera.forward);
      const eyeFrame = { ...frame.camera, viewmodelFov: viewmodelFov(shownWeapon, viewAds) };
      const cameraFrame = endScreen?.camera(eyeFrame, dt) ?? presentCamera(eyeFrame, { trace: request => session?.trace?.(request) });
      renderer.render(cameraFrame);
      const ear = frame.camera.eye ?? frame.camera.position, earForward = frame.camera.aimForward ?? frame.camera.forward;
      if (audio && ear && earForward) {
        audio.listen(ear, earForward);
        guns.listen(ear, earForward);
        // Zombie vocals: the nearest live zombie groans every 1.5-3.5 s.
        if (now >= nextVocal && ai?.state) {
          nextVocal = now + 1500 + Math.random() * 2000;
          const p = frame.camera.position, live = (ai.state.actors ?? []).filter(a => a.state !== 'dead');
          const z = live.sort((a, b) => Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) - Math.hypot(b.pos[0] - p[0], b.pos[1] - p[1]))[0];
          if (z && Math.hypot(z.pos[0] - p[0], z.pos[1] - p[1]) < 1400) audio.play(z.kind==='zombie'&&z.cycle==='sprint'?SND.zombieSprint:enemySound(z.kind,'ambient'), { position: [z.pos[0], z.pos[1], z.pos[2] + (z.kind==='zombie'?60:24)], volume: .9 });
        }
      }
      renderHudEvents();
      const pillEl=hud?.querySelector('[data-pill]');if(pillEl){const state=pillRun?.state,text=pillRun?.label??'';pillEl.hidden=!text;if(text&&state){const active=!!state.active,progress=active&&state.duration?Math.max(0,Math.min(1,state.seconds/state.duration)):state.held?1:state.dispensing?.45:0;pillEl.style.setProperty('--pill-color',pillRun.color);pillEl.querySelector('[data-pill-name]').textContent=state.dispensing?'DISPENSING PiLL':state.held?'PiLL READY':state.active?(pillRun.label.split(' · ')[0]??'PiLL ACTIVE'):'PiLL';pillEl.querySelector('[data-pill-state]').textContent=state.dispensing?'Checking your collection…':state.held?'5 / D-pad ← to swallow':active?`${state.seconds}s remaining`:text;pillEl.querySelector('[data-pill-progress]').style.transform=`scaleX(${progress})`;}}
      if (endScreen) endScreen.poll({ wii: inputRef?.wiimote?.state ?? null, pad: inputRef?.ownPad ? inputRef.ownPad() : [...(navigator.getGamepads?.() ?? [])].find(p => p?.connected && p.mapping === 'standard') ?? null });
      const canvasEl = hud?.parentElement?.querySelector('canvas'), filter = shock.filter();
      if (canvasEl && canvasEl.style.filter !== filter) canvasEl.style.filter = filter;
      // Wii pointer: the crosshair follows the pointer.
      const cross = hud?.querySelector('.kino-crosshair'), ptr = frame.camera.pointer;
      feedback?.render(ptr, inventory.state); if (cross) cross.classList.toggle('is-ads', !!frame.viewmodel.command.ads);
      if (cross) { cross.style.left = ptr ? `calc(50% + ${ptr.x * 50}%)` : ''; cross.style.top = ptr ? `calc(50% + ${ptr.y * 50}%)` : ''; }
      const coopHint = coop?.hint(pmove.getState().position) ?? '';
      const w = inventory.state, cur = inventory.current, hint = coopHint || (performance.now() < noticeUntil ? notice : focus ? focus.hint(ctx()) : playerGuns?.hint || barriers?.hint(pmove.getState()) || '');
      const extras = [['frag_grenade_zm', '4 / C · FRAG'], ['zombie_cymbal_monkey', 'T · MONKEY'], ['claymore_zm', 'X · CLAYMORE']].filter(([n]) => offhand.has(n)).map(([n, l]) => `${l}  ${offhand.count(n)}`).join('   ');
      const owned = perks?.owned ?? [];
      const key = [w.weapon, shownWeapon, w.clip, w.stock, economy.points, hint, extras, owned].join(':');
      if (hud && key !== lastHudKey) {
        lastHudKey = key;
        // No held weapon (knuckle crack): the ammo counter is blank.
        for (const el of hud.querySelectorAll('.kino-ammo > b, .kino-ammo > span, .kino-ammo > em')) el.hidden = !w.weapon;
        hud.querySelector('[data-clip]').textContent = w.clip; hud.querySelector('[data-clip]').classList.toggle('empty', w.clip === 0);
        hud.querySelector('[data-stock]').textContent = cur?.stats.unlimitedAmmo ? '∞' : w.stock;
        hud.querySelector('[data-weapon]').textContent = shown?.name ?? '';
        hud.querySelector('[data-offhands]').textContent = extras;
        hud.querySelector('[data-points]').textContent = economy.unlimited ? '∞' : economy.points;
        // Score popups (BO zombies): +points float up beside the score, spends in red.
        if (!economy.unlimited && lastPoints !== null && economy.points !== lastPoints) {
          const delta = economy.points - lastPoints, pop = document.createElement('span'), box = hud.querySelector('.kino-points');
          pop.className = 'kino-points-pop' + (delta < 0 ? ' spend' : ''); pop.textContent = (delta > 0 ? '+' : '') + delta;
          pop.style.setProperty('--dx', (Math.random() * 40 - 10).toFixed(0) + 'px'); box?.append(pop); setTimeout(() => pop.remove(), 1100);
        }
        lastPoints = economy.points;
        const h = hud.querySelector('[data-hint]'); h.hidden = !hint; h.textContent = hint;
        // perk_hud_create: the original specialty_*_zombies shaders, left to right.
        const row = hud.querySelector('[data-perks]');
        if (row.dataset.owned !== owned.join()) { row.dataset.owned = owned.join(); row.replaceChildren(...owned.map(perkIcon).filter(Boolean)); }
      }
    },
    playEmote(id) { return !!operatorBodies?.playEmote?.(id); },
    toggleFlashlight() { return operatorBodies?.toggleFlashlight(); },
    hudSnapshot() {
      const local = pmove?.getState?.();
      const me = identity ?? {};
      const styled = new Map((presentation?.players?.() ?? []).map(p => [p.id, p]));
      const players = [{ id: coop?.localId ?? 'local', name: me.name ?? 'You', clan: me.clan ?? '', color: unpackPlayerColor(colors.pc), you: true, friendly: false, alive: !gameOver, downed: !!playerHealth.downed, position: local?.position ?? null, score: economy?.points ?? 0, kills: 0, deaths: 0, nameStyle: me.nameStyle ?? null, side: 'allies', team: 0 }];
      for (const mate of coop?.session?.teammates?.() ?? []) {
        const person = styled.get(mate.id);
        players.push({ id: mate.id, name: mate.name || person?.name || 'Teammate', clan: person?.clan ?? '', color: unpackPlayerColor(mate.pc), you: false, friendly: !mate.out, alive: !mate.out, downed: !!mate.downed, position: mate.pos, score: mate.points ?? 0, kills: 0, deaths: 0, nameStyle: person?.nameStyle ?? null, side: 'allies', team: 0, ...(mate.crosshair ? { crosshair: mate.crosshair } : {}), ...(mate.pc == null ? {} : { pc: mate.pc }) });
      }
      return { playlist: 'zombies', ffa: true, clock: round ? `ROUND ${round}` : '', scores: null, feed: [], players };
    },
    setCaptured(captured) { hud?.parentElement?.classList.toggle('is-captured', captured); hud?.querySelector('[data-capture]')?.toggleAttribute('hidden', captured || gameOver); if (captured) audio?.resume(); },
    setPlayerColor(hex) { colors.set(hex); },
    thirdPersonAllowed() {
      const link = matchNet();
      if (!link) return null;
      if (link.dedicated) return link.dedicated.snapshot?.thirdPersonAllowed === true;
      return link.thirdPersonAllowed === true;
    },
    applyConsole(values, flags) { renderer?.setPresentation?.(viewmodelConsolePresentation(values, flags)); },
    // Wii input options for the shared FPS input (match-runtime calls this).
    attachInput(input) {
      inputRef = input;
      // Shots and the crosshair follow the pointer: actual horizontal fov from
      // the CoD 4:3 fov convention and the canvas aspect.
      input.setAimGeometry(() => { const c = lastCamera ?? { fov: 65 }, el = hud?.parentElement?.querySelector('canvas'), aspect = el ? el.clientWidth / Math.max(1, el.clientHeight) : 16 / 9; return { hfov: 2 * Math.atan(Math.tan((c.fov ?? 65) * Math.PI / 360) / (4 / 3) * aspect) * 180 / Math.PI, aspect }; });
      const toggle = hud?.querySelector('[data-pointer-mode]');
      attachWiiControls(input, hud);
      let pointerMode = false; try { pointerMode = localStorage.getItem('cod-city:pointer-mode') === '1'; } catch {}
      if (toggle) {
        toggle.checked = pointerMode; input.setPointerMode(pointerMode);
        toggle.addEventListener('click', event => event.stopPropagation());
        toggle.addEventListener('change', () => { input.setPointerMode(toggle.checked); try { localStorage.setItem('cod-city:pointer-mode', toggle.checked ? '1' : '0'); } catch {} });
      }
    },
    dispose() {
      presentation?.dispose();
      if (disposed) return; disposed = true; loading?.done(); loading = null;
      try { endScreen?.dispose(); } catch {} endScreen = null;
      try { ai?.dispose(); } catch (error) { console.error(error); }
      try { playerGuns?.dispose(); gunView?.dispose(); } catch (error) { console.error(error); }
      try { coop?.dispose(); } catch (error) { console.error(error); }
      try { audio?.dispose(); guns.dispose(); } catch (error) { console.error(error); }
      operatorBodies?.dispose(); hitFeedback?.dispose();
      bottleView?.dispose();pillDispenser?.dispose();pillRun?.dispose();projectiles?.clear();
      try { effects?.dispose(); } catch (error) { console.error(error); }
      try { actorService?.dispose(); } catch (error) { console.error(error); }
      try { renderer?.dispose(); } finally { try { rigs?.dispose(); } finally { try { nativeMovement?.dispose(); } finally { session?.dispose(); hud?.remove(); if (typeof window !== 'undefined') delete window.__codCityKino; } } }
    },
  };
}
