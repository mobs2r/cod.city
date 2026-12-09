// Multiplayer map adapter (Nuketown first). The map loads through the
// multiplayer REL's own DB lifecycle (native-mp-session.mjs): original zones,
// GfxWorld, MapEnts spawns and CM collision. Movement runs the original
// PM_Accelerate / PM_ClipVelocity; weapons use the multiplayer WeaponFullDef
// values (build/mp-weapons.json). Viewmodels are the matching Wii Zombies
// rigs standing in until the *_mp viewmodels are decoded (rigStandIn).
// No other players or bots yet: a labelled local preview, gameplayReady false.
import { loadNativeMpSession } from '../runtime/native-mp-session.mjs';
import {mountLocalOperator} from './operator-bodies.mjs';
import {loadKinoWeaponStats} from './kino-adapter.mjs';
import {canonicalWeaponId} from './armory-catalog.mjs';
import { verifiedNativeBytes } from '../runtime/native-kino-session.mjs';
import { createNativeMovement } from '../runtime/native-movement.mjs';
import { mpMap } from '../runtime/native-mp-maps.mjs';
import { createKinoPmove } from './kino-pmove.mjs';
import { createInventory, MASK_SHOT, methodOfDeath, viewForward } from './kino-weapon.mjs';
import { presentCamera } from './third-person.mjs';
import { createPlayerGunDrops } from './gun-drops.mjs';
import { applyCarryLook, createGunDropView } from './gun-drop-view.mjs';
import { bindGunAudio, cueStep } from './gun-audio.mjs';
import { cueCityGunshot as cueGunshot, cueCityReload as cueReload } from './cc0-gun-sfx.mjs';
import { cueCityStrike } from './cc0-impact-sfx.mjs';
import { noteFootstep } from './feel-audio.mjs';
import { playKenney } from '../kenney-audio.mjs';
import { createVoiceBoard } from '../kenney-voice.mjs';
import { createDirectorStingers } from './director-stingers.mjs';
import { createBotCallouts } from './bot-callouts.mjs';
import { LADDER_MAPS, ladderVolumesFromSession, withLadderVolumes } from './map-ladders.mjs';
import { grenadeChoice } from './class-grenades.mjs';
import { grenadeRelease, throwMode } from './grenade-physics.mjs';
import { partitionSndBrushes, isSndOnlyBrush, keepsBombSites, rejectSndVolumes } from './snd-brushes.mjs';
import { keepBrushVisible } from './tool-brushes.mjs';
import { clipOverlayBoxes } from './clip-brushes.mjs';
import { createDebugDraw } from './debug-draw.mjs';
import { attachCombatSlice } from './combat-slice.mjs';
import { createDebugFire } from './debug-fire.mjs';
import { createWeaponMovement } from './weapon-movement.mjs';
import { createSurvivalCoop, isSurvivalCoopNet } from './survival-coop.mjs';
import { createEndScreen } from './kino-end-screen.mjs';
import { postGamePlayers } from './lineup-cosmetics.mjs';
import { createMatchRecorder, multiplayerOutcome } from './match-results.mjs';
import { createMatchPresentation } from './match-presentation.mjs';
import { createCombatFeedback } from './combat-feedback.mjs';
import { createKinoRenderer, anglesToAxis } from './kino-renderer.mjs';
import { placeNativeSkybox, placeNativeStaticModels, placeNativeDecorations } from './native-scene-props.mjs';
import { isLooseProp, createLooseProps } from './physics-props.mjs';
import { createBotOperators } from './bot-operators.mjs';
import { RECON_BODY } from './bot-cosmetics.mjs';
import { createEntityCollision } from './kino-entity-collision.mjs';
import { createFiringRangeTargets } from './firing-range-targets.mjs';
import { createNuketownMannequins } from './nuketown-mannequins.mjs';
import { createMapSnow, snowProfile } from './map-snow.mjs';
import { createRigLibrary } from './kino-adapter.mjs';
import { viewmodelFov, viewmodelConsolePresentation } from './viewmodel-framing.mjs';
import { viewPolicyForMatch } from './third-person-policy.mjs';
import { attachWiiControls } from './wii-devices.mjs';
import { showLoadingScreen } from '../wii-loading.mjs';
import { createActorService } from './kino-actors.mjs';
import { loadMpPlayerMotion } from './mp-player-anim.mjs';
import { matchNet, rulesPlayers } from './match-net.mjs';
import { createMpNetMatch, roleFromLobby } from './mp-net-match.mjs';
import { createPlayerColorSender, readStoredPlayerColor, unpackPlayerColor, wornAppearance } from './player-color.mjs';
import { moderateRemoteBody } from './personal-mute.mjs';
import { createSurvivalWorld, damageIndicatorAngle, resolveInfantryModels } from './survival-world.mjs';
import { createDamageFeedback } from './damage-feedback.mjs';
import {npcAppearance} from './npc-appearance.mjs';
import {createNpcArsenal} from './npc-arsenal.mjs';
import {createWeaponDrops,createWeaponDropView} from './weapon-drops.mjs';
import { createKinoEffects, createShellshock, loadKinoShocks } from './kino-effects.mjs';
import { createKinoEconomy } from './kino-economy.mjs';
import { AI_HOOK_VERSION, loadAIModule, validateAIInstance } from './ai-hooks.mjs';
import { loadKinoMap, createOffhand } from './kino-buyables.mjs';
import { createPlaceableBox, chestPieceOffsets, loadPropBundles } from './mp-box.mjs';
import { purchaseStat } from '../player-stats.mjs';
import { createMapTriggers } from './map-triggers.mjs';
import { createMapHazards } from './map-hazards.mjs';
import { createDirectorNet } from './director-net.mjs';
import { mountDirectorUI, mountSectorMenu } from './director-ui.mjs';
import { createSectorWorld } from './sector-world.mjs';
import { createDirectorVoice } from './director-voice.mjs';
import { PERK_RELOAD_MULTIPLIER, PERK_RATE_MULTIPLIER, JUGGERNAUT_HEALTH } from './kino-perks.mjs';
import { loadDirectorActors } from './director-actors.mjs';
import { createKinoSnapshotView, loadKinoCoopMotions } from './kino-coop-view.mjs';
import { createDirectorCampaign, directorSectors } from './director-campaign.mjs';
import { createBotMatchHost, createBotMatchView, normalizeBotSettings, botsRun, BOT_KEY } from './mp-bot-match.mjs';

export async function loadMpActorData(fetcher = fetch) {
  const r = await fetcher('/build/mp-actors.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('Original multiplayer skeletons are not built. Run node tools/build-mp-actors.mjs.');
  const data = await r.json();
  if (data?.schemaVersion !== 1 || data.status !== 'original-multiplayer-actor-skeletons' || data.gameplayReady !== false) throw new Error('Invalid original multiplayer skeletons.');
  return data.actors;
}

export const MP_PREVIEW_STAGE = Object.freeze({ id: 'multiplayer-map-preview', label: 'Multiplayer preview', summary: 'original map, spawns, collision and multiplayer weapon stats; no other players yet', deferred: Object.freeze(['combatLoop', 'originalActorsRendered', 'verifiedPlayableMap']) });
export const MP_DEFAULT_LOADOUT = Object.freeze({ primary: 'm16_mp', secondary: 'm1911_mp', lethal: 'frag', tactical: 'concussion' });
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function importVerifiedModule(bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
  try { return (await import(url)).default; } finally { URL.revokeObjectURL(url); }
}

export async function loadMpWeaponStats(fetcher = fetch) {
  const response = await fetcher('/build/mp-weapons.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('Original multiplayer weapon stats are not built. Run node tools/build-mp-weapons.mjs.');
  const report = await response.json();
  if (report?.schemaVersion !== 1 || report.status !== 'original-multiplayer-weapon-stats-from-retail-field-table' || report.gameplayReady !== false || !report.weapons?.m16_mp) throw new Error('Invalid original multiplayer weapon stats.');
  const shared=await loadKinoWeaponStats(fetcher);
  // Hitscan firearms are shared immediately. Distinct projectile/wonder
  // mechanics must be wired into this authority before they can be selected.
  const ready=Object.fromEntries(Object.entries(shared).filter(([,s])=>s.weaponType===0&&s.viewmodelRig));
  const native=Object.fromEntries(Object.entries(report.weapons).map(([id,s])=>{const donor=Object.entries(ready).find(([name])=>canonicalWeaponId({id:name})===canonicalWeaponId({id}));return [id,donor?{...s,rig:donor[1].rig,viewmodelRig:true}:s];}));
  return {...native,...ready};
}

// Class loadout (profile weapon ids are the shared armory's *_zm names) ->
// the multiplayer weapon of the same base name when it has a rig to show.
export function mpLoadout(loadout, stats) {
  const pick = (id, fallback) => {
    const name = typeof id === 'string' ? id.replace(/_zm$/, '_mp') : null;
    const candidates=[name,id,...Object.keys(stats).filter(n=>typeof id==='string'&&canonicalWeaponId({id:n})===canonicalWeaponId({id}))];
    return candidates.find(n=>stats[n]&&(stats[n].rig||stats[n].rigStandIn))??fallback;
  };
  return { primary: pick(loadout?.primary, MP_DEFAULT_LOADOUT.primary), secondary: pick(loadout?.secondary, MP_DEFAULT_LOADOUT.secondary), lethal: grenadeChoice('lethal', loadout?.lethal).id, tactical: grenadeChoice('tactical', loadout?.tactical).id };
}

// Spawn choice (maps/mp/gametypes/_spawnlogic.gsc shape): team starts at the
// beginning of a tdm match, respawn points afterwards; ffa uses mp_dm_spawn.
// lands(spawn): optional check that the player hull lands on collision there
// (Summit has spawns over terrain whose collision is not loaded yet); spawns
// that fail it are skipped, falling back to the gametype's respawn list.
export function chooseMpSpawn(spawns, { playlist = 'tdm', team = 0, initial = true, random = Math.random, lands = null } = {}) {
  const primary = playlist === 'ffa' ? spawns.ffa.respawn : initial ? spawns.tdm.start[team] ?? spawns.tdm.respawn : spawns.tdm.respawn;
  for (const list of [primary, playlist === 'ffa' ? spawns.ffa.respawn : spawns.tdm.respawn]) {
    const usable = lands ? (list ?? []).filter(s => { try { return lands(s); } catch { return false; } }) : list ?? [];
    if (usable.length) return usable[Math.floor(random() * usable.length)];
  }
  throw new Error(lands ? 'None of this map\'s original spawn points land on its loaded collision.' : 'No original spawn points for this gametype.');
}
const hullLands = trace => s => { const o = s.origin, t = trace({ start: [o[0], o[1], o[2] + 1], end: [o[0], o[1], o[2] - 256], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 }); return !t.startSolid && !t.allSolid && t.fraction < 1; };

function hudMarkup(title, stage = MP_PREVIEW_STAGE, survival = false) {
  return `<div class="kino-hud mp-hud" aria-live="off">
    <div class="kino-crosshair" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    ${survival ? '<div class="mp-score"><span data-wave>WAVE 0</span></div>' : '<div class="mp-score"><b data-score-allies>0</b><span data-clock>10:00</span><b data-score-axis>0</b></div><div class="mp-objective" data-objective hidden></div>'}
    <div class="kino-points" data-points-box hidden><small>${survival ? 'MONEY' : 'POINTS'}</small><b data-points>0</b><em class="mp-armory" data-unlocked hidden></em></div>
    <div class="kino-ammo"><b data-clip>0</b><span>|</span><em data-stock>0</em><small data-weapon></small></div>
    <div class="kino-hint" data-hint hidden></div>
    <div class="kino-banner" data-banner hidden><span data-banner-text></span></div>
    <div class="mp-indicator" data-indicator hidden><i></i></div>
    <button type="button" class="mp-ready" data-ready hidden>Ready (E / A)</button>
    <div class="mp-feed" data-feed hidden></div>
    <div class="mp-hurt" data-hurt></div>
    <div class="kino-stage" data-stage>${escapeHTML(stage.label)} · ${escapeHTML(title)} · ${escapeHTML(stage.summary ?? 'original map, spawns, collision and weapons')}</div>
    <div class="kino-capture" data-capture hidden><b>Click to play</b><span>WASD move · Mouse aim / fire · R reload · E use · F flashlight · Q switch · 3 knife · 4 frag · V melee · B emote · Hold B wheel · N next · Tab scores · Tilde console · Space jump / mantle · Ctrl crouch · Z prone · Shift sprint · Sprint + Ctrl slide · Sprint + Z dive${survival ? ' · G drop gun' : ' · G drop gun · C lethal · T tactical · L RC-XD · P Predator'} · Y all chat · U team chat · K voice · Hold M menu · Esc pause</span>
      <span>Wii Remote: Nunchuk stick move · Point to aim and turn · B fire · Z aim · C jump, hold crouch · − reload · Shake melee · D-pad switch · Home menu · + pause</span>
      <span class="kino-wii"><button type="button" data-wii-connect>Connect Wii Remote</button><label><input type="checkbox" data-pointer-mode> Pointer aim (DolphinBar)</label><em data-wii-status></em></span></div>
  </div>`;
}
const STAGES = { executables: 'Verifying original executables', zone: 'Loading original zones', collision: 'Loading original collision', 'components-loaded-not-gameplay': 'Original components loaded', 'world-stream': 'Streaming original map cells', 'map-entities': 'Reading original map entities' };

// Survival stage: the AI module's waves on a Black Ops multiplayer map
// stand-in until MW3 Underground (IW5) loads.
export const SURVIVAL_STAND_IN = 'mp_nuked';
// Survival map: any verified multiplayer map id (mp_nuked, mp_mountain,
// mp_array, mp_cosmodrome, mp_firingrange); anything else (the MW3 lobby
// default mp_underground) stands in with Nuketown.
export const survivalMapFor = mapId => mpMap(mapId)?.map ?? SURVIVAL_STAND_IN;
export const SURVIVAL_PREVIEW_STAGE = Object.freeze({ id: 'survival-standin-preview', label: 'Survival preview', summary: 'Survival AI on a Black Ops multiplayer map standing in for Underground (MW3 maps need new decoding)', deferred: Object.freeze(['combatLoop', 'originalActorsRendered', 'verifiedPlayableMap']) });
// Borrowed (PC approximations, recorded in PLAYABLE-MILESTONE.md): player
// health 100 and full regeneration 2.5 s after the last hit.
export const SURVIVAL_PLAYER = Object.freeze({ maxHealth: 100, regenDelay: 2.5 });

export function createMpAdapter({ mode = 'multiplayer' } = {}) {
  const survival = mode === 'survival', STAGE = survival ? SURVIVAL_PREVIEW_STAGE : MP_PREVIEW_STAGE;
  let operatorBody=null,arsenal=null,weaponDrops=null,dropView=null,playerGuns=null,gunView=null,gunRevision=-1;
  const matchFinishes=new Map();
  let session, nativeMovement, pmove, inventory, renderer, rigs, hud, hitFeedback, THREE, stats, clip, disposed = false, lastHudKey = '', lastRender = null, lastCamera = null;
  let shown = null, shownWeapon = null, started = false, presenting = null, config = null, spawns = null, loadout = null, rules = null, viewAds = 0;
  let selectedOffhand = null, shownGrenadeSerial = 0, lastGrenadeSerial = 0, grenadeRecover = 0, knifeSwinging = false;
  let loading = null, loadingFraction = 0, net = null, localId = 'local', netMatch = null, actorService = null, feed = [], lastPacket = null;
  let colors = createPlayerColorSender(null, readStoredPlayerColor(globalThis.localStorage));
  // Survival / DiRECTOR state.
  let ai = null, sw = null, economy = null, effects = null, shock = null, box = null, offhand = null, focus = null, surv = { health: SURVIVAL_PLAYER.maxHealth, t: 0, lastDamage: -Infinity, downed: false, indicator: null };
  let survCoop = null, survEnd = null, resetSurvival = null, inputRef = null; // Survival co-op (survival-coop.mjs) and the end screen
  let recorder, finishResult = () => null, feedback, presentation, endSpawn;
  let directorNet = null, directorUI = null, sectorWorld = null, sectorMenu = null, paVoice = null, isDirector = false, directorMode = false, directorRound = 1, sectorHudKey = '', sectorBundles = null, zombieActors = null, offDirectorEvents = null;
  let survivalSectors = null, drink = null, previousPerks = [], sectorSequence = 0;
  let botMatch = null, botSw = null, botLooks = null, looseProps = null, mapHazards = null, rangeTargets = null, mannequins = null, mapSnow = null, targetAudio = null, offBotRelay = null, offStreak = null, streakRelay = 0, offMapPropRelay = null, lastObjective = null; // multiplayer bots (mp-bot-match.mjs)
  let mapTriggerApi = null, clipBoxes = [], debugDraw = null, consoleView = null;
  const practiceFlags = { god: false, buddha: false, noclip: false, notarget: false, infiniteAmmo: false, third: false };
  let chaosUndo = null;
  let voiceContext = null, hurried = false, timeSpoken = false, heardWave = 0, clearedWave = 0;
  const matchVoice = createVoiceBoard(() => {
    if (voiceContext && voiceContext.state !== 'closed') return voiceContext;
    try { voiceContext = new (window.AudioContext || window.webkitAudioContext)(); voiceContext.resume().catch(() => {}); } catch { return null; }
    return voiceContext;
  });
  const directorStingers = createDirectorStingers(matchVoice);
  const botCallouts = createBotCallouts(matchVoice);
  const ear = () => ({ listener: pmove?.getState?.().position, scale: 1 / 40 });
  function announceWave(wave) {
    const n = Number(wave);
    if (!survival || directorMode || !Number.isFinite(n) || n < 1 || n === heardWave) return;
    heardWave = n; matchVoice.round(n);
  }
  function announceClear(wave) {
    const n = Number(wave);
    if (!survival || directorMode || !Number.isFinite(n) || n < 1 || n === clearedWave) return;
    clearedWave = n; matchVoice.jingle('clear');
  }
  let combat = null; const guns = bindGunAudio();
  const navigationGraphs = new Set(), soloFriendlies = new Map(), supportTimers = new Map();
  const pendingDirectorDamage = new Map(); let directorDamageTimer = 0;
  const sectorTrace = request => { const hit = clip.trace(request); return sectorWorld ? sectorWorld.trace(request, hit) : hit; };
  const registerNavigation = graph => { navigationGraphs.add(graph); sectorWorld?.syncNavigation(graph); };
  const directorPlayers = () => { const roleOf = roleFromLobby(net); return [...(netMatch?.remotes.values() ?? [])].filter(r => r.state && roleOf(r.id) !== 'director').map(r => ({ id: r.id, name: net?.players.find(p => p.id === r.id)?.name, position: r.state.pos, role: roleOf(r.id), downed: !r.alive, health: r.state.health })); };
  const campaignState = () => ai?.state.campaign ?? directorNet?.campaign ?? survivalSectors?.state ?? null;
  function sectorFocus(position) { const c = campaignState(); return c?.sectors.find(s => Math.hypot(...s.origin.map((n, i) => n - position[i])) <= 150) ?? null; }
  function openSector(sector) {
    if (sectorMenu || (!directorNet && !survivalSectors)) return;
    const wallet = campaignState()?.survivors.find(p => p.id === localId);
    const close = () => { sectorMenu?.dispose(); sectorMenu = null; hud?.parentElement?.querySelector('canvas')?.dispatchEvent(new CustomEvent('codcity:recapture', { bubbles: true })); };
    try { hud.ownerDocument.exitPointerLock?.(); } catch {}
    sectorMenu = mountSectorMenu({ root: hud.parentElement, sector, wallet, request: d => {
      if (directorNet) return directorNet.request(d);
      survivalSectors.setPoints('local', economy.points);
      const result = survivalSectors.buy('local', { ...d, req: `s${++sectorSequence}` }, { position: pmove.getState().position, downed: surv.downed });
      if (result.ok) { economy.spend(result.cost); if (d.action === 'salvage') { const actor = soloFriendlies.get(d.item); if (actor) ai?.despawn(actor); soloFriendlies.delete(d.item); } }
      return Promise.resolve(result);
    }, close });
  }
  function updateDirectorHud() {
    const c = campaignState(); if (!c || !hud) return;
    directorStingers.sync(c);
    sectorWorld?.update(isDirector ? { ...c, traps: [] } : c);
    if (c.round > directorRound) { directorRound = c.round; netMatch?.roundRespawn(); inventory.refillAll(); recorder?.round(c.round - 1); playerGuns?.onRoundStart(); }
    if (c.phase === 'recovery' || c.phase === 'over' && c.winner === 'survivors' || c.phase === 'over' && isDirector) recorder?.round(c.round);
    const wallet = c.survivors.find(p => p.id === localId), perks = wallet?.perks ?? [];
    const newPerk = perks.find(p => !previousPerks.includes(p)); previousPerks = [...perks];
    if (!isDirector && newPerk) { recorder?.activity('sodasDrank'); matchVoice.jingle('perk'); }
    if (!isDirector && newPerk && sectorWorld) { inventory.drink(2); drink = { mesh: sectorWorld.bottle(newPerk), t: 0 }; drink.mesh.position.set(10, 1, -4); renderer.setViewmodel(drink.mesh); }
    netMatch?.setMaxHealth(perks.includes('juggernog') ? JUGGERNAUT_HEALTH : 100);
    inventory.setPerkScales({ reload: perks.includes('speedcola') ? PERK_RELOAD_MULTIPLIER : 1, rate: perks.includes('doubletap') ? PERK_RATE_MULTIPLIER : 1 });
    const near = sectorFocus(pmove.getState().position);
    const key = `${c.round}|${c.phase}|${c.remaining}|${wallet?.points}|${near?.id}|${netMatch?.alive}|${focus?.hint(ctx())??''}`;
    if (!isDirector && key !== sectorHudKey) {
      sectorHudKey = key;
      const pts = hud.querySelector('[data-points-box]'); pts.hidden = false; hud.querySelector('[data-points]').textContent = wallet?.points ?? 0;
      const clock = hud.querySelector('[data-clock]'); if (clock) clock.textContent = `ROUND ${c.round} · ${c.phase.toUpperCase()}${c.phase === 'cleanup' ? '' : ` ${c.remaining}s`}`;
      const hint = hud.querySelector('[data-hint]');hint.hidden=netMatch?.alive&&!near&&!focus&&!playerGuns?.hint;hint.textContent=netMatch?.alive?(focus?focus.hint(ctx()):near?`E · ${near.name} power hub`:(playerGuns?.hint||'')):'Eliminated · return next round';
      hud.querySelector('[data-score-allies]')?.setAttribute('hidden', ''); hud.querySelector('[data-score-axis]')?.setAttribute('hidden', '');
    }
    if (c.phase === 'over' && !survEnd) { directorNet?.flush(); if (rules) rules.finish(c.winner === 'director' ? net?.players.find(p => p.role === 'director')?.id : 'survivors'); showSurvivalEnd(c.round); }
  }
  const worldModels = new Map();
  // Survival game over: Restart / Back to menu (co-op: only the host restarts,
  // relayed so both reset in place; solo Restart relaunches the mode).
  function showSurvivalEnd(wave) {
    if (survEnd || !hud?.parentElement) return;
    const parent = hud.parentElement, canvasEl = parent.querySelector('canvas');
    const player = rules?.players.get(localId);
    const c = campaignState(), outcome = directorMode ? ((c?.winner === 'director') === isDirector ? 'victory' : 'defeat') : survival ? 'defeat' : multiplayerOutcome(rules, localId);
    if (!directorMode) {
      const ids = survival || outcome === 'defeat' ? ['lose', 'over'] : outcome === 'victory' ? ['win', 'over'] : ['over'];
      matchVoice.speak(ids).then(() => matchVoice.jingle('over'));
    }
    const result = recorder?.finish({ reached: wave, outcome, player: survival || directorMode ? null : player }), receipt = result ? finishResult(result) : null;
    if (directorMode) {
      paVoice?.stop(); sectorMenu?.dispose(); sectorMenu = null;
      directorUI?.dispose(); directorUI = null;
      directorNet?.clearActors(); ai?.dispose();
    }
    parent.classList.add('is-ended');
    try { if (parent.ownerDocument.pointerLockElement) parent.ownerDocument.exitPointerLock(); } catch {}
    hud.querySelector('[data-capture]')?.setAttribute('hidden', '');
    survEnd = createEndScreen(parent, { round: wave, result, receipt, players: endPlayers(), stage:{renderer,origin:endSpawn.origin,angles:endSpawn.angles,trace:r=>clip.trace(r)}, restart: survCoop ? (survCoop.isHost ? 'host' : 'waiting') : net ? 'waiting' : 'solo',
      onAction: action => { if (action === 'restart' && survCoop?.isHost) { survCoop.restartRequest(); resetSurvival?.(); return; } (canvasEl ?? parent).dispatchEvent(new CustomEvent('codcity:match-exit', { bubbles: true, detail: { action } })); } });
  }
  // After-action bodies use the same appearance the match rig mounted:
  // customizer chunks when they arrived, otherwise the live operator state,
  // and each bot's Recon CIA look from the bot snapshot.
  function endPlayers() {
    const presented = presentation?.players?.() ?? [];
    const live = new Map();
    for (const remote of netMatch?.remotes?.values?.() ?? []) if (remote.state?.appearance) live.set(remote.id, remote.state.appearance);
    for (const remote of survCoop?.session?.remotes?.values?.() ?? []) if (remote.state?.appearance) live.set(remote.id, remote.state.appearance);
    const people = presented.map(player => ({
      ...player,
      appearance: player.appearance ?? live.get(player.id) ?? (player.id === localId ? config?.player?.appearance : null),
    }));
    if (!people.some(player => player.id === localId) && config?.player) {
      people.unshift({ id: localId, name: config.player.name, clan: config.player.clan, nameStyle: config.player.nameStyle, appearance: config.player.appearance });
    }
    const bots = (botMatch?.snapshot?.bots ?? []).map(bot => ({ id: bot.id, name: bot.name, weapon: bot.weapon, appearance: bot.appearance }));
    return postGamePlayers(people, bots);
  }
  // Resident multiplayer XModels (e.g. weapon world models for the box) as meshes.
  function worldModelInstance(name) {
    if (!name) return null;
    try {
      if (!worldModels.has(name)) {
        const character = session.loadCharacter(name), parts = [];
        for (const [i, s] of character.flat.surfaces.entries()) {
          const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(s.positions, 3));
          if (s.normals) g.setAttribute('normal', new THREE.BufferAttribute(s.normals, 3)); if (s.uvs) g.setAttribute('uv', new THREE.BufferAttribute(s.uvs, 2));
          const mat = character.model.surfaces[i]?.material, link = mat?.textures.find(t => t.nameHash === 2695565377 && t.imageId !== null) ?? mat?.textures.find(t => t.imageId !== null);
          const image = link ? character.images.get(link.imageId) : null, map = image ? renderer.makeTexture(image, link.samplerState) : null;
          parts.push({ g, m: new THREE.MeshLambertMaterial({ map, color: map ? 0xffffff : 0x888888, side: THREE.DoubleSide, alphaTest: .1 }) });
        }
        worldModels.set(name, parts);
      }
      const group = new THREE.Group(); for (const { g, m } of worldModels.get(name)) group.add(new THREE.Mesh(g, m)); return group;
    } catch (error) { worldModels.set(name, []); console.warn(`World model ${name} unavailable:`, error.message); return null; }
  }
  const ctx = () => ({ inventory, economy, offhand });
  let modeHudKey = '', readyBound = false, useNotice = null;
  // Survival / DiRECTOR HUD: money, wave, wave banner and countdown, the
  // intermission Ready button (use key / Wiimote A also skip), damage direction.
  function renderModeHud() {
    const h = sw?.hud ?? {}, now = surv.t, notice = useNotice && useNotice.until > now ? useNotice.text : '';
    // Queued banners: wave intro, wave-complete summary, then any armory unlock.
    const head = sw?.currentBanner() ?? null;
    const banner = h.gameOver ? `Mission failed · Wave ${h.gameOver.wave}` : head ? [head.text, head.detail].filter(Boolean).join(' · ') : '';
    const countdown = h.countdown ? ` · ${h.countdown}` : '';
    const coopHint = survCoop?.hint(pmove.getState().position) ?? '';
    const hint = notice || coopHint || (focus ? focus.hint(ctx()) : '') || playerGuns?.hint || '';
    const indicator = surv.indicator && surv.indicator.until > now ? surv.indicator.angle : null;
    const key = [economy?.points, h.wave, banner, countdown, h.intermission, hint, indicator === null ? '' : Math.round(indicator), (h.unlocked ?? []).join()].join('|');
    if (key === modeHudKey) return; modeHudKey = key;
    const pts = hud.querySelector('[data-points-box]'); if (pts && economy) { pts.hidden = false; hud.querySelector('[data-points]').textContent = economy.unlimited ? '∞' : (survival ? '$' : '') + economy.points; }
    const wave = hud.querySelector('[data-wave]'); if (wave) wave.textContent = `WAVE ${h.wave ?? 0}${countdown}`;
    const armory = hud.querySelector('[data-unlocked]'), names = { weapon: 'Weapons', equipment: 'Equipment', airsupport: 'Air support' };
    if (armory) { const list = (h.unlocked ?? []).map(c => names[c] ?? c); armory.hidden = !list.length; armory.textContent = list.length ? `Armory: ${list.join(' · ')}` : ''; }
    const b = hud.querySelector('[data-banner]'); if (b) { b.hidden = !banner; b.querySelector('[data-banner-text]').textContent = banner; }
    const ready = hud.querySelector('[data-ready]');
    if (ready) { ready.hidden = !(h.intermission !== null && h.intermission !== undefined) || !!h.gameOver; if (!readyBound) { readyBound = true; ready.addEventListener('click', event => { event.stopPropagation(); try { ai?.skipIntermission?.(); } catch (error) { console.error(error); } }); } }
    const hint$ = hud.querySelector('[data-hint]'); if (hint$ && !(netMatch && !netMatch.alive)) { hint$.hidden = !hint; hint$.textContent = hint; }
    const ind = hud.querySelector('[data-indicator]'); if (ind) { ind.hidden = indicator === null; if (indicator !== null) ind.firstElementChild.style.transform = `rotate(${indicator}deg)`; }
  }
  // Use prompts (the Mystery Box): nearest enabled item in range, facing it.
  function updateFocus(player, camera) {
    focus = null; if (!camera?.forward) return;
    const eye = [player.position[0], player.position[1], player.position[2] + player.eyeHeight]; let best = Infinity;
    for (const item of [...(box?.interactables??[]),...(dropView?.interactables??[])]) {
      if (item.enabled && !item.enabled(ctx())) continue;
      const d = Math.hypot(...item.origin.map((n, i) => n - eye[i])); if (d > (item.radius ?? 96) || d >= best) continue;
      const to = item.origin.map((n, i) => (n - eye[i]) / (d || 1)); if (to[0] * camera.forward[0] + to[1] * camera.forward[1] + to[2] * camera.forward[2] < (item.minFacing ?? .55)) continue;
      best = d; focus = item;
    }
  }
  // Loopback test hook (fire()): see debug-fire.mjs.
  const debugFire = createDebugFire();
  const listeners = new Map(), on = (event, fn) => { if (!listeners.has(event)) listeners.set(event, []); listeners.get(event).push(fn); }, fire = (event, data) => { for (const fn of listeners.get(event) ?? []) try { fn(data); } catch (error) { console.error(error); } };
  let appliedRound = null, appliedBots = null;
  function grenadeFlight(packet, eye, velocity) {
    return grenadeRelease({ eye, yaw: packet.yaw ?? 0, pitch: packet.pitch ?? 0, playerVelocity: velocity ?? [0, 0, 0], primary: !!packet.fire, secondary: !!packet.ads, mode: packet.throwStyle || null });
  }
  function paintPractice(frame) {
    if (!debugDraw) return;
    debugDraw.clear();
    const cheats = !!consoleView && !!frame;
    const mode = cheats ? (consoleView.r_drawclipbrushes || consoleView.cl_draw_clipbrushes || 0) : 0;
    if (mode) for (const box of clipBoxes) debugDraw.box(box.mins, box.maxs, { color: box.color, mode });
    if (consoleView?.sv_grenade_trajectory) {
      const life = consoleView.sv_grenade_trajectory_time ?? 20;
      for (const trail of combat?.grenadeTrails?.() ?? []) if (trail.until <= life) debugDraw.path(trail.path, { color: 0xffb15a, dashed: consoleView.sv_grenade_trajectory_dash === 1 });
    }
    if (consoleView?.cl_grenadepreview) {
      const preview = thisGrenadePreview(frame?.camera);
      if (preview?.points) debugDraw.path(preview.points, { color: 0x9fd0ff, dashed: false });
      if (preview?.landing) debugDraw.marker(preview.landing, 0x9fd0ff);
    }
  }
  function thisGrenadePreview(camera) {
    if (!lastPacket || !pmove) return null;
    const holding = selectedOffhand === 'frag_grenade_zm' || lastPacket.throwLethal || lastPacket.throwTactical;
    if (!holding) return null;
    const player = pmove.getState();
    const eye = camera?.position ?? [player.position[0], player.position[1], player.position[2] + (player.eyeHeight ?? 60)];
    const released = grenadeFlight(lastPacket, eye, player.velocity);
    return combat?.grenadePreview?.({ origin: released.origin, velocity: released.velocity, slot: lastPacket.throwTactical && !lastPacket.throwLethal ? 'tactical' : 'lethal' });
  }
  function damageSurvivor(amount, info = {}) {
    if (surv.downed || surv.reviveAt) return { health: surv.health, downed: surv.downed };
    if (practiceFlags.god) return { health: surv.health, downed: false };
    let hit = Math.max(0, Number(amount) || 0);
    if (practiceFlags.buddha) hit = Math.min(hit, Math.max(0, surv.health - 1));
    surv.health = Math.max(0, surv.health - hit); surv.lastDamage = surv.t;
    const p = pmove.getState(), angle = damageIndicatorAngle(p.position, (lastCamera?.yaw ?? 0) * 180 / Math.PI, { point: info.point ?? info.attackerOrigin ?? null, direction: info.direction ?? null });
    if (angle !== null) surv.indicator = { angle, until: surv.t + 1.2 };
    hitFeedback?.hit({ amount, health: surv.health, maxHealth: SURVIVAL_PLAYER.maxHealth, angle });
    fire('player_damage', { amount, health: surv.health, ...info });
    if (surv.health <= 0) recorder?.down();
    if (surv.health <= 0 && survivalSectors?.state.survivors[0]?.perks.includes('quickrevive')) { survivalSectors.clearPerks('local'); surv.reviveAt = surv.t + 8; inventory.drink(8); useNotice = { text: 'Quick Revive · recovering', until: surv.reviveAt }; return { health: 0, downed: false }; }
    if (surv.health <= 0 && survCoop) { surv.downed = true; survCoop.lastStand.down(); return { health: 0, downed: true }; } // co-op last stand
    if (surv.health <= 0) { surv.downed = true; fire('player_downed', {}); try { ai?.onPlayerDowned?.(); } catch (error) { console.error(error); } }
    return { health: surv.health, downed: surv.downed };
  }
  const setLoading = (text, fraction = null) => { if (fraction !== null) loadingFraction = fraction; loading?.progress(loadingFraction, text); };
  const movement = {
    step(packet, dt) {
      lastPacket = packet;
      if (isDirector || sectorMenu || surv.reviveAt) { const p = pmove.getState(); return { ...p, ...inventory.state, fireAccepted: false }; }
      if (survCoop) packet = survCoop.filterPacket(packet);
      // Dead players hold still until the respawn (no movement or firing).
      const handoff = () => { const view = combat?.takeRestore?.(); return view ? { viewAngles: view } : {}; };
      if (netMatch && !netMatch.alive) { const p = pmove.getState(); try { combat?.step(dt, { ...packet, pressed: { ...(packet.pressed ?? {}), throwLethal: false, throwTactical: false, fire: false } }, p); } catch (error) { console.error(error); } return { ...p, ...inventory.state, fireAccepted: false, ...handoff() }; }
      if (combat?.blocksPlayer) { const p = pmove.getState(); try { combat.step(dt, packet, p); } catch (error) { console.error(error); } return { ...p, ...inventory.state, fireAccepted: false, ...handoff() }; }
      packet = debugFire.packet(packet);
      grenadeRecover = Math.max(0, grenadeRecover - dt);
      if (packet.pressed?.readyKnife) selectedOffhand = selectedOffhand === 'knife_zm' ? null : 'knife_zm';
      if (packet.pressed?.readyGrenade && combat?.grenadeState().lethal === 'frag' && combat.grenadeState().stock > 0) selectedOffhand = selectedOffhand === 'frag_grenade_zm' ? null : 'frag_grenade_zm';
      if (packet.pressed?.switchWeapon || surv.downed || selectedOffhand === 'frag_grenade_zm' && combat?.grenadeState().stock === 0 && grenadeRecover === 0) selectedOffhand = null;
      if (selectedOffhand === 'knife_zm') packet = { ...packet, fire: false, ads: false, melee: packet.fire || packet.melee, pressed: { ...packet.pressed, fire: false, melee: !!packet.pressed?.fire || !!packet.pressed?.melee } };
      else if (selectedOffhand === 'frag_grenade_zm') {
        const style = packet.throwStyle || throwMode({ primary: !!packet.fire, secondary: !!packet.ads });
        packet = { ...packet, fire: false, ads: false, throwStyle: style, throwLethal: packet.fire || packet.throwLethal, pressed: { ...packet.pressed, fire: false, throwLethal: !!packet.pressed?.fire || !!packet.pressed?.throwLethal } };
      }
      if (practiceFlags.infiniteAmmo) inventory?.refillAll?.();
      const player = pmove.step(packet, dt), w = inventory.step(packet, dt, player); debugFire.settle(w);
      try { combat?.step(dt, packet, player); } catch (error) { console.error(error); }
      const serial = combat?.grenadeState().serial ?? 0;
      if (serial !== lastGrenadeSerial) { lastGrenadeSerial = serial; if (selectedOffhand === 'frag_grenade_zm') grenadeRecover = .47; }
      const restored = combat?.takeRestore?.();
      if (w.reloadAccepted) { const weapon = inventory.current?.name, empty = !!w.empty; if (combat) combat.onReload(weapon, empty); else cueReload({ gunAudio: guns.get(), weapon, empty }); }
      stepWeaponPresentation(packet, dt, player, w);
      // Co-op relay, revive and bleed-out run on the fixed movement step (real time, held use).
      survCoop?.step(dt, { player, packet, firing: !!w.fireAccepted, yaw: (lastCamera?.yaw ?? 0) * 180 / Math.PI, pitch: (lastCamera?.pitch ?? 0) * 180 / Math.PI, health: surv.health, weapon: inventory.current?.name ?? '' });
      return { ...player, ...w, ...aimSettings(), ...(restored ? { viewAngles: restored } : {}) };
    },
    getState() { const p = pmove.getState(), w = inventory.state; return { ...p, empty: w.empty, adsAllowed: w.phase === 'ready' || w.phase === 'firing', ...aimSettings() }; },
    cameraTrace(request) { return typeof sectorTrace === 'function' ? sectorTrace(request) : null; },
    resetInput() { pmove?.resetInput(); },
  };
  function aimSettings() { const s = inventory.current?.stats; return { adsFov: s?.adsZoomFov1, adsInSeconds: s?.adsTransInTime / 1000, adsOutSeconds: s?.adsTransOutTime / 1000 }; }
  const weaponMovement = createWeaponMovement();
  function stepWeaponPresentation(packet, dt, player, w) {
    if (drink) { drink.t += dt; drink.mesh.position.z = -4 + Math.sin(Math.min(1, drink.t / 2) * Math.PI) * 5; drink.mesh.rotation.y = -Math.sin(Math.min(1, drink.t / 2) * Math.PI) * .65; if (inventory.drinking) return; drink = null; shownWeapon = null; }
    const motion = weaponMovement.step(packet, { ...player, ...w }, inventory.current?.stats, dt);
    viewAds = motion.adsBlend;
    renderer?.setViewmodelMotion(motion);
    if (motion.ladderStep || motion.footstep) { cueStep({ gunAudio: combat?.audio ?? guns.get(), kind: motion.ladderStep ? 'ladder' : 'foot', sprint: !!motion.sprint }); noteFootstep({ trace: sectorTrace, position: player.position, sprint: !!motion.sprint, ladder: !!motion.ladderStep }); }
    const held = selectedOffhand ?? inventory.current?.name;
    if (!started) { started = true; if (shown) { const action = shown.viewmodel.supports('first_raise') ? 'first_raise' : 'idle'; shown.viewmodel.play(action, action === 'first_raise' ? { duration: Math.max(.01, (inventory.current?.stats.firstRaiseTime || 500) / 1000) } : {}); shown.raisedBefore = true; } }
    if (!held) { if (shown) { renderer.setViewmodel(null); shown = null; shownWeapon = null; } }
    else if (inventory.state.phase === 'dropping') { if (shown?.viewmodel.supports('putaway') && shown.viewmodel.action !== 'putaway') shown.viewmodel.play('putaway', { duration: Math.max(.01, (inventory.current?.stats.dropTime || 300) / 1000) }); }
    else if (held !== shownWeapon) presentWeapon(held);
    else if (selectedOffhand === 'knife_zm') {
      if (w.meleeing && !knifeSwinging) {
        const swing = shown?.motion.pack.clips.find(c => /knife_melee/.test(c.name));
        if (swing) shown.viewmodel.playClip(swing.name);
      }
      knifeSwinging = !!w.meleeing;
    } else if (selectedOffhand === 'frag_grenade_zm') {
      const serial = combat?.grenadeState().serial ?? 0;
      if (serial !== shownGrenadeSerial && shown?.viewmodel.supports('fire')) { shownGrenadeSerial = serial; shown.viewmodel.play('fire'); }
    } else shown?.viewmodel.command(packet, { ...player, ...w });
    if (shown) shown.rig.applyPose(shown.viewmodel.update(dt).pose);
  }
  // Bullets in survival: nearest of world/brush clip, the actor service's
  // original hit boxes and the AI's own hitTest.
  function survivalShot(request, w) {
    let h = actorService?.hitTest(request.start, request.end) ?? null;
    const z = zombieActors?.hitTest(request.start, request.end); if (z && (!h || z.fraction < h.fraction)) h = z;
    const a = ai?.hitTest ? ai.hitTest({ start: request.start, end: request.end }) : null;
    if (a && (!h || a.fraction < h.fraction)) h = a;
    // Bots whose body has not spawned yet: mp-bots' own capsule test ('botN' keeps the id apart from actor ids).
    const b = botMatch?.role === 'host' ? botMatch.bots.hitTest({ start: request.start, end: request.end }) : null;
    if (b && (!h || b.fraction < h.fraction)) h = { ...b, actorId: 'bot' + b.actorId };
    return h && h.fraction < w.fraction ? { ...w, fraction: h.fraction, normal: [0, 0, 1], contents: 0, surfaceFlags: 0, startSolid: false, allSolid: false, actor: h } : w;
  }
  const presentWeapon = async name => {
    const finish=matchFinishes.get(name)??null,key=name+':'+(finish??'saved');if (presenting === key) return; presenting = key;
    const rigId = name === 'knife_zm' || name === 'frag_grenade_zm' ? name : stats[name]?.rig ?? stats[name]?.rigStandIn;
    let entry;
    try { entry = await rigs.load(rigId,{finish}); } catch (error) { console.error(error);if(presenting===key)presenting = null; return; }
    if (presenting === key) presenting = null;
    if (disposed || (selectedOffhand ?? inventory.current?.name) !== name||(matchFinishes.get(name)??null)!==finish) return;
    shown = entry; shownWeapon = name; renderer.setViewmodel(entry.rig.root);
    applyCarryLook(entry.rig.root, inventory.weapons.find(w => w.name === name)?.cosmetic ?? { finish: finish ?? 'standard', seed: 0, wear: 0 });
    const action = entry.viewmodel.supports('first_raise') && !entry.raisedBefore ? 'first_raise' : entry.viewmodel.supports('pullout') ? 'pullout' : 'idle';
    const duration = action === 'first_raise' ? stats[name]?.firstRaiseTime : action === 'pullout' ? stats[name]?.raiseTime : null;
    entry.viewmodel.play(action, duration > 0 ? { duration: duration / 1000 } : {});
    entry.raisedBefore = true;
  };
  const displayName = name => name.replace(/_mp$/, '').replace(/_/g, ' ').toUpperCase();
  const pushFeed = f => { feed.unshift({ ...f, until: performance.now() + 5000 }); feed.length = Math.min(feed.length, 4); };
  // One feed entry is the streak counter: the killer's own client banks the kill, and a streak weapon confirms the hit marker once the victim reports it.
  const publishFeed = f => {
    if (!f) return;
    pushFeed(f);
    if (botMatch && f.killer && f.killer !== f.victim) botCallouts.killed(f, botMatch.snapshot, ear());
    if (!f.killer || f.killer === f.victim) return;
    combat?.noteKill?.(f.killer);
    if (f.killer === localId && /rcxd|predator/i.test(String(f.weapon ?? ''))) feedback?.hit(true);
  };
  return {
    id: STAGE.id,
    previewStage: STAGE,
    get freePointer() { return isDirector; },
    // Capability report: networked play runs over the matchmaking relay
    // (non-authoritative); the slice stays a labelled preview (gameplayReady false).
    capabilities: { originalWorldRendered: true, materialsBound: true, animatedViewmodel: true, playerCollision: true, combatLoop: false, originalActorsRendered: false, networked: true, playlists: survival ? [] : ['tdm', 'ffa', 'dom', 'sd', 'hq', 'director'], campaignTriggers: false },
    // With multiplayer bots the bot authority owns the score, clock and rounds (match-runtime skips rules.tick).
    get ownsMatchClock() { return !!botMatch; },
    movement,
    viewPolicy() { return viewPolicyForMatch(config ?? {}); },
    // netLink: a match-net.mjs link; local split-screen play passes one per player.
    async initialize(matchConfig, slice, { canvas, preview = false, test = {}, onResult = () => null, netLink = matchNet() } = {}) {
      config = matchConfig;
      directorMode = config.playlist === 'director';
      const entry = mpMap(survival ? survivalMapFor(config.mapId) : config.mapId);
      const newRecorder = () => { presentation?.dispose(); presentation=createMatchPresentation(config.player,netLink); return createMatchRecorder({ mode: directorMode ? 'director' : mode, map: entry?.title ?? config.mapId, assisted: test.unlimitedPoints === true }); };
      recorder = newRecorder(); finishResult = onResult;
      if (config.mode !== mode || !entry) throw new Error(survival ? 'This adapter runs Survival on a verified multiplayer map stand-in.' : 'This adapter runs the verified multiplayer maps only.');
      if (typeof document !== 'undefined' && !document.querySelector('link[data-kino-hud]')) { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./kino-hud.css', import.meta.url).href; link.dataset.kinoHud = ''; document.head.append(link); }
      if ((directorMode || survival) && !document.querySelector('link[data-director-style]')) { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./director.css', import.meta.url).href; link.dataset.directorStyle = ''; document.head.append(link); }
      if (canvas?.parentElement) { canvas.parentElement.insertAdjacentHTML('beforeend', hudMarkup(entry.title, STAGE, survival)); hud = canvas.parentElement.querySelector('.mp-hud'); hitFeedback = createDamageFeedback(hud); }
      if (typeof document !== 'undefined') { loading = showLoadingScreen({ title: entry.title, mode: (survival ? 'SURViVAL · ' : 'MULTiPLAYER · ') + STAGE.label }); setLoading('Verifying original files… (the original Wii database code runs in this tab and may pause briefly)', .02); }
      THREE = await import('../vendor/three/three.module.js');
      const response = await fetch('/api/native-mp', { cache: 'no-store' });
      if (!response.ok) throw new Error('The verified native multiplayer manifest is unavailable. Run node tools/verify-native-mp.mjs.');
      const manifest = await response.json();
      stats = await loadMpWeaponStats();
      loadout = mpLoadout(config.player?.loadout, stats);
      session = await loadNativeMpSession(manifest, entry.map, { onProgress: p => setLoading((STAGES[p.stage] ?? p.stage) + (p.total ? ` ${p.completed + 1}/${p.total}` : '') + '…', p.stage === 'zone' ? .05 + .45 * p.completed / p.total : p.stage === 'world-stream' ? .55 + .3 * p.completed / p.total : null) });
      if (disposed) throw new Error('Match cancelled.');
      const [world, entities] = await Promise.all([session.loadWorld(), session.loadEntities()]);
      spawns = entities.spawns;
      setLoading('Starting original movement routines…', .88);
      const [moduleBytes, wasmBinary, movementRel] = await Promise.all([verifiedNativeBytes(manifest.movement.module), verifiedNativeBytes(manifest.movement.wasm), verifiedNativeBytes(manifest.movement.rel)]);
      const factory = await importVerifiedModule(moduleBytes), runtime = await factory({ wasmBinary, locateFile: () => manifest.movement.wasm.route });
      nativeMovement = createNativeMovement(runtime, session.executables.dol, movementRel);
      // script_brushmodel entities at their MapEnts placement, clipped with
      // the original CM_TransformedBoxTrace.
      let sndWorldTrace = r => session.trace(r);
      clip = createEntityCollision({ traceWorld: r => sndWorldTrace(r), traceModel: r => session.traceModel(r), brushModels: world.brushModels, anglesToAxis });
      const rawBrushes = entities.entities.filter(e => /^\*\d+$/.test(e.model ?? '') && e.classname === 'script_brushmodel');
      const sndSplit = partitionSndBrushes(rawBrushes, { map: entry.map, gametype: config.playlist });
      const keptBrushes = new Set(sndSplit.kept);
      const brushEntities = rawBrushes.filter(e => keptBrushes.has(e)).map(e => ({ ...e, model: Number(e.model.slice(1)), origin: (e.origin ?? '0 0 0').split(/\s+/).map(Number), angles: (e.angles ?? '0 0 0').split(/\s+/).map(Number) }));
      clipBoxes = clipOverlayBoxes({ brushModels: world.brushModels, entities: brushEntities });
      if (sndSplit.volumes.length) sndWorldTrace = rejectSndVolumes(r => session.trace(r), sndSplit.volumes);
      for (const e of brushEntities) if (e.model > 0 && e.model < world.brushModels.length) clip.add('brush:' + e.model, e);
      const lands = hullLands(r => clip.trace(r));
      const spawn = chooseMpSpawn(spawns, { playlist: survival ? 'tdm' : config.playlist, team: 0, lands });endSpawn=spawn;
      // Bullets: nearest of world/brush clip and remote players' original hit boxes.
      // AI actors (survival / DiRECTOR) and remote players share the actor
      // service; a hit box owned by a remote player carries its playerId.
      const shotTrace = request => {
        const worldHit = sectorTrace(request);
        const w = mannequins && request.mask === MASK_SHOT ? mannequins.trace(request, worldHit) : worldHit;
        if (request.mask !== MASK_SHOT || request.skipActors) return w;
        let best = ai || survival || directorMode || botMatch ? survivalShot(request, w) : w;
        if (best.actor && netMatch) { const id = netMatch.playerOfActor(best.actor.actorId); if (id) best = { ...best, actor: { ...best.actor, playerId: id } }; }
        const h = netMatch?.hitTest(request.start, request.end);
        if (h && h.fraction < best.fraction) best = { ...w, fraction: h.fraction, normal: [0, 0, 1], contents: 0, surfaceFlags: 0, startSolid: false, allSolid: false, actor: h };
        const vehicleHit = combat?.rayHit?.(request.start, request.end, combatTeam(localId));
        if (vehicleHit && vehicleHit.fraction < best.fraction) best = { ...w, fraction: vehicleHit.fraction, point: vehicleHit.point, normal: vehicleHit.normal ?? [0, 0, 1], contents: 0, surfaceFlags: 0, startSolid: false, allSolid: false, actor: { vehicle: true, actorId: vehicleHit.id, owner: vehicleHit.owner, replica: !!vehicleHit.replica } };
        return best;
      };
      inventory = createInventory({ stats, trace: shotTrace, onShot: shot => { debugFire.shot(shot); renderer?.muzzleFlash(shot.weapon, shot); fire('player_fire', { origin: shot.origin, dir: shot.dir, weapon: shot.weapon }); if (combat) combat.onShot(shot); else cueGunshot({ gunAudio: guns.get(), weapon: shot.weapon, local: true }); }, meleeWeapon: stats.knife_mp ? 'knife_mp' : null });
      const ladders = ladderVolumesFromSession({ map: entry.map, entities: entities.entities, staticModels: world.staticModels, brushModels: world.brushModels, database: session.database });
      if (LADDER_MAPS.includes(entry.map)) console.info(`${entry.map} ladders: ${ladders.volumes.length} ${ladders.source} volume${ladders.volumes.length === 1 ? '' : 's'} (clip SURF_LADDER still climbs)`);
      pmove = createKinoPmove({ trace: withLadderVolumes(sectorTrace, ladders.volumes), accelerate: input => nativeMovement.accelerate(input), clipVelocity: (v, n) => nativeMovement.clipVelocity(v, n), spawn,
        weaponSpeedScale: ads => { const s = inventory.current?.stats, m = shock?.state().movement ?? 1; if (!s) return m; return (ads && s.adsMoveSpeedScale > 0 ? s.adsMoveSpeedScale : s.moveSpeedScale > 0 ? s.moveSpeedScale : 1) * m; } });
      setLoading('Loading original weapons…', .92);
      rigs = createRigLibrary(THREE, config.player.appearance, { session, stats });
      inventory.give(loadout.secondary); inventory.give(loadout.primary);
      const skins = config.player?.appearance?.weaponSkins ?? {};
      for (const name of [loadout.secondary, loadout.primary]) { const finish = skins[name] ?? skins[stats[name]?.rig]; if (finish) inventory.paint(name, { finish }); }
      const first = await rigs.load(stats[loadout.primary].rig ?? stats[loadout.primary].rigStandIn);
      for (const id of ['knife_zm', 'frag_grenade_zm']) void rigs.load(id).catch(error => console.warn(`${id} viewmodel unavailable:`, error.message));
      setLoading('Building original map renderer…', .96);
      renderer = createKinoRenderer(THREE, canvas, { world, worldspawn: entities.worldspawn, viewmodel: first.rig });
      debugDraw = createDebugDraw(THREE, renderer.scene);
      operatorBody=mountLocalOperator({THREE,scene:renderer.scene,canvas,appearance:config.player.appearance,groundTrace:sectorTrace,onEmoteState:hidden=>renderer.setWeaponHidden(hidden)});
      const brushVisuals = new Map();
      for (const e of brushEntities) if (e.model > 0 && e.model < world.brushModels.length && keepBrushVisible(e, { world, map: entry.map, traceModel: request => session.traceModel(request) })) { const visual = renderer.addBrushModel(e.model); visual.setPose(e.origin, e.angles, true); brushVisuals.set(e.model, visual); }
      if (entry.map === 'mp_firingrange') rangeTargets = createFiringRangeTargets({ entities: entities.entities, clip, visuals: brushVisuals, THREE, scene: renderer.scene, onHit: hit => {
        renderer.addImpact({ point: hit.point, normal: hit.normal, material: 'metal' });
        fire('map_target_hit', hit);
        if (!hit.remote) net?.relay('map_prop', { type: 'target', id: hit.id });
        try {
          const AudioCtor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
          if (AudioCtor) {
            targetAudio ??= new AudioCtor();
            void targetAudio.resume?.().catch(() => {});
            if (!playKenney(targetAudio, 'target')) {
              const tone = targetAudio.createOscillator(), gain = targetAudio.createGain(), now = targetAudio.currentTime;
              tone.type = 'triangle'; tone.frequency.setValueAtTime(920, now); tone.frequency.exponentialRampToValueAtTime(420, now + .13);
              gain.gain.setValueAtTime(.075, now); gain.gain.exponentialRampToValueAtTime(.001, now + .18);
              tone.connect(gain).connect(targetAudio.destination); tone.start(now); tone.stop(now + .18);
            }
          }
        } catch { /* Audio is optional; hit animation and spark still run. */ }
      } });
      placeNativeSkybox({ renderer, session, worldspawn: entities.worldspawn });
      const statics = await placeNativeStaticModels({ renderer, session, world, loose: isLooseProp });
      const mannequinVisuals = new Map();
      const decorations = await placeNativeDecorations({ renderer, session, entities: entities.entities, loose: isLooseProp, skip: e => !keepsBombSites(config.playlist) && isSndOnlyBrush(e, { map: entry.map, entities: entities.entities }), onPlaced: (e, instance) => mannequinVisuals.set(e, instance) });
      if (entry.map === 'mp_nuked') mannequins = createNuketownMannequins({ entities: entities.entities, placed: mannequinVisuals, session, renderer, onBreak: event => { fire('mannequin_break', event); if (!event.remote) net?.relay('map_prop', { type: 'mannequin', id: event.id, part: event.part }); } });
      if (['mp_array', 'mp_mountain'].includes(entry.map)) mapSnow = createMapSnow({ THREE, scene: renderer.scene, trace: sectorTrace, ceiling: renderer.stats.bounds?.maxs?.[2], ...snowProfile(entry.map) });
      looseProps = createLooseProps({ trace: sectorTrace, placements: [...(statics.loose ?? []), ...(decorations.loose ?? [])] });
      shown = first; shownWeapon = loadout.primary;
      // Other players: original multiplayer bodies (resident in the map zone)
      // animated by the original pb_* clips, over the matchmaking relay.
      net = survival ? null : netLink; localId = net?.you ?? 'local';
      colors = createPlayerColorSender(netLink ? data => netLink.relay('color', data) : null, readStoredPlayerColor(globalThis.localStorage));
      colors.announce();
      offMapPropRelay = net?.onRelay(message => {
        if (message.from === localId || message.kind !== 'map_prop') return;
        const { type, id } = message.data ?? {};
        if (type === 'target' && typeof id === 'string') rangeTargets?.hit({ entity: id }, true);
        if (type === 'mannequin' && typeof id === 'string') mannequins?.hit({ entity: id, part: message.data.part, normal: [1, 0, 0] }, true);
      }) ?? null;
      const roleOf = roleFromLobby(net);
      isDirector = directorMode && roleOf(localId) === 'director';
      const aiMode = survival ? 'survival' : config.playlist === 'director' ? 'director' : null;
      let playerMotion = null, dogMotion = null, actorData = null;
      try {
        const [actors, pm, dm] = await Promise.all([loadMpActorData(), loadMpPlayerMotion(), aiMode ? loadMpPlayerMotion(fetch, { kind: 'dog' }) : null]);
        actorData = actors; playerMotion = pm; dogMotion = dm;
        actorService = createActorService({ THREE, scene: renderer.scene, session, actors: actorData, makeTexture: renderer.makeTexture, materialPresentation: renderer.materialPresentation });
      } catch (error) { console.error('Original actors are unavailable:', error); }
      if (directorMode) try { zombieActors = await loadDirectorActors({ THREE, scene: renderer.scene, makeTexture: renderer.makeTexture, materialPresentation: renderer.materialPresentation, eyeTracers: true }); } catch (error) { console.warn('Cross-map zombies unavailable:', error.message); }
      // Bodies this map's own zones carry and the decoders can read (CIA, winter or Cuban sets).
      let resolved = { models: {}, missing: ['soldier', 'juggernaut'] };
      if (actorService) resolved = resolveInfantryModels(name => { try { return !!actorData?.[name] && !actorData[name].absent && !!session.database.findAsset(5, name) && !!session.loadCharacter(name); } catch { return false; } });
      const teamBodies = resolved.models.soldier?.[0] ? { 0: resolved.models.soldier[0], 1: resolved.models.juggernaut?.[0] ?? resolved.models.soldier[0], ffa: resolved.models.soldier[0] } : undefined;
      const combatTeam = id => {
        if (config.playlist === 'ffa') return id;
        if (id === localId) return rules?.players.get(localId)?.team ?? 0;
        const bot = (botMatch?.snapshot?.bots ?? []).find(b => `bot${b.id}` === id);
        return bot ? bot.team : rules?.players.get(id)?.team ?? null;
      };
      const combatContacts = () => {
        const list = [];
        for (const b of botMatch?.snapshot?.bots ?? []) list.push({ id: `bot${b.id}`, name: b.name, team: b.team, weapon: b.weapon, position: b.pos, dead: !!b.dead, handle: b.handle, firing: !!b.anim?.fire, yaw: b.yaw });
        for (const [id, remote] of netMatch?.remotes ?? []) {
          const s = remote.state; if (!s?.pos) continue;
          list.push({ id, name: net?.players.find(p => p.id === id)?.name ?? id, weapon: s.weapon, position: s.pos, dead: remote.alive === false, firing: !!s.firing, yaw: s.yaw });
        }
        return list;
      };
      const killerCamera = killer => {
        const place = (pos, yawDeg, pitchDeg = 0) => { const yaw = (yawDeg ?? 0) * Math.PI / 180, pitch = (pitchDeg ?? 0) * Math.PI / 180; return { position: [pos[0], pos[1], pos[2] + 64], forward: viewForward(yaw, pitch), fov: 65, yaw, pitch, hideViewmodel: true }; };
        const bot = (botMatch?.snapshot?.bots ?? []).find(b => `bot${b.id}` === killer);
        if (bot?.pos) return place(bot.pos, bot.yaw, 0);
        const remote = netMatch?.remotes?.get(killer)?.state;
        return remote?.pos ? place(remote.pos, remote.yaw, remote.pitch) : null;
      };
      let grenadeWorldProp = null;
      if (!survival && !directorMode && loadout.lethal === 'frag') void session.loadProp('weapon_m67_grenade').then(prop => { if (!disposed) grenadeWorldProp = prop; }).catch(() => {});
      if (!survival && !directorMode && hud?.parentElement) combat = attachCombatSlice({ parent: hud.parentElement, loadout: { ...loadout, streaks: config.player?.loadout?.streaks }, appearance: config.player?.appearance, localId, trace: request => sectorTrace(request), THREE, scene: renderer.scene,
        makeGrenadeVisual: () => grenadeWorldProp ? renderer.addProp(grenadeWorldProp) : null,
        contacts: combatContacts, teamOf: combatTeam, killerView: () => ({ self: { position: pmove.getState().position, yaw: lastCamera?.yaw ?? 0, pitch: lastCamera?.pitch ?? 0 } }),
        localState: () => { const s = pmove.getState(); return { position: s.position, dead: netMatch?.alive === false, team: combatTeam(localId) }; },
        onVehicleShot: shot => { try { net?.relay('mpstreak_hit', { id: shot.id, owner: shot.owner, damage: shot.damage }); } catch {} },
        onBlast: ({ hits, weapon, owner, cam }) => {
          const streak = weapon === 'rcxd' || weapon === 'predator_missile';
          const killer = owner || localId;
          let killed = false, struck = false;
          if (!streak) {
            if (botMatch?.role === 'host') for (const hit of hits ?? []) if (hit?.handle != null) { const r = botMatch.damage(hit.handle, { damage: hit.damage, weapon, mod: 'MOD_GRENADE', point: hit.position, actor: { hitLocation: 'torso_upper' } }, 'local', stats); struck = true; if (r?.killed) killed = true; }
            if (struck && killer === localId) feedback?.hit(killed);
            return;
          }
          for (const hit of hits ?? []) {
            if (!hit?.id || hit.id === killer) continue;
            struck = true;
            let result = null;
            if (botMatch?.role === 'host' && botMatch.streakHit) result = botMatch.streakHit(hit.id, hit.damage, { killer, weapon, cam });
            else if (BOT_KEY.test(String(hit.id))) botMatch?.damage(hit.id, { damage: hit.damage, weapon, mod: 'MOD_KILLSTREAK', actor: { hitLocation: 'torso_upper' } }, killer, stats);
            else if (hit.id !== localId) { try { net?.relay('hit', { target: hit.id, weapon, mod: 'MOD_KILLSTREAK', damage: Math.round(hit.damage), location: 'torso_upper', ...(cam?.position && cam?.forward ? { cam: { position: cam.position.slice(0, 3), forward: cam.forward.slice(0, 3), fov: cam.fov ?? 65 } } : {}) }); } catch {} }
            if (result?.killed || result?.dead || (result && result.health <= 0 && result.ignored !== true)) killed = true;
          }
          if (killer === localId && struck) feedback?.hit(killed);
        } });
      if (!survival) netMatch = createMpNetMatch({ net, localId, actors: actorService, motion: playerMotion, bodies: teamBodies, stats, rules: () => rules, roundSurvival: directorMode,
        onLocalDeath: ({ killer, weapon, view } = {}) => {
          playerGuns?.onDeath();
          recorder?.down(); renderer.setViewmodel(null); shown = null; shownWeapon = null; drink = null;
          if (!combat) return;
          const id = killer ?? '', bot = (botMatch?.snapshot?.bots ?? []).find(b => `bot${b.id}` === id), remote = netMatch?.remotes?.get(id)?.state, player = net?.players?.find(p => p.id === id);
          const pictured = view ?? combat.killcamViewFor?.(id, weapon) ?? killerCamera(id);
          combat.onDeath({ killer: id, weapon: weapon ?? '', name: id === localId ? (config.player?.name ?? 'You') : bot?.name ?? player?.name ?? (id || 'Unknown'), clan: id === localId ? (config.player?.clan ?? '') : '', appearance: id === localId ? config.player?.appearance : remote?.appearance ?? null, view: pictured });
        },
        onAssist: () => recorder?.combatAssist(),
        canRespawn: () => botMatch ? botMatch.canRespawn() : true,
        onLocalRespawn: (preset = null) => { combat?.onRespawn(); const s = preset ?? chooseMpSpawn(spawns, { playlist: config.playlist === 'ffa' ? 'ffa' : 'tdm', team: rules?.players.get(localId)?.team ?? 0, initial: false, lands }); pmove.teleport(s.origin); inventory.refillAll(); return s; },
        // With bots, bot-involved kills come from the bot authority (one feed line each);
        // kills between humans add to its score. Streak credit is only this feed, and only for the local killer.
        onFeed: f => { if (botMatch && BOT_KEY.test(f.killer ?? '')) return; botMatch?.humanKill(f); publishFeed(f); },
        onDamage: ({ amount, from, health }) => { const p = pmove?.getState()?.position, source = netMatch?.remotes?.get(from)?.state?.pos; const angle = p && source ? damageIndicatorAngle(p, (lastCamera?.yaw ?? 0) * 180 / Math.PI, { point: source }) : null; hitFeedback?.hit({ amount, health, maxHealth: 100, angle }); } });
      // AI modes on multiplayer maps: 'survival' (stand-in map) and 'director'
      // (the DiRECTOR playlist; the host runs it). Missing module = no AI; a
      // failing module is reported and the game goes on.
      // Survival co-op (2 players, the lobby's survival_coop match): the host runs the AI.
      const coopNet = survival && isSurvivalCoopNet(netLink) ? netLink : null;
      const isHost = coopNet ? coopNet.players.find(p => p.id === coopNet.you)?.host !== false : !net || net.players.find(p => p.id === net.you)?.host !== false;
      mapTriggerApi = createMapTriggers({ entities: entities.entities, brushModels: world.brushModels });
      const mapTriggers = mapTriggerApi;
      // The authored fall volumes on Array and Summit are verified; leave
      // other maps' script-controlled hurt triggers to their game-mode logic.
      mapHazards = ['mp_array', 'mp_mountain'].includes(entry.map) ? createMapHazards({ triggers: mapTriggers, entities: entities.entities, onHurt: hit => {
        if (isDirector) return;
        if (survival) damageSurvivor(hit.damage, { weapon: 'world', mapEntity: hit.entity });
        else netMatch?.damageLocal(hit.damage, null, 'world');
      } }) : null;
      if (aiMode) {
        try{
          arsenal=await createNpcArsenal({THREE,stats});
          const dropNet=coopNet??net,dropLocal=dropNet?.you??'local';
          weaponDrops=createWeaponDrops({net:dropNet,localId:dropLocal,validate:v=>arsenal.validate(v),trace:sectorTrace,players:()=>[{id:dropLocal,...pmove.getState(),role:isDirector?'director':'player',downed:surv.downed,out:!!survEnd,alive:netMatch?.alive!==false},...(survCoop?.session.teammates()??directorPlayers())],
            ground:p=>{const t=sectorTrace({start:p.map((n,i)=>n+(i===2?24:0)),end:p.map((n,i)=>n-(i===2?96:0)),mask:1});return t&&!t.startSolid&&t.fraction<1?[p[0],p[1],p[2]+24-120*t.fraction+3]:null;},
            onGrant:cosmetic=>{if(inventory.drinking||surv.downed||survEnd)return false;inventory.give(cosmetic.weapon);inventory.switchTo(cosmetic.weapon);matchFinishes.set(cosmetic.weapon,cosmetic.finish);shownWeapon=null;void presentWeapon(cosmetic.weapon);return true;},onChange:drops=>dropView?.sync(drops)});
          dropView=createWeaponDropView({THREE,scene:renderer.scene,arsenal,request:id=>weaponDrops.request(id)});
        }catch(error){console.warn('NPC weapon cosmetics unavailable:',error.message);}
        effects = createKinoEffects({ THREE, scene: renderer.scene }); shock = createShellshock(await loadKinoShocks());
        economy = createKinoEconomy({ start: survival ? 0 : 500, unlimited: preview === true && test?.unlimitedPoints === true });
        offhand = createOffhand(stats);
        try {
          const kinoMap = await loadKinoMap(), chest = kinoMap.chests.find(c => c.name.includes('start_chest')) ?? kinoMap.chests[0];
          const bundles = await loadPropBundles(THREE).catch(error => { console.error('Original box models are unavailable:', error); return null; });
          sectorBundles = bundles;
          box = createPlaceableBox({ THREE, scene: renderer.scene, stats, offsets: chestPieceOffsets(chest), bundles, worldModel: name => worldModelInstance(name), equippable: n => !!(stats[n]?.rig || stats[n]?.rigStandIn), displayName });
        } catch (error) { console.error('Mystery Box is unavailable:', error); box = null; }
        const buildSurvival = async () => { if (actorService && (isHost || coopNet || directorMode)) try {
          if (resolved.missing.length) console.warn(`${entry.map}: no decodable ${resolved.missing.join('/')} body in this map's zones; those spawns will report an error.`);
          const npcStyle=()=>{const director=net?.players.find(p=>p.role==='director');return npcAppearance(director&&director.id!==localId?netMatch?.remotes.get(director.id)?.state?.appearance??{}:config.player.appearance);};
          sw = createSurvivalWorld({ actors: actorService, motions: { player: playerMotion, dog: dogMotion }, effects, models: resolved.models,appearance:npcStyle,arsenal, onGunshot: shot => cueGunshot({ gunAudio: combat?.audio ?? guns.get(), weapon: shot.weapon, position: shot.start, local: false }), onHud: state => { this.survivalHud = state; } });
          if (coopNet && !survCoop) survCoop = createSurvivalCoop({ net: coopNet, actors: actorService, playerMotion, sw, bodyFor: i => { const m = i % 2 ? teamBodies?.[1] : teamBodies?.[0]; return m ? { model: m } : null; }, game: {
            ai: () => ai,emote:()=>operatorBody?.emote,weaponFinish:()=>shown?.finishId,appearance:config.player.appearance,playerColor:()=>colors.pc, economy: () => economy, damageLocal: (amount, info) => damageSurvivor(amount, info),
            onDown: () => { inventory.lastStand({ fallback: loadout.secondary, values: [] }); fire('player_downed', { coop: true }); if (ai) { try { ai.onPlayerDowned?.(); } catch (error) { console.error(error); } } else fire('player_down_coop', { player: 'local' }); },
            onRevived: by => { inventory.endLastStand(); surv.downed = false; surv.health = SURVIVAL_PLAYER.maxHealth; fire('player_revived', { by }); },
            onBleedOut: () => { playerGuns?.onDeath(); fire('player_bled_out', {}); },
            onRespawn: () => { inventory.endLastStand(); surv.downed = false; surv.health = SURVIVAL_PLAYER.maxHealth; try { pmove.teleport(spawn.origin); } catch (error) { console.error(error); } fire('player_respawned', {}); },
            waveStart: wave => { sw?.onEvent('wave_start', { wave }); announceWave(wave); },
            waveComplete: wave => { recorder?.round(wave); announceClear(wave); },
            onHitResult: hit => { feedback?.hit(hit.killed, hit.hitLocation); if (hit.killed) recorder?.kill(hit); },
            gameOver: wave => { sw?.onEvent('game_over', { wave }); showSurvivalEnd(wave); },
            restart: () => resetSurvival?.(),
          } });
          else if (survCoop) survCoop.setWorld?.(sw);
          if (directorMode && !isHost) return; // snapshots, never a second AI authority
          if (coopNet && !isHost) return; // the client draws the host's AI
          const mod = await loadAIModule(aiMode);
          if (mod?.createAI) {
            const world = {
              version: AI_HOOK_VERSION, mode: aiMode, THREE, scene: renderer.scene, makeTexture: renderer.makeTexture, actors: actorService, session,
              mapId: entry.map, map: { id: entry.map, name: entry.map, standIn: survival, title: entry.title },
              trace: sectorTrace, traceWorld: request => session.trace(request), registerNavigation, entities: entities.entities, spawns, triggers: mapTriggers,
              player: { state: () => { const s = pmove.getState(); return { position: s.position, eyeHeight: s.eyeHeight, stance: s.stance, velocity: s.velocity, health: surv.health, maxHealth: SURVIVAL_PLAYER.maxHealth, downed: surv.downed, role: roleOf(localId), targetable: roleOf(localId) !== 'director' && !surv.reviveAt && !practiceFlags.notarget }; },
                damage: (amount, info) => roleOf(localId) === 'director' ? { health: surv.health, downed: false } : damageSurvivor(amount, info), shellshock: (seconds, name) => shock.start(seconds, name) },
              economy: { add: (points, reason) => economy.add(points, reason), spend: points => economy.spend(points), get points() { return economy.points; } },
              infantry: sw.infantry, shop: sw.shop, waves: sw.waves,
              zombieActors,
              npcAppearance:directorMode?npcStyle:null,
              unitReady: kind => resolved.models[kind.startsWith('jug_') ? 'juggernaut' : kind.startsWith('dog') ? 'dog' : kind === 'chopper' ? 'chopper' : 'soldier']?.length > 0,
              box: box && { place: (origin, yaw) => box.place(origin, yaw), get moves() { return box.moves; }, fireSale: seconds => box.fireSale(seconds), get fireSaleActive() { return box.fireSaleActive; } },
              // DiRECTOR host: the match link, other players, and damage to them.
              // The director (lobby role) is never a target: left out here, and the
              // local player reports targetable:false and takes no damage when directing.
              matchNet: net, players: directorPlayers,
              damageRemotePlayer: (id, amount, info = {}) => {
                const hit = { target: id, weapon: String(info.weapon ?? 'director').slice(0, 32), damage: Math.max(0, Math.min(1000, Math.round(amount))), location: info.hitLocation ?? 'torso_upper' };
                if (directorMode) { hit.damage = Math.min(1000, hit.damage + (pendingDirectorDamage.get(id)?.damage ?? 0)); pendingDirectorDamage.set(id, hit); } else net?.relay('hit', hit);
              },
              ...(survCoop ? survCoop.aiWorld : {}),
              on, emit: (event, data) => {if(event==='ai_weapon_drop')weaponDrops?.add(data.origin,data.cosmetic); sw.onEvent(event, data); fire('hud_' + event, data); if (event === 'wave_start' || event === 'round_start') { if (event === 'wave_start') announceWave(data?.wave); playerGuns?.onRoundStart(); } if (event === 'wave_end') { recorder?.round(data.wave); announceClear(data?.wave); } if (event === 'game_over' && survival) showSurvivalEnd(data?.wave ?? data?.round ?? 0); }, random: Math.random,
            };
            ai = validateAIInstance(await mod.createAI(world, directorMode ? { campaign: true } : {}));
          }
        } catch (error) { console.error(`${aiMode} AI failed to start; continuing without it.`, error); ai = null; } };
        await buildSurvival();
        if (survival && !coopNet && ai) {
          sectorWorld = createSectorWorld({ THREE, scene: renderer.scene, trace: request => clip.trace(request), bundles: sectorBundles });
          survivalSectors = createDirectorCampaign({ sectors: directorSectors(ai.debugGraph.nodes, spawn.origin), players: ['local'], supportReady: kind => kind !== 'squad' || !!resolved.models.soldier?.length, install(item, sector) { if (item.kind === 'squad') try { soloFriendlies.set(item.id, ai.spawnActor({ friendly: true, origin: sector.origin, scale: 1 + sector.level * .25 })); } catch { return false; } return true; } });
          survivalSectors.setPoints('local', economy.points); sectorWorld.update(survivalSectors.state); for (const graph of navigationGraphs) sectorWorld.syncNavigation(graph);
        }
        if (directorMode) {
          if (!net || !sw || (isHost && !ai)) throw Error('DiRECTOR needs a network lobby and a ready native AI map.');
          const zombieView = !isHost && zombieActors ? createKinoSnapshotView({ actors: zombieActors, motions: await loadKinoCoopMotions() }) : null;
          directorNet = createDirectorNet({ net, sw, ai: () => ai, players: directorPlayers, stats, zombieView, onHitResult: hit => { feedback?.hit(hit.killed, hit.hitLocation); if (hit.killed) recorder?.kill(hit); } });
          offDirectorEvents = net.onRelay(message => { if (message.from !== net.players.find(p => p.host)?.id || message.kind !== 'coop') return; const d = message.data ?? {}; if (d.e === 'director_revive' && d.target === localId) netMatch.roundRespawn(); else if (d.e === 'sector_heal' && d.target === localId) netMatch.heal(Math.min(10, Math.max(0, Number(d.amount) || 0))); else if (d.e === 'director_mysterybox' && Array.isArray(d.origin)) box?.place(d.origin, d.yaw); else if (['ai_fire', 'ai_explosion'].includes(d.e)) sw.onEvent(d.e, d); });
          sectorWorld = createSectorWorld({ THREE, scene: renderer.scene, trace: request => clip.trace(request), bundles: sectorBundles });
          sectorWorld.update(campaignState()); for (const graph of navigationGraphs) sectorWorld.syncNavigation(graph);
          let iceServers = []; try { const response = await fetch('/api/voice-config'); if (response.ok) iceServers = (await response.json()).iceServers ?? []; } catch {}
          paVoice = createDirectorVoice({ net, position: () => pmove.getState().position, speakers: () => sectorWorld.speakers, iceServers, onStatus: text => { useNotice = { text, until: surv.t + 8 }; } });
          if (isDirector) { renderer.setViewmodel(null); directorUI = mountDirectorUI({ canvas, root: canvas.parentElement, ai, players: directorPlayers, voice: paVoice }); }
          else { const button = document.createElement('button'); button.className = 'director-pa-listen'; button.textContent = 'Enable nearby wall PA'; button.onclick = async () => { try { if (paVoice.enabled) { paVoice.stop(); button.textContent = 'Enable nearby wall PA'; } else { await paVoice.start(); button.textContent = 'Mute wall PA'; } } catch (error) { button.textContent = error.message; } }; canvas.parentElement.append(button); }
        }
        // Survival restart in place (co-op: the host's Restart, relayed to the other player).
        resetSurvival = async () => {
          heardWave = 0; clearedWave = 0; directorStingers.reset(); matchVoice.cancel();
          recorder = newRecorder(); hud?.parentElement?.classList.remove('is-ended');
          weaponDrops?.reset();matchFinishes.clear();
          try { ai?.dispose(); } catch (error) { console.error(error); } ai = null;
          try { sw?.dispose(); } catch (error) { console.error(error); } sw = null;
          try { survEnd?.dispose(); } catch {} survEnd = null;
          economy = createKinoEconomy({ start: survival ? 0 : 500, unlimited: preview === true && test?.unlimitedPoints === true });
          inventory.endLastStand(); for (const w of inventory.weapons) inventory.take(w.name); inventory.give(loadout.secondary); inventory.give(loadout.primary);
          Object.assign(surv, { health: SURVIVAL_PLAYER.maxHealth, t: 0, lastDamage: -Infinity, downed: false, indicator: null });
          try { pmove.teleport(spawn.origin); } catch (error) { console.error(error); }
          survCoop?.reset(); modeHudKey = '';
          await buildSurvival();
          hud?.querySelector('[data-capture]')?.removeAttribute('hidden');
        };
      }
      // Multiplayer bots (TDM / FFA / Domination / S&D / HQ): the host (or solo player) runs
      // the bot authority; other lobby members draw its relayed snapshot. A map without a
      // bot path pack plays on without bots.
      const botSettings = normalizeBotSettings(config.bots);
      if (!survival && !directorMode && netMatch && actorService && botsRun(config.playlist, botSettings)) try {
        setLoading('Placing bots…', .98);
        let botBody = resolved.models.soldier?.[0] ?? null;
        try { if (actorData?.[RECON_BODY] && !actorData[RECON_BODY].absent && session.database.findAsset(5, RECON_BODY) && session.loadCharacter(RECON_BODY)) botBody = RECON_BODY; } catch { /* the decodable soldier body stays the hit target */ }
        botSw = createSurvivalWorld({ actors: actorService, motions: { player: playerMotion }, effects, onGunshot: shot => cueGunshot({ gunAudio: combat?.audio ?? guns.get(), weapon: shot.weapon, position: shot.start, local: false }), models: { soldier: botBody ? [botBody] : [] } });
        botLooks = createBotOperators({ THREE, scene: renderer.scene, onError: error => console.warn('Bot customizer body unavailable:', error.message) });
        const hostId = net?.players.find(p => p.host)?.id ?? localId;
        const local = {
          state: () => { const s = pmove.getState(); return { position: s.position, eyeHeight: s.eyeHeight, stance: s.stance, velocity: s.velocity, health: netMatch.health, alive: netMatch.alive, targetable: !practiceFlags.notarget && !combat?.blocksPlayer }; },
          damage: (amount, killer, weapon, info = {}) => netMatch.damageLocal(amount, killer, weapon, info.hitLocation ?? 'torso_upper', info.cam),
          respawn: spawn => netMatch.forceRespawn(spawn),
        };
        if (hostId === localId) {
          const { createMpBots } = await import('./ai/mp-bots.mjs');
          botMatch = await createBotMatchHost({ mode: config.playlist, settings: botSettings, entities: entities.entities, mapId: entry.map, trace: sectorTrace, net, localId, rules: () => rules, local, infantry: botSw.infantry, createBots: createMpBots, onFeed: publishFeed,
            onEvent: d => { if (d?.e === 'bot_fire') botSw?.onEvent('ai_fire', d); if (d?.e === 'round_reset') playerGuns?.onRoundStart(); if (['dom_captured', 'sd_planted', 'sd_defused', 'hq_captured'].includes(d?.e) && (!d.by || d.by === localId || d.by === 'local')) recorder?.objective(); },
            remotes: () => [...netMatch.remotes.values()].filter(r => r.state).map(r => ({ id: r.id, position: r.state.pos, stance: r.state.stance, velocity: r.state.vel, alive: r.alive && r.state.alive, health: r.state.health })) });
          offBotRelay = net?.onRelay(message => botMatch?.onRelay(message)) ?? null;
        } else botMatch = createBotMatchView({ mode: config.playlist, entities: entities.entities, net, hostId, localId, rules: () => rules, local, infantry: botSw.infantry, onFeed: publishFeed, onEvent: d => { if (d?.e === 'bot_fire') botSw?.onEvent('ai_fire', d); if (d?.e === 'round_reset') playerGuns?.onRoundStart(); } });
        // Round-based modes start humans on their side's original spawns.
        const start = botMatch.spawnFor(); if (start) { pmove.teleport(start.origin); endSpawn = start; }
      } catch (error) { console.error('Multiplayer bots failed to start; continuing without them.', error); try { botMatch?.dispose(); botSw?.dispose(); botLooks?.dispose(); } catch {} botMatch = null; botSw = null; botLooks = null; }
      if (botMatch?.role === 'view') combat?.setAuthority(false);
      if (combat && net?.onRelay) offStreak = net.onRelay(message => {
        if (!message || message.from === localId) return;
        if (message.kind === 'mpstreak') combat.applyReplicas(message.from, message.data?.vehicles);
        else if (message.kind === 'mpstreak_hit') {
          const data = message.data ?? {};
          if (data.owner && data.owner !== localId && !(net.players?.find(p => p.id === localId)?.host && BOT_KEY.test(data.owner))) return;
          combat.damageOwned(data.id, data.damage);
        }
      }) ?? null;
      loading?.progress(1, 'Ready'); loading?.done(); loading = null;
      feedback = createCombatFeedback(hud);
      hud?.querySelector('[data-capture]')?.removeAttribute('hidden');
      this.report = { stage: STAGE.id, map: entry.map, aiMode, ai: !!ai, bots: botMatch ? { role: botMatch.role, mode: config.playlist, count: botMatch.bots?.bots.length ?? null } : null, box: !!box, spawn: pmove.spawn, render: renderer.stats, entities: entities.entityCount, loadout, gameplayReady: false };
      // Loopback-only debug hook (preview = server-attested dev unlock).
      if (typeof window !== 'undefined' && preview === true && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) window.__codCityMp = { report: this.report, fire: () => debugFire.fire(), state: () => ({ player: pmove.getState(), weapon: inventory.state, camera: lastCamera && { yaw: lastCamera.yaw, pitch: lastCamera.pitch }, health: surv.health, points: economy?.points ?? null, hud: sw?.hud ?? null, box: box?.state ?? null, focus: focus?.label ?? null }),
        teleport: o => pmove.teleport(o), trace: r => clip.trace(r), spawns: () => spawns, placeBox: (o, y = 0) => box?.place(o, y), infantry: sw?.infantry ?? null, damage: (a, info) => damageSurvivor(a, info), ai: () => ai?.state ?? null, bots: () => botMatch?.bots?.state ?? botMatch?.objective ?? null,
        // For AI-thread debugging on multiplayer maps (loopback preview only).
        scene: renderer.scene, THREE, makeTexture: renderer.makeTexture, session: { loadCharacter: name => session.loadCharacter(name) }, actors: actorService };
      const remoteGuns = () => [...(netMatch?.remotes?.values?.() ?? [])].filter(r => r.state?.pos).map(r => ({ id: r.id, position: r.state.pos, yaw: (r.state.yaw ?? 0) * Math.PI / 180, pitch: (r.state.pitch ?? 0) * Math.PI / 180, eyeHeight: 60, alive: r.alive !== false }));
      playerGuns = createPlayerGunDrops({
        mode: directorMode ? 'director' : survival ? 'survival' : (config.playlist || 'tdm'),
        trace: request => sectorTrace(request), net, localId, inventory, players: remoteGuns,
        pose: () => { const p = pmove.getState(); return { position: p.position, yaw: lastCamera?.yaw ?? 0, pitch: lastCamera?.pitch ?? 0, eyeHeight: p.eyeHeight, alive: netMatch ? netMatch.alive !== false && !survEnd : !surv.downed && !survEnd, downed: !!surv.downed }; },
      });
      gunView = createGunDropView({ THREE, scene: renderer.scene, trace: request => sectorTrace(request), players: remoteGuns, loadGun: async drop => {
        const name = stats[drop.weapon]?.rig ?? stats[drop.weapon]?.rigStandIn ?? drop.weapon;
        const entry = await rigs.load(name, { finish: drop.finish && drop.finish !== 'standard' ? drop.finish : null, world: true });
        return { root: entry.rig.root, dispose: () => entry.dispose() };
      } });
      const yaw = spawn.angles[1] * Math.PI / 180, v = first.motion.pack.variant, s = stats[loadout.primary];
      // Networked: the lobby's players (teams a/b). Solo preview: the local
      // player plus an empty enemy slot so the playlist rules can run.
      return { controllerSettings: { fixedStep: 1 / 60, maxSteps: 6, yaw, pitch: 0, hipFov: 65, adsFov: v.adsZoomFov?.[0] || 65, adsInSeconds: (s.adsTransInTime || v.timingMs.adsIn) / 1000, adsOutSeconds: (s.adsTransOutTime || v.timingMs.adsOut) / 1000 },
        players: net ? rulesPlayers(net, loadout) : [{ id: 'local', team: 0, loadout }, { id: 'open-slot', team: 1 }] };
    },
    step(command, dt, matchRules, frame) {
      rules = matchRules;
      playerGuns?.step(command, dt);
      if (playerGuns && playerGuns.revision !== gunRevision) { gunRevision = playerGuns.revision; shownWeapon = null; }
      if (survEnd) return;
      directorUI?.step(dt); directorNet?.step(dt); paVoice?.step();
      recorder?.tick(dt);
      presentation?.tick(dt,inventory.current?.name);
      for (const hit of inventory.takeHits()) {
        cueCityStrike({ gunAudio: combat?.audio ?? guns.get(), weapon: hit.weapon, hit, sounds: stats?.[hit.weapon]?.sounds });
        if (hit.actor?.vehicle) {
          if (hit.actor.replica) { try { net?.relay('mpstreak_hit', { id: hit.actor.actorId, owner: hit.actor.owner, damage: hit.damage }); } catch {} }
          else combat?.damageOwned(hit.actor.actorId, hit.damage);
          feedback?.hit(false);
          renderer.addImpact(hit);
        }
        else if (hit.actor?.playerId) { if (netMatch?.reportHit(hit)) feedback?.hit(false, hit.actor.hitLocation); }
        else if (hit.actor && directorNet?.hit(hit)) { /* Director host applies survivor shots */ }
        else if (hit.actor && survCoop?.hit(hit, hit.damage)) { /* co-op client: the host applies it */ }
        else if (hit.actor && botMatch && (BOT_KEY.test(String(hit.actor.actorId)) || botMatch.isBotActor(hit.actor.actorId))) {
          try { const r = botMatch.damage(hit.actor.actorId, hit, 'local', stats); feedback?.hit(!!r?.killed, hit.actor.hitLocation); if (r?.killed) recorder?.kill(hit.actor); } catch (error) { console.error(error); }
        }
        else if (hit.actor && ai) { try { const r = ai.damageActor(hit.actor.actorId, { amount: hit.damage, weapon: hit.weapon, hitLocation: hit.actor.hitLocation, bone: hit.actor.bone, point: hit.point, distance: hit.distance, mod: hit.mod ?? methodOfDeath(stats[hit.weapon]) }); feedback?.hit(r?.killed, hit.actor.hitLocation); if (r?.killed) recorder?.kill(hit.actor); } catch (error) { console.error(error); } }
        else if (!hit.actor && !mannequins?.hit(hit) && !rangeTargets?.hit(hit)) renderer.addImpact(hit);
      }
      const p = pmove.getState();
      rangeTargets?.step(dt);
      mannequins?.step(dt);
      mapSnow?.step(dt, p.position, !isDirector);
      if (!isDirector) mapHazards?.step(p.position);
      // Survival / DiRECTOR: regeneration, AI, the box and use prompts.
      surv.t += dt;
      if (surv.reviveAt && surv.t >= surv.reviveAt) { surv.reviveAt = null; surv.health = 100; pmove.teleport(spawn.origin); }
      if (!surv.downed && surv.health < SURVIVAL_PLAYER.maxHealth && surv.t - surv.lastDamage > SURVIVAL_PLAYER.regenDelay) surv.health = SURVIVAL_PLAYER.maxHealth;
      if (ai) try { ai.step(dt); } catch (error) { console.error(error); }
      if (botMatch) try { botMatch.step(dt); botCallouts.sync(botMatch.snapshot, ear()); } catch (error) { console.error(error); }
      if (combat && net) { streakRelay -= dt; if (streakRelay <= 0) { streakRelay = 0.1; try { net.relay('mpstreak', { vehicles: combat.ownedSnapshot() }); } catch {} } }
      try {
        const shoves = [{ position: p.position }];
        for (const r of netMatch?.remotes.values() ?? []) if (r.state?.pos) shoves.push({ position: r.state.pos });
        for (const b of botMatch?.bodies?.() ?? []) if (!b.dead && b.pos) shoves.push({ position: b.pos });
        looseProps?.step(dt, shoves);
      } catch (error) { console.error(error); }
      if (directorMode && isDirector && (directorDamageTimer -= dt) <= 0) { directorDamageTimer = .1; for (const hit of pendingDirectorDamage.values()) net.relay('hit',hit); pendingDirectorDamage.clear(); }
      if (directorMode) { updateDirectorHud(); if (!isDirector && netMatch?.alive && command?.pressed?.use) { const sector = sectorFocus(p.position); if (sector) openSector(sector); } }
      if (survivalSectors) {
        survivalSectors.setPoints('local', economy.points); sectorWorld.update(survivalSectors.state);
        const c = survivalSectors.state, perks = c.survivors[0].perks, newPerk = perks.find(p => !previousPerks.includes(p)); previousPerks = [...perks];
        if (newPerk) { recorder?.activity('sodasDrank'); matchVoice.jingle('perk'); inventory.drink(2); drink = { mesh: sectorWorld.bottle(newPerk), t: 0 }; drink.mesh.position.set(10, 1, -4); renderer.setViewmodel(drink.mesh); }
        const max = perks.includes('juggernog') ? JUGGERNAUT_HEALTH : 100;
        if (!surv.reviveAt && surv.t - surv.lastDamage > 2.5 && !surv.downed) surv.health = max;
        inventory.setPerkScales({ reload: perks.includes('speedcola') ? PERK_RELOAD_MULTIPLIER : 1, rate: perks.includes('doubletap') ? PERK_RATE_MULTIPLIER : 1 });
        for (const sector of c.sectors) for (const item of sector.installations) {
          if (item.kind === 'squad') {
            let id = soloFriendlies.get(item.id), actor = ai.state.actors.find(a => a.id === id);
            if (actor && actor.state !== 'dead') supportTimers.set(item.id, surv.t + 60 / (1 + sector.level * .25));
            else if (sector.powered && sector.level > 0 && surv.t >= (supportTimers.get(item.id) ?? 0)) { if (id) ai.despawn(id); id = ai.spawnActor({ friendly: true, origin: sector.origin, scale: 1 + sector.level * .25 }); soloFriendlies.set(item.id, id); supportTimers.set(item.id, surv.t + 60 / (1 + sector.level * .25)); }
            if (id) ai.setActorActive(id, sector.powered);
          }
          if (!sector.powered || surv.t < (supportTimers.get(`${item.id}:effect`) ?? 0)) continue;
          if (item.kind === 'medic' && !surv.downed && !surv.reviveAt && Math.hypot(...p.position.map((n,i)=>n-sector.origin[i])) < 150) surv.health = Math.min(max, surv.health + 10);
          if (item.kind === 'sentry') { const start = [sector.origin[0],sector.origin[1],sector.origin[2]+55], target = ai.state.actors.find(a => !a.friendly && a.state !== 'dead' && Math.hypot(...a.pos.map((n,i)=>n-start[i]))<1000 && sectorTrace({start,end:[a.pos[0],a.pos[1],a.pos[2]+40],mask:1}).fraction > .99); if (target) { ai.damageActor(target.handle ?? target.id,{amount:22+sector.level*6,friendlyAttack:true}); sw.onEvent('ai_fire',{start,end:[target.pos[0],target.pos[1],target.pos[2]+40],hit:true}); } }
          supportTimers.set(`${item.id}:effect`, surv.t + (item.kind === 'sentry' ? .25 : 1));
        }
        if (!surv.downed && command?.pressed?.use) { const sector = sectorFocus(p.position); if (sector) openSector(sector); }
        const near = sectorFocus(p.position); if (near && !sectorMenu) useNotice = { text: `E · ${near.name} power hub`, until: surv.t + .15 };
      }
      weaponDrops?.step();
      if ((box||dropView) && economy) {
        box?.step(dt, ctx()); updateFocus(p, frame.camera);
        if (command?.pressed?.use && focus) { const r = focus.use(ctx()); const activity = purchaseStat(r); if (activity) recorder?.activity(activity); if (r && !r.bought && r.reason === 'no_money') useNotice = { text: survival ? 'Not enough money' : 'Not enough points', until: surv.t + 1.5 }; }
      }
      if (command?.pressed?.use && !focus && sw?.hud.intermission !== null && sw?.hud.intermission !== undefined) { try { ai?.skipIntermission?.(); } catch (error) { console.error(error); } }
      netMatch?.step(dt, { pos: p.position, vel: p.velocity, yaw: (frame.camera?.yaw ?? 0) * 180 / Math.PI, pitch: (frame.camera?.pitch ?? 0) * 180 / Math.PI, stance: p.stance, weapon: inventory.current?.name, ads: !!command?.ads, firing: !!command?.fire, sprint: !!p.sprint,appearance:config.player.appearance,weaponFinish:shown?.finishId,emote:operatorBody?.emote,pc:colors.pc });
      if (!isDirector && netMatch?.alive && !shown && inventory.current && !presenting) presentWeapon(inventory.current.name);
      lastCamera = frame.camera;
      paintPractice(frame);
    },
    render(frame) {
      if (!renderer) return;
      const clockRemaining = botMatch ? botMatch.remaining : rules?.remaining;
      if (!survival && !directorMode && clockRemaining != null) {
        if (!hurried && clockRemaining > 0 && clockRemaining <= 30) { hurried = true; matchVoice.line('hurry'); }
        if (!timeSpoken && clockRemaining <= 0) { timeSpoken = true; matchVoice.line('time'); }
      }
      if (!survival && rules?.phase === 'ended' && !survEnd) showSurvivalEnd(0);
      const now = performance.now(), dt = lastRender === null ? 0 : Math.min(.25, Math.max(0, (now - lastRender) / 1000)); lastRender = now;
      try { netMatch?.render(dt); survCoop?.render(dt); } catch (error) { console.error(error); }
      try { gunView?.sync(playerGuns?.snapshot() ?? [], frame.camera); } catch (error) { console.error(error); }
      if (ai) try { ai.render(dt); } catch (error) { console.error(error); }
      if (botMatch) try { botMatch.render(dt); botSw?.render(dt); botLooks?.sync(botMatch.bodies?.() ?? [], dt, pmove.getState()?.position); } catch (error) { console.error(error); }
      directorNet?.render(dt);
      const teams = !survival && !directorMode && config?.playlist !== 'ffa';
      const wear = (base, pc, team) => wornAppearance(base, pc, { teams, team });
      const youTeam = rules?.players?.get?.(localId)?.team ?? 0;
      const bodies = survCoop?.session.teammates() ?? [...(netMatch?.remotes.values() ?? [])].filter(r => r.state && roleFromLobby(net)(r.id) !== 'director').map(r => ({ id: r.id, ...r.state, pc: r.pc, out: !r.alive, dead: !r.alive }));
      operatorBody?.step(dt,{...pmove.getState(),appearance:wear(config.player.appearance,colors.pc,youTeam),yaw:(frame.camera.yaw??0)*180/Math.PI,viewForward:frame.camera.forward,thirdPerson:!!frame.camera.showBody,weapon:inventory?.current?.name,paused:frame.viewmodel.command.active===false,ads:frame.viewmodel.command.ads,firing:frame.viewmodel.command.fire,out:!!directorUI||!!survEnd,downed:surv.downed,dead:(netMatch!=null&&netMatch.alive===false)||(surv.downed&&!survCoop)},bodies.map(r=>{const person=net?.players?.find(p=>p.id===r.id);const look=moderateRemoteBody(r,{id:r.id,name:person?.name||r.name||'',clan:person?.clan||r.clan||''});return {...look,appearance:wear(look.appearance,look.pc,rules?.players?.get?.(r.id)?.team??r.team??0)};}));
      operatorBody?.step(dt,{...pmove.getState(),appearance:wear(config.player.appearance,colors.pc,youTeam),yaw:(frame.camera.yaw??0)*180/Math.PI,viewForward:frame.camera.aimForward??frame.camera.forward,weapon:inventory?.current?.name,thirdPerson:frame.camera.thirdPerson===true&&frame.camera.thirdPersonAllowed===true,paused:frame.viewmodel.command.active===false,ads:frame.viewmodel.command.ads,firing:frame.viewmodel.command.fire,out:!!directorUI||!!survEnd,downed:surv.downed,dead:(netMatch!=null&&netMatch.alive===false)||(surv.downed&&!survCoop)},bodies.map(r=>{const person=net?.players?.find(p=>p.id===r.id);const look=moderateRemoteBody(r,{id:r.id,name:person?.name||r.name||'',clan:person?.clan||r.clan||''});return {...look,appearance:wear(look.appearance,look.pc,rules?.players?.get?.(r.id)?.team??r.team??0)};}));
      for(const r of netMatch?.remotes.values()??[])r.handle?.setRendered(!operatorBody?.ready(r.id)||!r.alive);
      for(const r of survCoop?.session.remotes.values()??[])if(operatorBody?.ready(r.id))r.handle?.setVisible(false);
      try { sw?.render(dt); box?.render(); effects?.update(dt); } catch (error) { console.error(error); }
      const combatCam = !survEnd && !directorUI ? combat?.camera() : null;
      const aimFov = viewmodelFov(shownWeapon, viewAds);
      const gameplayCam = { ...frame.camera, viewmodelFov: aimFov };
      const shownCam = survEnd?.camera({ ...frame.camera, viewmodelFov: aimFov },dt) ?? (directorUI ? { ...frame.camera, overhead: directorUI.camera, hideViewmodel: true } : combatCam ? { ...frame.camera, ...combatCam, viewmodelFov: aimFov, hideViewmodel: true } : presentCamera(gameplayCam, { trace: request => session?.trace?.(request) }));
      renderer.render(shownCam);
      try { if (combat) combat.render({ camera: shownCam }); guns.listen(shownCam.ear ?? shownCam.position, shownCam.forward); } catch (error) { console.error(error); }
      const ear = shownCam.eye ?? frame.camera.eye ?? frame.camera.position;
      const earForward = shownCam.aimForward ?? frame.camera.aimForward ?? frame.camera.forward;
      try { if (combat) combat.render({ camera: shownCam }); guns.listen(ear, earForward); } catch (error) { console.error(error); }
      const canvasEl = hud?.parentElement?.querySelector('canvas'), filter = shock?.filter() ?? '';
      if (canvasEl && canvasEl.style.filter !== filter) canvasEl.style.filter = filter;
      if (hud && !directorMode && (economy || sw)) renderModeHud();
      if (directorMode) updateDirectorHud();
      if (survEnd) survEnd.poll({ wii: inputRef?.wiimote?.state ?? null, pad: inputRef?.ownPad ? inputRef.ownPad() : [...(navigator.getGamepads?.() ?? [])].find(p => p?.connected && p.mapping === 'standard') ?? null });
      const cross = hud?.querySelector('.kino-crosshair'), ptr = frame.camera.pointer;
      feedback?.render(ptr, inventory.state); if (cross) cross.classList.toggle('is-ads', !!frame.viewmodel.command.ads);
      if (cross) { cross.style.left = ptr ? `calc(50% + ${ptr.x * 50}%)` : ''; cross.style.top = ptr ? `calc(50% + ${ptr.y * 50}%)` : ''; cross.style.visibility = combat?.blocksPlayer ? 'hidden' : ''; }
      const w = inventory.state, remaining = botMatch ? botMatch.remaining : rules?.remaining ?? 600;
      const clock = remaining === null ? `ROUND ${botMatch?.objective?.round ?? 1}` : `${Math.floor(remaining / 60)}:${String(Math.floor(remaining % 60)).padStart(2, '0')}`;
      feed = feed.filter(f => f.until > now);
      const name = id => id === localId ? (config.player?.name ?? 'You') : net?.players.find(p => p.id === id)?.name ?? botMatch?.nameOf(id) ?? id;
      const objectiveLine = botMatch?.objectiveText() ?? '';
      if (hud && objectiveLine !== lastObjective) { lastObjective = objectiveLine; const o = hud.querySelector('[data-objective]'); if (o) { o.hidden = !objectiveLine; o.textContent = objectiveLine; } }
      const feedText = feed.map(f => `${f.killer ? name(f.killer) : 'World'} [${displayName(f.weapon || 'kill')}] ${name(f.victim)}`).join('\n');
      const status = netMatch && !netMatch.alive ? (botMatch && !botMatch.canRespawn() ? (config.playlist === 'sd' ? 'Eliminated · back next round' : 'Your HQ stands · respawn when it falls') : 'Respawning…') : rules?.phase === 'ended' ? (rules.winner === 'draw' ? 'Draw' : 'Match over') : '';
      // FFA with bots: your score against the leader's.
      const ffaScores = botMatch && config.playlist === 'ffa' ? Object.values(botMatch.scores) : null;
      const shownScores = ffaScores ? [rules?.players.get(localId)?.score ?? 0, Math.max(0, ...ffaScores)] : rules?.scores;
      const gunHint = status ? '' : (playerGuns?.hint ?? '');
      const key = [w.weapon, w.clip, w.stock, clock, shownScores?.join(), feedText, status, gunHint, netMatch?.health].join(':');
      if (hud && key !== lastHudKey) {
        lastHudKey = key;
        hud.querySelector('[data-clip]').textContent = w.clip; hud.querySelector('[data-clip]').classList.toggle('empty', w.clip === 0);
        hud.querySelector('[data-stock]').textContent = w.stock;
        hud.querySelector('[data-weapon]').textContent = w.weapon ? displayName(w.weapon) : '';
        const clockEl = hud.querySelector('[data-clock]'), alliesEl = hud.querySelector('[data-score-allies]'), axisEl = hud.querySelector('[data-score-axis]');
        if (clockEl && !directorMode) clockEl.textContent = clock; if (alliesEl) alliesEl.textContent = shownScores?.[0] ?? 0; if (axisEl) axisEl.textContent = shownScores?.[1] ?? 0;
        const f = hud.querySelector('[data-feed]'); if (f) { f.textContent = ''; f.hidden = true; }
        // Status (respawning, match over) owns the hint line; otherwise the mode HUD's prompts do.
        const st = hud.querySelector('[data-hint]'); if (!directorMode && (status || gunHint || !(economy || sw))) { st.hidden = !(status || gunHint); st.textContent = status || gunHint; } else if (st.dataset.status) { modeHudKey = ''; }
        st.dataset.status = status;
      }
    },
    playEmote(id) { return !!operatorBody?.playEmote?.(id); },
    toggleFlashlight() { return operatorBody?.toggleFlashlight(); },
    hudSnapshot() {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const ffa = config?.playlist === 'ffa';
      const meRule = rules?.players?.get?.(localId);
      const mySide = botMatch?.sideOf?.(localId) ?? (meRule?.team === 1 ? 'axis' : 'allies');
      const styled = new Map((presentation?.players?.() ?? []).map(p => [p.id, p]));
      const rows = new Map();
      const push = row => { if (row?.id) rows.set(row.id, { ...(rows.get(row.id) ?? {}), ...row }); };
      const localState = pmove?.getState?.();
      const localCard = styled.get(localId) ?? config?.player ?? {};
      push({ id: localId, name: config?.player?.name ?? 'You', clan: localCard.clan ?? config?.player?.clan ?? '', color: unpackPlayerColor(colors.pc), team: meRule?.team ?? 0, side: ffa ? localId : mySide, score: meRule?.score ?? 0, kills: meRule?.kills ?? 0, deaths: meRule?.deaths ?? 0, alive: netMatch ? netMatch.alive !== false : meRule?.alive !== false, downed: !!surv?.downed, position: localState?.position ?? null, you: true, friendly: false, nameStyle: localCard.nameStyle ?? config?.player?.nameStyle ?? null, weapon: inventory?.current?.name ?? '' });
      for (const remote of netMatch?.remotes?.values?.() ?? []) {
        if (!remote.state?.pos) continue;
        const rule = rules?.players?.get?.(remote.id);
        const person = styled.get(remote.id) ?? net?.players?.find(p => p.id === remote.id) ?? {};
        const side = ffa ? remote.id : (botMatch?.sideOf?.(remote.id) ?? (rule?.team === 1 ? 'axis' : 'allies'));
        push({ id: remote.id, name: person.name || remote.id, clan: person.clan ?? '', color: unpackPlayerColor(remote.pc), team: rule?.team ?? (side === 'axis' ? 1 : 0), side, score: rule?.score ?? 0, kills: rule?.kills ?? 0, deaths: rule?.deaths ?? 0, alive: remote.alive !== false && remote.state.alive !== false, downed: false, position: remote.state.pos, you: false, friendly: !ffa && side === mySide, nameStyle: person.nameStyle ?? null, weapon: remote.state.weapon ?? '', ...(remote.crosshair || remote.state.crosshair ? { crosshair: remote.crosshair || remote.state.crosshair } : {}), ...(remote.pc == null ? {} : { pc: remote.pc }) });
      }
      for (const mate of survCoop?.session?.teammates?.() ?? []) {
        const person = styled.get(mate.id) ?? {};
        push({ id: mate.id, name: mate.name || person.name || mate.id, clan: person.clan ?? '', color: unpackPlayerColor(mate.pc), team: 0, side: 'allies', score: mate.points ?? 0, kills: 0, deaths: 0, alive: !mate.out, downed: !!mate.downed, position: mate.pos, you: false, friendly: !mate.out, nameStyle: person.nameStyle ?? null, weapon: mate.weapon ?? '', ...(mate.crosshair ? { crosshair: mate.crosshair } : {}), ...(mate.pc == null ? {} : { pc: mate.pc }) });
      }
      const snap = botMatch?.snapshot;
      for (const bot of snap?.bots ?? []) {
        const id = 'bot' + bot.id;
        const side = ffa ? id : (bot.team === 'axis' || bot.team === 1 ? 'axis' : 'allies');
        const rule = rules?.players?.get?.(id);
        push({ id, name: bot.name || id, clan: '', team: side === 'axis' ? 1 : 0, side, score: ffa ? (snap.scores?.[id] ?? bot.kills ?? 0) : (rule?.score ?? 0), kills: bot.kills ?? rule?.kills ?? 0, deaths: bot.deaths ?? rule?.deaths ?? 0, alive: !bot.dead, downed: false, position: bot.pos, you: false, friendly: !ffa && side === mySide, nameStyle: null, weapon: bot.weapon ?? '' });
      }
      const remaining = botMatch ? botMatch.remaining : rules?.remaining ?? null;
      const clock = remaining == null ? '' : `${Math.floor(remaining / 60)}:${String(Math.floor(remaining % 60)).padStart(2, '0')}`;
      const shownScores = ffa ? null : [botMatch?.scores?.allies ?? rules?.scores?.[0] ?? 0, botMatch?.scores?.axis ?? rules?.scores?.[1] ?? 0];
      return { playlist: config?.playlist ?? (survival ? 'survival' : 'tdm'), ffa: !!ffa, clock, scores: shownScores, feed: feed.filter(entry => entry.until > now), players: [...rows.values()] };
    },
    setCaptured(captured) { hud?.parentElement?.classList.toggle('is-captured', captured); hud?.querySelector('[data-capture]')?.toggleAttribute('hidden', captured || !!survEnd); },
    setPlayerColor(hex) { colors.set(hex); },
    consoleGate() {
      const dedicated = !!netMatch && !botMatch;
      const remotes = (net?.players?.length ?? 0) > 1;
      const host = !dedicated && botMatch?.role !== 'view';
      return { publicMatch: dedicated || (remotes && botMatch?.role !== 'host' && !survival && !directorMode), admin: false, host: host || !!survival || !!directorMode };
    },
    thirdPersonAllowed() {
      const link = net ?? null;
      if (!link) return null;
      if (link.dedicated) return link.dedicated.snapshot?.thirdPersonAllowed === true;
      return link.thirdPersonAllowed === true;
    },
    liveGrenades() {
      const local = combat?.liveGrenades?.() ?? [];
      const remote = netMatch?.grenades?.() ?? [];
      return [...local, ...remote];
    },
    grenadePreview(camera) { return consoleView?.cl_grenadepreview ? thisGrenadePreview(camera) : null; },
    grenadeTrails() { return combat?.grenadeTrails?.() ?? []; },
    applyChaos(effect) {
      // A roll changes the live tuning only. The cvar defaults and the pmove
      // table stay where they are; ending the roll writes the previous values back.
      if (!effect) {
        if (chaosUndo) pmove?.setTuning?.(chaosUndo);
        chaosUndo = null;
        practiceFlags.infiniteAmmo = false;
        practiceFlags.god = false;
        practiceFlags.third = false;
        return;
      }
      const patch = {};
      if (Number.isFinite(effect.gravity)) patch.gravity = effect.gravity;
      if (Number.isFinite(effect.friction)) patch.friction = effect.friction;
      if (Number.isFinite(effect.accelerate)) patch.accelerate = effect.accelerate;
      const previous = pmove?.setTuning?.(patch) ?? {};
      chaosUndo = chaosUndo ?? {};
      for (const key of Object.keys(previous)) if (!(key in chaosUndo)) chaosUndo[key] = previous[key];
      if (effect.ammo) practiceFlags.infiniteAmmo = true;
      if (effect.god) practiceFlags.god = true;
      if (effect.third) practiceFlags.third = false;
    },
    applyConsole(values, flags) {
      consoleView = values;
      const local = !netMatch;
      practiceFlags.infiniteAmmo = !!flags?.cheats && values.sv_infinite_ammo === 1;
      if (local && flags?.server) pmove?.setTuning?.({ gravity: values.sv_gravity, accelerate: values.sv_accelerate, airAccelerate: values.sv_airaccelerate, friction: values.sv_friction, jumpStepSize: values.sv_stepsize });
      if (appliedRound === null) appliedRound = values.mp_roundtime;
      else if (flags?.server && rules && values.mp_roundtime !== appliedRound) { appliedRound = values.mp_roundtime; rules.remaining = appliedRound * 60; }
      if (flags?.server && values.bot_difficulty !== appliedBots) { appliedBots = values.bot_difficulty; botMatch?.bots?.setDifficultyIndex?.(values.bot_difficulty); }
      if (local && flags?.cheats) pmove?.setNoclip?.(practiceFlags.noclip);
      else pmove?.setNoclip?.(false);
      renderer?.setPresentation?.(viewmodelConsolePresentation(values, flags));
    },
    practice(effect, gate) {
      const cheat = !!gate?.cheats, server = !!gate?.server, local = !netMatch;
      const name = effect?.name;
      if (name === 'thirdperson' || name === 'firstperson') { practiceFlags.third = false; return { text: name }; }
      if (!local && (name === 'noclip' || name === 'god' || name === 'buddha' || name === 'kill' || name === 'explode' || name === 'give' || name === 'impulse')) return { text: 'The dedicated server did not grant that.' };
      if (name === 'noclip') { practiceFlags.noclip = !practiceFlags.noclip; return { text: practiceFlags.noclip ? 'noclip ON' : 'noclip OFF' }; }
      if (name === 'god') { practiceFlags.god = !practiceFlags.god; return { text: practiceFlags.god ? 'god ON' : 'god OFF' }; }
      if (name === 'buddha') { practiceFlags.buddha = !practiceFlags.buddha; return { text: practiceFlags.buddha ? 'buddha ON' : 'buddha OFF' }; }
      if (name === 'notarget') { practiceFlags.notarget = !practiceFlags.notarget; return { text: practiceFlags.notarget ? 'notarget ON' : 'notarget OFF' }; }
      if (name === 'give') { const given = inventory?.give?.(effect.arg); return { text: given ? `gave ${effect.arg}` : `No weapon ${effect.arg}.` }; }
      if (name === 'impulse') { inventory?.refillAll?.(); return { text: 'impulse 101' }; }
      if (name === 'sv_infinite_ammo') { practiceFlags.infiniteAmmo = !practiceFlags.infiniteAmmo; return { text: 'sv_infinite_ammo toggled' }; }
      if (name === 'kill' || name === 'explode') { damageSurvivor(10000, { weapon: name }); return { text: name }; }
      if (name === 'mp_restartgame' && server && rules) { rules.remaining = rules.definition?.seconds ?? rules.remaining; return { text: 'Round clock reset.' }; }
      if (name === 'mp_roundtime' && server && rules && Number.isFinite(Number(effect.arg))) { rules.remaining = Number(effect.arg) * 60; return { text: `mp_roundtime ${effect.arg}` }; }
      if (name === 'bot_add' && server) { botMatch?.bots?.addOne?.(); return { text: 'bot_add' }; }
      if (name === 'bot_kick' && server) { botMatch?.bots?.kickOne?.(effect.arg); return { text: 'bot_kick' }; }
      if (name === 'bot_stop' && server) { botMatch?.bots?.stopBots?.(); return { text: 'bot_stop' }; }
      if (name === 'ent_text' && cheat) {
        const here = pmove?.getState?.().position ?? [0, 0, 0];
        const rows = (mapTriggerApi?.all?.() ?? []).filter(t => Math.hypot(t.origin[0] - here[0], t.origin[1] - here[1]) < 800).slice(0, 12);
        return { text: rows.length ? rows.map(t => `${t.targetname ?? t.classname} @ ${t.origin.map(n => Math.round(n)).join(' ')}`).join(' | ') : 'No named triggers near you.' };
      }
      if (name === 'ent_fire' && cheat) return { text: mapTriggerApi?.get?.(effect.arg?.split(/\s+/)[0]) ? `ent_fire ${effect.arg} (trigger noted; this map has no script VM).` : 'No entity with that targetname.' };
      if (name === 'mp_warmup_end') return { text: 'No warmup phase is running.' };
      if (name === 'mp_buy_anywhere') return { text: 'Stored. This ruleset has no buy menu.' };
      return { text: name ?? '' };
    },
    attachInput(input) {
      inputRef = input;
      if (isDirector) return;
      input.setAimGeometry(() => { const c = lastCamera ?? { fov: 65 }, el = hud?.parentElement?.querySelector('canvas'), aspect = el ? el.clientWidth / Math.max(1, el.clientHeight) : 16 / 9; return { hfov: 2 * Math.atan(Math.tan((c.fov ?? 65) * Math.PI / 360) / (4 / 3) * aspect) * 180 / Math.PI, aspect }; });
      const toggle = hud?.querySelector('[data-pointer-mode]');
      attachWiiControls(input, hud);
      let pointerMode = false; try { pointerMode = localStorage.getItem('cod-city:pointer-mode') === '1'; } catch {}
      if (toggle) { toggle.checked = pointerMode; input.setPointerMode(pointerMode); toggle.addEventListener('click', event => event.stopPropagation()); toggle.addEventListener('change', () => { input.setPointerMode(toggle.checked); try { localStorage.setItem('cod-city:pointer-mode', toggle.checked ? '1' : '0'); } catch {} }); }
    },
    dispose() {
      presentation?.dispose();
      if (disposed) return; disposed = true; loading?.done(); loading = null;
      try { matchVoice.cancel(); voiceContext?.close(); combat?.dispose(); guns.dispose(); targetAudio?.close(); } catch (error) { console.error(error); }
      try { ai?.dispose(); } catch (error) { console.error(error); }
      try { offStreak?.(); offBotRelay?.(); offMapPropRelay?.(); botMatch?.dispose(); botLooks?.dispose(); botSw?.dispose(); } catch (error) { console.error(error); }
      playerGuns?.dispose();gunView?.dispose();weaponDrops?.dispose();dropView?.dispose();operatorBody?.dispose();hitFeedback?.dispose();directorUI?.dispose(); directorNet?.dispose(); sectorMenu?.dispose(); sectorWorld?.dispose(); paVoice?.dispose(); hud?.parentElement?.querySelector('.director-pa-listen')?.remove();
      offDirectorEvents?.(); zombieActors?.dispose();
      try { survCoop?.dispose(); survEnd?.dispose(); } catch (error) { console.error(error); }
      try { sw?.dispose(); box?.dispose(); effects?.dispose(); netMatch?.dispose(); actorService?.dispose(); } catch (error) { console.error(error); }
      try { mapSnow?.dispose(); rangeTargets?.dispose(); mannequins?.dispose(); renderer?.dispose(); } finally { try { rigs?.dispose(); } finally { try { nativeMovement?.dispose(); } finally { session?.dispose(); hud?.remove(); if (typeof window !== 'undefined') delete window.__codCityMp; } } }
    },
  };
}
