import { MODES, SOURCES } from './model.mjs';
import { mountChannels } from './channels.mjs';
import { mountBootPortal } from './boot-portal.mjs';
import { mountMenuGamepad } from './menu-gamepad.mjs';
import { applyCrosshair } from './crosshairs.mjs';
import { PRODUCT, CODCITY_VERSION } from './product.mjs';
import { icon } from './icons.mjs';
import { channelArtwork, channelPreview } from './channel-art.mjs';
import { trustedIllicitSignIn, returnsToCodcity, signInErrorMessage } from './illicit-access.mjs';
import { createAccessRefresher } from './access-refresh.mjs';
import { catalogErrorMessage } from './catalog-status.mjs';
import { channelOpen, gameChannelsOpen, accountUiAccessible, localDevelopmentAccount, localDevelopmentUnlocked, hasDeveloperAccess, LOCAL_DEV_ACCOUNT_ID } from './access-policy.mjs';
import { publicChannelMarkup } from './public-channels.mjs';
import { createKinoAdapter } from './game/kino-adapter.mjs';
import { createDedicatedAdapter } from './game/dedicated-adapter.mjs';
import { createDedicatedClient } from './game/dedicated-client.mjs';
import { loadCompetitiveBoards } from './competitive.mjs';
import { createMpAdapter } from './game/mp-adapter.mjs';
import { createCampaignAdapter } from './game/campaign-adapter.mjs';
import { createNuketownZombiesAdapter } from './game/nuketown-zombies-adapter.mjs';
import {withNuketownZombies} from './game/nuketown-zombies.mjs';
import {sharedMapChoices} from './map-catalog.mjs';
import { ZOMBIES_MAPS, zombiesAdapterFor } from './game/zombies-maps.mjs';
import { retroSignInMarkup } from './retro-signin.mjs';
import { accountRequest, resumeIllicitAccount, mountAccountConnections } from './illicit-account.mjs';
import { mountCustomizationMenu } from './customization-menu.mjs';
import { mountCustomizeTile } from './customize-scene.mjs';
import { readCustomization, saveCustomization, mergeLockerCustomization, emblemSVG } from './customization.mjs';
import { bindLook, installLookRelay, publishPlayerLook, seedLooks } from './game/look-sync.mjs';
import { loadCustomizationCatalog } from './customization-preview.mjs';
import { CLASS_WEAPONS, CLASS_STREAKS, streakLabel, readProfile, saveProfile, normalizeProfile, rankForXP, loadoutForMode, enterLocalPrestige, MAX_RANK } from './profile.mjs';
import { readOmertaChatStyle } from './game/chat-protocol.mjs';
import { CLASS_LETHALS, CLASS_TACTICALS, grenadeName } from './game/class-grenades.mjs';
import { clockMarkup, clockValues } from './clock.mjs';
import { updateMenuTicker } from './menu-ticker.mjs';
import { mountMenuLife } from './menu-life.mjs';
import { loadMenuPulse, rememberMenuPulse, currentPulseLines, menuTickerExtras } from './menu-pulse.mjs';
import { PLAYLISTS, createMatchConfig } from './game/session.mjs';
import { BOT_LOBBY_OPTIONS, normalizeBotSettings } from './game/mp-bot-settings.mjs';
import { launchAvailability, launchMatch } from './game/match-runtime.mjs';
import { launchLocalMatch } from './game/local-match.mjs';
import { mountLocalJoin } from './local-join.mjs';
import { renderCodMenu, focusCodMenu } from './cod-menu.mjs';
import { autoTransport, createMatchmaking, socketTransport } from './matchmaking.mjs';
import { setMatchDirectory } from './game/server-directory.mjs';
import { casualRegion, filterServers, loadCommunityServers, measurePing, readFavourites, SERVER_FILTERS, writeFavourite } from './game/server-browser.mjs';
import { mountCasualOverlay } from './game/casual-overlay.mjs';
import { setMatchAdmin } from './game/match-admin-client.mjs';
import { setMatchNet, matchNet } from './game/match-net.mjs';
import { bindSocialSession, kickSocial, socialAct, socialSnapshot } from './social/session.mjs';
import { setEmblemHidden } from './social/emblem-gate.mjs';
import { personalMutes } from './game/personal-mute.mjs';
import { attachCrosshairPublisher, noteRemoteCrosshair, publishStoredCrosshair, resetRemoteCrosshairs } from './game/crosshair-sync.mjs';
import { MP_MAPS } from './runtime/native-mp-maps.mjs';
import { settleMatch } from './game/match-results.mjs';
import { mountXpFeedback } from './game/xp-feedback.mjs';
import { challengeRows, prestigeReady, weaponRank } from './game/progression.mjs';
import { playerUnlocks } from './player-unlocks.mjs';
import { mountLockerMenu } from './locker-menu.mjs';
import { pointerTranslate } from './menu-pointer.mjs';
import { playKenney } from './kenney-audio.mjs';
import { createVoiceBoard } from './kenney-voice.mjs';

const $ = selector => document.querySelector(selector);
const LAUNCH_TIMEOUT_MS = 180000; // native loads take ~10-40 s; past this the launch is reported as stalled
const escapeHTML = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
setEmblemHidden(player => personalMutes.hidesArt(player));
let storage;
try { storage = localStorage; } catch { storage = null; }
const state = {
  entered: false, selected: 0, playlist: 'tdm', maps: {}, scope: null, slices: [], adapter: null,
  profile: readProfile(storage), profileTab: 'overview', editingClass: 0, progressionTicket: null,
  loading: true, launching: false, session: null,
  channelArt: new Set(), modePage: 'preview', access: null, menuScreen: 'main', menuOverlay: null, socialNote: '', launchError: '', catalogError: '',
  serverBrowser: { filter: 'all', page: 0, selected: '', servers: [], note: '' },
  account: null, accountProgress: null, localJoin: null, bots: normalizeBotSettings(),
};
// DiRECTOR: a Zombies and Survival blend with one overhead director player. Its gameplay is in
// development; the menu can already find a 2-5 player DiRECTOR lobby.
const HOME_CHANNELS = [...MODES, { id: 'director', nav: 'DiRECTOR', title: 'DiRECTOR', tone: 'red' }, { id: 'customize', nav: 'CUSTOMiZE', title: 'CUSTOMiZE', tone: 'green' }, { id: 'info', nav: 'iNFO', title: 'iNFO', tone: 'steel' }, { id: 'licenses', nav: 'LiCENSES', title: 'LiCENSES', tone: 'steel' }];
try {
  const setup = JSON.parse(storage?.getItem('cod.city.match-setup.v1'));
  if (PLAYLISTS.some(entry => entry.id === setup?.playlist)) state.playlist = setup.playlist;
  if (setup?.bots) state.bots = normalizeBotSettings(setup.bots);
  for (const mode of MODES) if (typeof setup?.maps?.[mode.id] === 'string') state.maps[mode.id] = setup.maps[mode.id];
} catch {}
function persistSetup() {
  try { storage?.setItem('cod.city.match-setup.v1', JSON.stringify({ playlist: state.playlist, maps: state.maps, bots: state.bots })); } catch {}
}
const dialogs = [...document.querySelectorAll('dialog')];
const pointer = $('#wii-pointer');
const sources = new Map(SOURCES.map(source => [source.discId, source]));
const initialMaps = {
  multiplayer: MP_MAPS.map(map => ({ id: map.disc + ':' + map.map, mapId: map.map, source: map.disc, name: map.title })),
  zombies: ZOMBIES_MAPS.map(map => ({ ...map })),
  survival: [{ id: 'SM8E52:mp_underground', mapId: 'mp_underground', source: 'SM8E52', name: 'Underground (coming soon)' }],
  coop: SOURCES.map(source => ({ id: source.discId + ':campaign', mapId: 'campaign', source: source.discId, name: source.title })),
};
let audio, lastClickSound = -Infinity, uiPointer = null, swallowClicksUntil = 0, countdownCue = null;
function menuContext() {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    audio.resume().catch(() => {});
    return audio;
  } catch { return null; }
}
const menuVoice = createVoiceBoard(menuContext);
const uiClipAt = new Map();
const MENU_SFX = new Set(['hover', 'click', 'back', 'maximize', 'error', 'confirm', 'glitch', 'scroll', 'drop']);
// About −12 dB from the previous menu levels. In-game banks are untouched.
const MENU_QUIET = 10 ** (-12 / 20);
const MENU_LEVEL = { hover: .12 * MENU_QUIET, click: .16 * MENU_QUIET, back: .13 * MENU_QUIET, maximize: .16 * MENU_QUIET, error: .14 * MENU_QUIET, confirm: .16 * MENU_QUIET, glitch: .08 * MENU_QUIET, scroll: .08 * MENU_QUIET, drop: .12 * MENU_QUIET };
function sfxGap(kind) { return kind === 'scroll' ? 180 : 120; }
function menuCanPlay() {
  // Boot, the portal open, and match loading stay silent. A later button press still plays.
  if (!state.entered || state.launching) return false;
  const body = document.body.classList;
  return !body.contains('match-loading') && !body.contains('in-match') && !body.contains('in-game');
}
function menuSfxKind(explicit) {
  const marked = uiPointer?.target?.closest?.('[data-sfx]')?.dataset.sfx;
  uiPointer = null;
  if (MENU_SFX.has(explicit)) return explicit;
  return MENU_SFX.has(marked) ? marked : 'click';
}
function playOrSynth(kind) {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    audio.resume().catch(() => {});
    if (playKenney(audio, kind, MENU_LEVEL[kind])) return;
    const oscillator = audio.createOscillator(), volume = audio.createGain();
    oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(720, audio.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(360, audio.currentTime + .045);
    volume.gain.setValueAtTime(.025 * MENU_QUIET, audio.currentTime); volume.gain.exponentialRampToValueAtTime(.0001, audio.currentTime + .06);
    oscillator.connect(volume).connect(audio.destination); oscillator.start(); oscillator.stop(audio.currentTime + .07);
  } catch { /* A blocked sound device must never block navigation. */ }
}
function clickSound() {
  const now = performance.now();
  if (!arguments[0] && now < swallowClicksUntil) { uiPointer = null; return; }
  if (!menuCanPlay()) { uiPointer = null; return; }
  if (now - lastClickSound < 120) { uiPointer = null; return; } // One sound per deliberate press, never a burst.
  lastClickSound = now;
  const kind = menuSfxKind(arguments[0]);
  if (now - (uiClipAt.get(kind) ?? -Infinity) < sfxGap(kind)) return;
  uiClipAt.set(kind, now);
  playOrSynth(kind);
}
function uiClip(kind) {
  if (!MENU_SFX.has(kind) || !menuCanPlay()) return;
  const now = performance.now();
  if (now - lastClickSound < 120) return;
  if (now - (uiClipAt.get(kind) ?? -Infinity) < sfxGap(kind)) return;
  lastClickSound = now;
  uiClipAt.set(kind, now);
  playOrSynth(kind);
}
function swallowClick() { swallowClicksUntil = performance.now() + 120; }
document.addEventListener('click', event => {
  if (event.target.closest?.('button:not(:disabled),a[href],[data-sfx]')) { uiPointer = event; clickSound(); }
}, { capture: true });
const bootPortal = mountBootPortal({
  splash: $('#boot-screen'), shell: $('#game-shell'), button: $('#enter-city'), signal: $('#boot-signal'),
  onEntered() {
    state.entered = true;
    menuLife.enter();
    void refreshMenuPulse();
    $('#mode-list').querySelector('[data-mode]')?.focus({ preventScroll: true });
  },
});
const channels = mountChannels($('#mode-list'), {
  open: openMode, art: mode => channelArtwork(mode.id, state.channelArt),
  accessible: id => modeOpen(id),
  lockedLabel: () => 'Sign in with the required discs to unlock',
  announce: message => { $('#channel-announcement').textContent = message; },
  onSfx: uiClip, swallowClick,
});
channels.render(HOME_CHANNELS);
const menuLife = mountMenuLife(document);
document.addEventListener('error', event => {
  if (event.target?.matches?.('img.channel-scene')) { const fallback = document.createElement('span'); fallback.className = 'channel-placeholder'; event.target.replaceWith(fallback); }
}, true);

function showDialog(id, trigger) {
  const dialog = document.getElementById(id);
  const opening = !dialog.open;
  dialog.returnFocus = trigger ?? document.activeElement;
  dialog.returnFocusID = dialog.returnFocus?.id;
  dialog.returnChannel = dialog.returnFocus?.dataset?.mode;
  if (!dialog.querySelector('.dialog-crt')) { const effects = document.createElement('div'); effects.className = 'dialog-crt'; effects.setAttribute('aria-hidden', 'true'); dialog.prepend(effects); }
  if (!dialog.open) dialog.showModal();
  if (opening && (id === 'mode-dialog' || id === 'customize-dialog')) $('#game-shell').classList.add('is-covered');
  if (opening) menuVoice.door(true);
  dialog.style.setProperty('--dialog-height', dialog.clientHeight + 'px');
  if (document.activeElement === dialog || !dialog.contains(document.activeElement)) dialog.querySelector('button:not(:disabled),input:not(:disabled),select:not(:disabled)')?.focus({ preventScroll: true });
}
function openClassified(trigger = $('#classified-key')) {
  showDialog('classified-dialog', trigger);
  $('#classified-close')?.focus({ preventScroll: true });
}
const classifiedKey = $('#classified-key');
classifiedKey?.addEventListener('click', event => {
  event.preventDefault();
  event.stopPropagation();
  if (classifiedKey.dataset.dragged === 'true') {
    delete classifiedKey.dataset.dragged;
    return;
  }
  openClassified(classifiedKey);
});
classifiedKey?.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  event.stopPropagation();
  openClassified(classifiedKey);
});
const dialogSizing = new ResizeObserver(entries => { for (const { target } of entries) if (target.open) target.style.setProperty('--dialog-height', target.clientHeight + 'px'); });
dialogs.forEach(dialog => dialogSizing.observe(dialog));
for (const dialog of dialogs) {
  dialog.addEventListener('close', () => {
    if (dialog.id === 'mode-dialog') $('#game-shell').classList.remove('is-covered');
    menuVoice.door(false);
    const trigger = dialog.returnFocus?.isConnected ? dialog.returnFocus : dialog.returnChannel ? $('#mode-list').querySelector('[data-mode="' + dialog.returnChannel + '"]') : document.getElementById(dialog.returnFocusID);
    trigger?.focus({ preventScroll: true });
  });
  // Only an intentional outside press dismisses a menu, never a drag released outside it.
  let outsidePress = false;
  const outside = event => { const rect = dialog.getBoundingClientRect(); return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom; };
  dialog.addEventListener('pointerdown', event => { outsidePress = event.target === dialog && outside(event); });
  dialog.addEventListener('pointercancel', () => { outsidePress = false; });
  dialog.addEventListener('click', event => { if (outsidePress && event.target === dialog && outside(event)) dialog.close(); outsidePress = false; });
}
$('#mode-dialog').addEventListener('cancel', event => {
  if (!['lobby', 'reserved', 'customize-menu'].includes(state.modePage)) return;
  event.preventDefault(); menuBack();
});
$('#mode-dialog').addEventListener('contextmenu', event => {
  if (!['lobby', 'reserved', 'customize-menu'].includes(state.modePage) || event.target.closest('select')) return;
  event.preventDefault(); menuBack();
});
document.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const button = event.target.closest?.('.profile-tabs button');
  if (!button) return;
  const buttons = [...button.parentElement.querySelectorAll('button:not(:disabled)')];
  const index = buttons.indexOf(button);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length;
  event.preventDefault(); buttons[next].focus({ preventScroll: true }); buttons[next].click();
});
function mapChoices(mode) {
  if (mode === 'coop') return initialMaps.coop;
  const first = initialMaps[mode];
  const entries = state.scope?.maps?.filter(map => map.sourceModes?.includes(mode) && sources.has(map.source) && /^[a-z0-9_]+$/.test(map.name)) ?? [];
  const unique = new Map(first.map(map => [map.id, map]));
  // Survival stand-ins: verified Black Ops multiplayer maps (registry slices).
  if (mode === 'survival') for (const s of state.slices.filter(s => s.mode === 'survival' && s.standIn === true && /^[a-z0-9_]+$/.test(s.mapId ?? '') && sources.has(s.discId))) unique.set(s.discId + ':' + s.mapId, { id: s.discId + ':' + s.mapId, mapId: s.mapId, source: s.discId, name: s.map });
  for (const map of entries) {
    if (!unique.has(map.id)) unique.set(map.id, { id: map.id, mapId: map.name, source: map.source, name: map.name.replace(/^(mp_|zombie_)/, '').replaceAll('_', ' ').replace(/\b\w/g, char => char.toUpperCase()) });
  }
  const choices = sharedMapChoices(mode,[...unique.values()].filter(m=>!(mode==='zombies'&&m.mapId==='zm_asylum')).map(m=>({...m,available:state.slices.some(s=>s.mode===mode&&s.mapId===m.mapId&&s.discId===m.source)})));
  const occurrences = new Map();
  for (const choice of choices) occurrences.set(choice.name, (occurrences.get(choice.name) ?? 0) + 1);
  return choices.map(choice => occurrences.get(choice.name) > 1 ? { ...choice, name: choice.name + ' · ' + sources.get(choice.source).title.replace(/^CoD:?\s*/, '') } : choice);
}
// Maps listed for what is coming, not playable yet. Survival's Underground needs the MW3 maps decoded;
// the stand-in maps play Survival now (the adapter would otherwise run Underground as Nuketown).
const COMING_SOON = new Set(['survival:mp_underground']);
const comingSoon = (mode, map = selectedMap(mode)) => COMING_SOON.has(mode + ':' + map?.mapId);
function selectedMap(mode) { const choices = mapChoices(mode); return choices.find(map => map.id === state.maps[mode]) ?? choices.find(map => !COMING_SOON.has(mode + ':' + map.mapId)) ?? choices[0]; }
function matchConfig(mode) {
  const map = selectedMap(mode);
  return createMatchConfig({ mode, mapId: map.mapId, source: map.source, playlist: state.playlist, profile: state.profile, appearance: readCustomization(storage), account: state.account, progress: state.accountProgress, players: state.netMatch ? matchNet()?.players.length ?? 1 : 1, bots: state.bots });
}
// Each launch gets a fresh adapter; a probe instance only answers capability
// questions. Zombies picks its adapter by map (Kino der Toten or Asylum).
const pillApi=(action,input)=>accountRequest('pills/'+action,input);
const pillShop={data:null,busy:false,message:'',retry:null};
async function refreshPills(){
  if(pillShop.busy)return;pillShop.busy=true;renderModeView();
  try{pillShop.data=await accountRequest('pills',undefined,'GET');pillShop.message='';}
  catch(error){pillShop.data=null;pillShop.message=error.message;}
  finally{pillShop.busy=false;renderModeView();}
}
async function rollPill(){
  if(pillShop.busy||!pillShop.data)return;
  if(!pillShop.retry&&!window.confirm('Spend 1,000 COiNS for one random pill? Every pill in the cabinet has an equal chance.'))return;
  pillShop.retry??=crypto.randomUUID();pillShop.busy=true;renderModeView();
  let receipt;
  try{receipt=await pillApi('roll',{request_id:pillShop.retry});pillShop.retry=null;
    pillShop.data=await accountRequest('pills',undefined,'GET');
    pillShop.message=`Added ${pillShop.data.catalog.find(p=>p.id===receipt.pill)?.name??'one pill'} to your collection.`;
  }catch(error){if(receipt){pillShop.data=null;pillShop.message='Roll completed. Refresh your collection to see the pill.';}else{pillShop.message=error.message;if(error.statusCode>=400&&error.statusCode<500&&error.statusCode!==429)pillShop.retry=null;}}
  finally{pillShop.busy=false;renderModeView();focusCodMenu($('#mode-view'));}
}
const ADAPTERS = { zombies: map => zombiesAdapterFor(map, { kino: ()=>createKinoAdapter({pillApi}), nuketown: ()=>createNuketownZombiesAdapter({pillApi}) }), multiplayer: () => createMpAdapter(), survival: () => createMpAdapter({ mode: 'survival' }), coop: createCampaignAdapter };
const adapterProbes = {};
function adapterFor(mode, fresh = false) {
  if (matchNet()?.dedicated) return createDedicatedAdapter();
  if (!ADAPTERS[mode]) return null;
  const map = mode === 'zombies' ? selectedMap(mode) : null, key = mode + ':' + (map?.id ?? '');
  if (fresh) return ADAPTERS[mode](map);
  return adapterProbes[key] ??= ADAPTERS[mode](map);
}
const gamesOpen = () => gameChannelsOpen(state.access, location.hostname);
function unlocks() { return playerUnlocks({ account: state.account, progress: state.accountProgress, localLevel: rankForXP(state.profile.xp).level }); }
function careerMarkup() {
  const rows = challengeRows(state.profile);
  const weapons = Object.entries(state.profile.career?.weapons || {}).slice(0, 4).map(([id, row]) => {
    const name = CLASS_WEAPONS.find(weapon => weapon.id === id)?.name || id;
    return '<li>' + escapeHTML(name) + ' <b>Lv ' + weaponRank(row.xp).level + '</b></li>';
  }).join('');
  const done = rows.filter(row => row.done).map(row => escapeHTML(row.reward.name));
  const open = rows.filter(row => !row.done).slice(0, 3).map(row => escapeHTML(row.name) + ' ' + row.value + '/' + row.goal);
  const prestige = state.profile.prestige ? '<p>Prestige ' + state.profile.prestige + '</p>' : '';
  const button = !state.account?.verified && prestigeReady(state.profile) ? '<button type="button" id="local-prestige" class="city-button">Prestige</button>' : '';
  return '<section class="career-panel"><h2>Career</h2>' + prestige + (weapons ? '<ul>' + weapons + '</ul>' : '<p>Weapon levels start with your first elimination.</p>') + (done.length ? '<p>Unlocked: ' + done.join(', ') + '</p>' : '') + (open.length ? '<p>' + open.join(' · ') + '</p>' : '') + button + '</section>';
}
function settleAndReport(result) {
  const same = result?.mode === 'zombies' ? (state.profile?.zombieRecords ?? []).filter(row => row.map === result.map && row.partySize === (result.partySize || 1)) : [];
  const prior = same.reduce((best, row) => Math.max(best, row.rounds || 0), 0);
  const settled = settleMatch(state.profile, result);
  state.profile = settled.profile;
  if (result?.mode === 'zombies' && result.completed && !settled.receipt.duplicate && !settled.receipt.assisted && result.rounds > prior) menuVoice.line('record');
  channels.render(HOME_CHANNELS);
  const receipt = { ...settled.receipt, saved: persistProfile() };
  if (state.account?.verified) { receipt.account = 'saving'; void saveAccountResult(result); }
  return receipt;
}
async function beginProgressionTicket() {
  // Local and Combat Training matches are simulated in the browser. They do
  // not earn account XP, so this client does not ask for a progression ticket.
  state.progressionTicket = null;
  document.dispatchEvent(new CustomEvent('codcity:match-start'));
}
async function saveAccountResult() {
  const match_id = state.netMatch;
  const node = () => document.querySelector('#aar-account');
  if (!match_id) { const line = node(); if (line) line.textContent = 'Local and training matches do not award account XP.'; return; }
  try {
    // The body is only the match id. Stats that award XP come from the match
    // simulation's signed report, not from this browser.
    const response = await fetch('/api/matches/complete', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ match_id }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error('Account XP was not recorded.');
    if (data?.progress && typeof data.progress === 'object') state.accountProgress = { ...state.accountProgress, ...data.progress };
    if (data?.drops?.length) console.info('Omerta awarded ' + data.drops.length + ' Cod.City drop(s).');
    const line = node(); if (line) line.textContent = data.duplicate ? 'Already saved to your account' : 'Saved to your account';
    channels.render(HOME_CHANNELS);
  } catch (error) { const line = node(); if (line) line.textContent = 'Account XP was not recorded.'; console.warn(error.message); }
}
function currentRank() {
  if (!state.account?.verified) return rankForXP(state.profile.xp);
  const p = state.accountProgress, xp = Math.max(0, Number(p?.xp) || 0);
  if (p?.level >= MAX_RANK) return { level: MAX_RANK, xp, next: null, progress: 1 };
  const into = Math.max(0, Number(p?.xp_into_level) || 0), needed = Math.max(1, Number(p?.xp_for_next) || 1000);
  return { level: unlocks().level, xp, next: xp - into + needed, progress: Math.min(1, into / needed) };
}
function modeOpen(id) { return channelOpen(id, state.access, location.hostname); }
const devPreview = () => localDevelopmentUnlocked(state.access, location.hostname);
const previewFor = () => devPreview() || hasDeveloperAccess(state.access);
const devAccount = (status = state.access) => localDevelopmentAccount(status, location.hostname);
const accountUIOpen = (status = state.access) => accountUiAccessible(status, location.hostname);
function seedLocalDevProfile(status) {
  if (!devAccount(status)) return;
  // Migrate the untouched first-run placeholder, including an older local save
  // that still contains the previous "Player" default. Never overwrite a name
  // the user has actually chosen.
  if (state.profile.name !== 'Player') return;
  state.profile = normalizeProfile({ ...state.profile, name: status.localDevelopment.accountId || LOCAL_DEV_ACCOUNT_ID, clan: 'iLL' });
  try { if (storage) state.profile = saveProfile(storage, state.profile); } catch { /* The identity remains available for this session. */ }
}
function availability(mode) { return launchAvailability(matchConfig(mode), { slices: state.slices, adapter: adapterFor(mode), preview: previewFor(mode) }); }
// Closing the menu leaves the lobby, except when the menu closes because the match it found is starting.
$('#mode-dialog').addEventListener('close', () => {
  dropCustomize();
  // Launch closes the modal before streaming begins. Do not treat that close
  // as a player leaving the lobby or reset the screen we may need on failure.
  if (state.launching) { syncLocalJoin(null); return; }
  if (matchmaking.state.phase !== 'idle' && !state.netMatch) matchmaking.leave();
  state.menuScreen = 'main'; state.menuOverlay = null; syncLocalJoin(null);
});
function openMode(index) {
  const channel = HOME_CHANNELS[index];
  if (!channel) return;
  clickSound();
  const trigger = $('#mode-list').querySelector('[data-mode="' + channel.id + '"]');
  if (channel.id === 'info' || channel.id === 'licenses') { openPublicChannel(channel.id, trigger); return; }
  if (!modeOpen(channel.id)) { openProfile(trigger); return; }
  if (channel.id === 'customize') { openCustomize(); return; }
  if (channel.id === 'director') {
    state.modePage = 'reserved'; state.menuScreen = 'main'; state.menuOverlay = null; renderModeView();
    showDialog('mode-dialog', trigger); focusCodMenu($('#mode-view')); return;
  }
  const modeIndex = MODES.findIndex(mode => mode.id === channel.id);
  if (modeIndex < 0) return;
  state.selected = modeIndex; state.modePage = 'preview'; renderModeView();
  showDialog('mode-dialog', trigger);
}
const MATCHMAKING_PLAYLISTS = ['tdm', 'ffa']; // Playlists the matchmaking server runs (MATCHMAKING.md).
// Co-op playlists (no bot fill): the channel they belong to and what the menu says about them.
const COOP_PLAYLISTS = {
  zombies: { id: 'zombies', mode: 'zombies', description: 'Survive the rounds with up to 3 friends online.' },
  survival_coop: { id: 'survival_coop', mode: 'survival', description: 'Hold out together with one friend online.' },
};
const coopFor = mode => Object.values(COOP_PLAYLISTS).find(entry => entry.mode === mode) ?? null;
function menuActions(modeId) {
  const go = screen => {
    if (screen === 'maps') state.mapReturnScreen = state.menuScreen;
    // Local versus plays the online playlists (TDM / FFA) over the in-memory relay.
    if (screen === 'local' && modeId === 'multiplayer' && !MATCHMAKING_PLAYLISTS.includes(state.playlist)) state.playlist = 'tdm';
    state.menuScreen = screen; clickSound(); renderModeView(); focusCodMenu($('#mode-view'));
    if (screen === 'servers') void refreshServerBrowser();
    if(screen==='pills')void refreshPills();
  };
  return {
    play: () => { state.launchError = ''; launchMode(modeId); },
    retryCatalog: () => void loadCatalog(),
    back: menuBack,
    playlist: id => { state.playlist = id; persistSetup(); renderModeView(); },
    // Lobby bots option ({enabled, lobbySize, difficulty}); the menu thread draws its control.
    bots: settings => { state.bots = normalizeBotSettings({ ...state.bots, ...settings }); persistSetup(); renderModeView(); },
    map: id => { if (!mapChoices(modeId).some(map => map.id === id)) return; state.maps[modeId] = id; if (state.menuScreen === 'maps') state.menuScreen = state.mapReturnScreen ?? 'main'; persistSetup(); renderModeView(); focusCodMenu($('#mode-view'),'map'); },
    cls: index => { if (!unlocks().classes) return; state.profile.selectedClass = index; persistProfile(); renderModeView(); },
    editClass: () => { state.profileTab = 'classes'; state.editingClass = state.profile.selectedClass; openProfile($('#edit-loadout')); },
    testToggle: checked => { state.testUnlimitedPoints = checked; },
    pillRoll:()=>void rollPill(),
    pillRefresh:()=>void refreshPills(),
    signIn: () => openProfile($('#mode-view').querySelector('[data-signin]')),
    barracks: () => openProfile($('#mode-view').querySelector('[data-barracks]')),
    inventory: () => { state.profileTab = 'inventory'; openProfile($('#mode-view')); },
    go,
    stats: () => toggleOverlay('stats'),
    social: () => toggleOverlay('social'),
    overlay: name => toggleOverlay(name),
    invite: inviteFriends,
    saveClan: tag => {
      state.profile = normalizeProfile({ ...state.profile, clan: tag });
      state.socialNote = persistProfile() ? (state.profile.clan ? 'Clan tag saved: [' + state.profile.clan + ']. Shared clans with members come later.' : 'Clan tag removed.') : 'Couldn’t save your clan tag on this device.';
      state.menuOverlay = 'social'; renderModeView(); focusCodMenu($('#mode-view'), 'clan');
    },
    find: id => {
      const solo = id === 'director' || !!COOP_PLAYLISTS[id];
      if (!solo) { state.playlist = id; persistSetup(); }
      const playlist = solo ? { id, teams: false } : { id, teams: PLAYLISTS.find(entry => entry.id === id)?.teams !== false };
      state.launchError = ''; matchmaking.search({ playlist, region: casualRegion(), dedicated: devPreview() && new URLSearchParams(location.search).get('dedicated') === '1', profile: { name: state.profile.name, clan: state.profile.clan, level: currentRank().level } }); publishStoredCrosshair(storage, { immediate: true }); go('searching');
    },
    serverFilter: id => { state.serverBrowser.filter = id; state.serverBrowser.page = 0; renderModeView(); },
    serverSelect: id => { state.serverBrowser.selected = id; renderModeView(); focusCodMenu($('#mode-view'), 'sv-' + id); },
    serverPage: step => { state.serverBrowser.page = Math.max(0, state.serverBrowser.page + step); renderModeView(); },
    serverFav: () => {
      const server = state.serverBrowser.servers.find(entry => entry.id === state.serverBrowser.selected);
      if (!server) return;
      const favs = readFavourites(storage);
      writeFavourite(storage, server.name, !favs.includes(server.name));
      renderModeView();
    },
    serverRefresh: () => { void refreshServerBrowser(); },
    serverJoin: () => { void joinListedServer(state.serverBrowser.servers.find(entry => entry.id === state.serverBrowser.selected)); },
    cancel: () => { matchmaking.cancel(); go(modeId === 'multiplayer' ? 'find' : 'main'); },
    leave: () => { matchmaking.leave(); go('main'); },
    localStart: () => state.localJoin?.start(),
    localWii: () => state.localJoin?.connectWii(),
    localRemove: slot => state.localJoin?.remove(slot),
    socialAct: detail => {
      void socialAct(detail).then(result => {
        if (!result || result.silent) return;
        if (result.note != null) state.socialNote = result.note;
        if (result.overlay) state.menuOverlay = result.overlay;
        if (!$('#mode-dialog')?.open) return;
        if (state.modePage === 'reserved') renderDirectorView();
        else renderModeView();
        focusCodMenu($('#mode-view'), detail.key || null);
      });
    },
  };
}
// Stats (+) and Social (−) open over the current menu screen; pressing the same button again closes it.
function toggleOverlay(name) {
  clickSound();
  const socialOpen = state.menuOverlay === 'social' || state.menuOverlay === 'clan' || String(state.menuOverlay || '').startsWith('social-');
  state.menuOverlay = state.menuOverlay === name || (name === 'social' && socialOpen) ? null : name;
  if (state.menuOverlay !== 'clan') state.socialNote = '';
  if (state.menuOverlay === 'social') kickSocial();
  if (state.menuOverlay === 'leaderboards') {
    state.competitive = { loading: true };
    loadCompetitiveBoards().then(data => { state.competitive = data; if (state.menuOverlay === 'leaderboards') renderModeView(); });
  }
  renderModeView(); focusCodMenu($('#mode-view'));
}
// Friends and clan rosters need cod.city accounts on the server; until then an invite is a link to share.
async function inviteFriends() {
  const url = location.origin + '/';
  try {
    if (navigator.share) { await navigator.share({ title: 'cod.city', text: 'Play with me on cod.city', url }); state.socialNote = 'Invite sent.'; }
    else { await navigator.clipboard.writeText(url); state.socialNote = 'Invite link copied: ' + url; }
  } catch (error) { state.socialNote = error?.name === 'AbortError' ? '' : 'Your invite link: ' + url; }
  if ($('#mode-dialog').open) { renderModeView(); focusCodMenu($('#mode-view'), 'invite'); }
}
// The emblem from the Customize editor shows on your row in the party and lobby lists.
// Shape layers draw straight away; image layers appear once the asset catalogue loads.
let emblemImages = null;
function socialView() {
  return socialSnapshot(state.socialNote, state.menuOverlay || '');
}
function menuEmblem() {
  if (emblemImages === null) {
    emblemImages = [];
    loadCustomizationCatalog().then(catalog => { emblemImages = catalog.images; if ($('#mode-dialog').open && ['lobby', 'reserved'].includes(state.modePage)) renderModeView(); }).catch(() => {});
  }
  return emblemSVG(readCustomization(storage), emblemImages, 'lobby');
}
function menuProfile() {
  const rank = currentRank(), { kills, deaths, wins, matches } = state.profile.stats;
  return { name: state.profile.name, clan: state.profile.clan, level: rank.level, xp: rank.xp, next: rank.next, kills, deaths, wins, matches, stats: state.profile.stats, zombieRecords: state.profile.zombieRecords, emblem: menuEmblem() };
}
function renderDirectorView() {
  $('#mode-dialog').classList.remove('channel-preview-dialog', 'customize-tile-dialog', 'customize-menu-dialog'); $('#mode-dialog').classList.add('cod-menu-dialog');
  $('#mode-dialog').setAttribute('aria-label', 'DiRECTOR');
  renderCodMenu($('#mode-view'), {
    mode: { id: 'director', title: 'DiRECTOR', tone: 'red' }, screen: state.menuScreen, overlay: state.menuOverlay, social: socialView(), mm: matchmaking.state, notice: state.launchError, profile: menuProfile(), version: CODCITY_VERSION,
    map: { id: '', name: '' }, maps: [], playlist: { id: 'director', name: 'DiRECTOR', description: 'One director, up to four players.' }, playlists: [],
    classes: [], selectedClass: 0, loadout: null, launch: { disabled: true, label: 'Play', status: '' }, testToggle: null,
    directorText: 'One overhead Director. Up to four survivors. Ten escalating rounds, limited deployment credits and powered sector defenses. The first player in the lobby directs.',
    pulse: tickerExtras(),
  }, menuActions('director'));
}
function openPublicChannel(id, trigger) {
  state.modePage = 'public';
  state.publicChannel = id;
  renderPublicChannel();
  showDialog('mode-dialog', trigger);
  $('#channel-back')?.focus({ preventScroll: true });
}
function renderPublicChannel() {
  $('#mode-dialog').classList.add('channel-preview-dialog');
  $('#mode-dialog').classList.remove('cod-menu-dialog', 'customize-tile-dialog', 'customize-menu-dialog');
  $('#mode-dialog').setAttribute('aria-label', state.publicChannel === 'licenses' ? 'LiCENSES channel' : 'iNFO channel');
  $('#mode-view').innerHTML = publicChannelMarkup(state.publicChannel);
  const back = $('#channel-back');
  if (back) back.onclick = () => $('#mode-dialog').close();
}
let releaseCustomize = null;
function dropCustomize() { const release = releaseCustomize; releaseCustomize = null; release?.(); }
function customizeMaps() {
  return [...mapChoices('multiplayer'), ...mapChoices('zombies'), ...mapChoices('survival')];
}
function renderCustomizeTile() {
  const dialog = $('#mode-dialog');
  dialog.classList.add('channel-preview-dialog', 'customize-tile-dialog');
  dialog.classList.remove('cod-menu-dialog', 'customize-menu-dialog');
  dialog.setAttribute('aria-label', 'CUSTOMiZE channel');
  $('#mode-view').innerHTML = channelPreview('customize', state.channelArt);
  const caption = $('#customize-tile-caption');
  const preview = mountCustomizeTile($('#customize-tile-preview'), {
    storage, profile: state.profile, maps: customizeMaps(),
    onCaption(text) { if (caption && !caption.dataset.locked) caption.textContent = text; },
  });
  releaseCustomize = () => preview.dispose();
  $('#channel-back').onclick = () => dialog.close();
  $('#channel-start').onclick = () => {
    if (!unlocks().customization) {
      if (caption) { caption.dataset.locked = '1'; caption.textContent = 'Player customization unlocks at level ' + unlocks().requiredLevel + '. Current level: ' + unlocks().level + '.'; }
      return;
    }
    state.modePage = 'customize-menu';
    clickSound();
    renderModeView();
    document.querySelector('.customize-cats button')?.focus({ preventScroll: true });
  };
  const ring = [...MODES.map(mode => mode.id), 'customize'];
  $('#mode-view').querySelectorAll('[data-channel-step]').forEach(button => {
    button.onclick = () => {
      const step = Number(button.dataset.channelStep);
      let index = ring.indexOf('customize');
      for (let n = 0; n < ring.length; n++) {
        index = (index + step + ring.length) % ring.length;
        const id = ring[index];
        if (id === 'customize') { state.modePage = 'customize-tile'; clickSound(); renderModeView(); $('#mode-view').querySelector('[data-channel-step="' + step + '"]')?.focus(); return; }
        if (!modeOpen(id)) continue;
        state.selected = MODES.findIndex(mode => mode.id === id);
        state.modePage = 'preview';
        clickSound();
        renderModeView();
        $('#mode-view').querySelector('[data-channel-step="' + step + '"]')?.focus();
        return;
      }
    };
  });
}
function renderCustomizeMenu() {
  const dialog = $('#mode-dialog');
  dialog.classList.add('cod-menu-dialog', 'customize-menu-dialog');
  dialog.classList.remove('channel-preview-dialog', 'customize-tile-dialog');
  dialog.setAttribute('aria-label', 'Customize');
  const host = $('#mode-view');
  host.innerHTML = '';
  releaseCustomize = mountCustomizationMenu(host, storage, () => {
    state.modePage = 'customize-tile';
    renderModeView();
    $('#channel-start')?.focus({ preventScroll: true });
  }, { profile: state.profile, maps: customizeMaps() });
}
function renderModeView() {
  dropCustomize();
  if (state.modePage === 'public') { renderPublicChannel(); return; }
  if (state.modePage === 'reserved') { renderDirectorView(); return; }
  if (state.modePage === 'customize-tile') { renderCustomizeTile(); return; }
  if (state.modePage === 'customize-menu') { renderCustomizeMenu(); return; }
  if (!modeOpen(MODES[state.selected].id)) { $('#mode-dialog').close(); return; }
  $('#mode-dialog').classList.remove('customize-tile-dialog', 'customize-menu-dialog');
  $('#mode-dialog').classList.toggle('channel-preview-dialog', state.modePage === 'preview');
  $('#mode-dialog').classList.toggle('cod-menu-dialog', state.modePage === 'lobby');
  $('#mode-dialog').setAttribute('aria-label', MODES[state.selected].title + ' channel');
  if (state.modePage === 'preview') {
    $('#mode-view').innerHTML = channelPreview(MODES[state.selected].id, state.channelArt);
    $('#channel-back').onclick = () => $('#mode-dialog').close();
    $('#channel-start').onclick = () => { state.modePage = 'lobby'; state.menuScreen = 'main'; state.menuOverlay = null; clickSound(); renderModeView(); focusCodMenu($('#mode-view')); if(MODES[state.selected].id==='zombies')void refreshPills(); };
    $('#mode-view').querySelectorAll('[data-channel-step]').forEach(button => {
      button.onclick = () => {
        const step = Number(button.dataset.channelStep);
        let steps = 0;
        do { state.selected = (state.selected + step + MODES.length) % MODES.length; steps += 1; } while (!modeOpen(MODES[state.selected].id) && steps < MODES.length);
        if (!modeOpen(MODES[state.selected].id)) { $('#mode-dialog').close(); return; }
        clickSound(); renderModeView();
        $('#mode-view').querySelector('[data-channel-step="' + step + '"]').focus();
      };
    });
    return;
  }
  const mode = MODES[state.selected], map = selectedMap(mode.id), classEntry = loadoutForMode(state.profile, mode.id, unlocks().level);
  const launch = availability(mode.id), soon = comingSoon(mode.id, map), playable = !state.loading && !state.catalogError && launch.available && !soon, preview = playable && launch.preview;
  syncLocalJoin(mode.id);
  const playlist = PLAYLISTS.find(entry => entry.id === state.playlist);
  const weaponName = id => CLASS_WEAPONS.find(weapon => weapon.id === id)?.name ?? id;
  renderCodMenu($('#mode-view'), {
    mode: { id: mode.id, title: mode.title, tone: mode.tone }, screen: state.menuScreen, overlay: state.menuOverlay, social: socialView(), mm: matchmaking.state, notice: state.launchError || state.catalogError, profile: menuProfile(), version: CODCITY_VERSION,
    map: { id: map.id, name: map.name }, maps: mapChoices(mode.id).map(entry => ({ id: entry.id, name: entry.name,available:entry.available })),
    competitive: state.competitive,
    bots: { ...state.bots, options: BOT_LOBBY_OPTIONS },
    playlist: { id: playlist.id, name: playlist.name, description: playlist.description }, playlists: PLAYLISTS.filter(entry => !['find', 'local'].includes(state.menuScreen) || MATCHMAKING_PLAYLISTS.includes(entry.id)).map(entry => ({ id: entry.id, name: entry.name, description: entry.description })),
    classes: state.profile.classes.map((entry, index) => ({ id: index, name: entry.name })), selectedClass: state.profile.selectedClass,
    classesLocked: !unlocks().classes,
    loadout: classEntry ? weaponName(classEntry.primary) + ' + ' + weaponName(classEntry.secondary) + ' · ' + grenadeName('lethal', classEntry.lethal) + ' / ' + grenadeName('tactical', classEntry.tactical) + ' · ' + (classEntry.streaks ?? []).map(streakLabel).join(' / ') : null,
    launch: { disabled: !playable || state.launching, label: state.launching ? 'Loading…' : hasDeveloperAccess(state.access) ? 'Start as host' : 'Play',
      status: state.launchError || state.catalogError || (soon ? map.name.replace(/\s*\(coming soon\)$/i, '') + ' is coming soon. Pick another map to play Survival now.' : state.loading ? 'Checking available matches…' : preview ? (devPreview() ? 'LOCAL DEVELOPMENT BUILD · ' : 'LOCAL ASSET PREVIEW · ') + (launch.stage.summary ?? 'original map, collision, spawn and original weapon stats') + '.' : playable ? 'Ready for a local match.' : 'Not playable in this build yet.') },
    testToggle: preview && devPreview() ? { checked: !!state.testUnlimitedPoints } : null,
    developerHost: hasDeveloperAccess(state.access),
    catalogError: state.catalogError,
    pills:pillShop,
    coop: mode.id==='zombies'&&map.mapId!=='zombie_theater'?null:coopFor(mode.id),
    localPlay: localPlayOpen(mode.id), local: localView(),
    pulse: tickerExtras(),
    browser: mode.id === 'multiplayer' ? browserView() : null,
  }, menuActions(mode.id));
}
function browserView() {
  const favs = readFavourites(storage);
  const filtered = filterServers(state.serverBrowser.servers, { filter: state.serverBrowser.filter, favourites: favs, page: state.serverBrowser.page });
  const selected = state.serverBrowser.servers.find(entry => entry.id === state.serverBrowser.selected) ?? null;
  return {
    rows: filtered.rows, filter: state.serverBrowser.filter, filters: SERVER_FILTERS, page: filtered.page, pages: filtered.pages, total: filtered.total,
    note: state.serverBrowser.note, selected, favourite: !!(selected && favs.includes(selected.name)),
  };
}
async function refreshServerBrowser() {
  state.serverBrowser.note = 'Looking up servers…';
  if ($('#mode-dialog').open && state.menuScreen === 'servers') renderModeView();
  try {
    const servers = await loadCommunityServers();
    state.serverBrowser.servers = servers;
    state.serverBrowser.note = servers.length ? '' : 'No servers are listing right now. Find Match still works.';
    if ($('#mode-dialog').open && state.menuScreen === 'servers') renderModeView();
    await Promise.all(servers.map(async server => { server.ping = await measurePing(server); }));
  } catch { state.serverBrowser.note = 'The server list did not answer.'; }
  if ($('#mode-dialog').open && state.menuScreen === 'servers') renderModeView();
}
async function joinListedServer(server) {
  if (!server) return;
  if (server.password) { state.serverBrowser.note = 'That server is marked private. Password join is not in this build.'; renderModeView(); return; }
  const mode = server.mode === 'ffa' ? 'ffa' : 'tdm';
  const known = listedMatchServers.find(item => item.name === server.name || (server.origin && item.origin === server.origin));
  const here = !server.origin || server.origin === location.origin;
  if (!here && !known) {
    const next = new URL(server.origin);
    next.searchParams.set('community', '1');
    next.searchParams.set('mode', mode);
    location.assign(next.href);
    return;
  }
  state.playlist = mode;
  persistSetup();
  if (known && known.origin && known.origin !== location.origin) {
    const connected = await connectNamedServer(known);
    if (!connected) { state.serverBrowser.note = 'Could not connect to ' + server.title + '.'; state.menuScreen = 'servers'; renderModeView(); return; }
  }
  state.launchError = '';
  matchmaking.search({ playlist: { id: mode, teams: mode !== 'ffa' }, region: server.region || casualRegion(), profile: { name: state.profile.name, clan: state.profile.clan, level: currentRank().level } });
  state.menuScreen = 'searching';
  renderModeView();
}
// One step back through the cod.city menu: Stats/Social close first, then lobby/search ->
// Find Match -> main -> channel banner (DiRECTOR has no banner or Find Match screen, so its
// main screen closes the menu).
function menuBack() {
  clickSound('back');
  if (state.modePage === 'customize-menu') {
    state.modePage = 'customize-tile';
    renderModeView();
    $('#channel-start')?.focus({ preventScroll: true });
    return;
  }
  if (state.menuOverlay === 'clan' || String(state.menuOverlay || '').startsWith('social-')) {
    state.menuOverlay = 'social'; state.socialNote = '';
    if (state.modePage === 'reserved') renderDirectorView(); else renderModeView();
    focusCodMenu($('#mode-view')); return;
  }
  if (state.menuOverlay) {
    state.menuOverlay = null; state.socialNote = '';
    if (state.modePage === 'reserved') renderDirectorView(); else renderModeView();
    focusCodMenu($('#mode-view')); return;
  }
  const screen = state.menuScreen, director = state.modePage === 'reserved';
  if (screen === 'maps') { state.menuScreen = state.mapReturnScreen ?? 'main'; renderModeView(); focusCodMenu($('#mode-view'),'map'); return; }
  if (screen === 'searching' || screen === 'lobby') matchmaking.cancel();
  if (screen === 'main' && director) { $('#mode-dialog').close(); return; }
  if (screen === 'main') { state.modePage = 'preview'; renderModeView(); $('#channel-start')?.focus({ preventScroll: true }); return; }
  state.menuScreen = screen === 'searching' && MODES[state.selected]?.id === 'multiplayer' && !director ? 'find' : 'main';
  renderModeView(); focusCodMenu($('#mode-view'));
}
// The lobby follows matchmaking: found players move it from searching to lobby, and a
// finished countdown starts the match when this build can run multiplayer.
const matchmaking = createMatchmaking();
bindSocialSession({
  storage,
  match: () => matchNet(),
  onChange() {
    if (!$('#mode-dialog')?.open) return;
    if (state.modePage === 'reserved') renderDirectorView();
    else if (state.modePage === 'lobby') renderModeView();
  },
});
mountCasualOverlay({ matchmaking, getSession: () => state.session, onPassed: returnForMapVote });
attachCrosshairPublisher(code => {
  if (matchmaking.state.phase === 'idle' && !state.netMatch) return false;
  matchmaking.send({ type: 'player_info', crosshair: code });
});
bindLook(storage, message => matchmaking.send(message));
installLookRelay(matchmaking.onRelay);
let joinedServer = '';
function noteConsole(cls, text) {
  for (const line of String(text ?? '').split('\n')) document.dispatchEvent(new CustomEvent('codcity:console', { detail: { cls, text: line } }));
}
function formatAdminResult(data) {
  if (Array.isArray(data?.players)) return data.players.length ? data.players.map(player => `${player.id}  ${player.name}${player.matchId ? '  in match' : ''}`).join('\n') : 'No players on this server.';
  return data?.text || data?.error || 'Done.';
}
setMatchAdmin((action, arg) => {
  const server = joinedServer;
  void (async () => {
    const response = await fetch('/api/match/admin', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, server, target: action === 'announce' ? '' : arg, text: action === 'announce' ? arg : '' }) });
    const data = await response.json().catch(() => ({}));
    noteConsole(response.ok ? 'echo' : 'error', response.ok ? formatAdminResult(data) : (data.error || 'Admin command refused.'));
  })().catch(() => noteConsole('error', 'Admin command failed.'));
  return { text: 'Asking the server.' };
});
matchmaking.onAnnounce(message => noteConsole('echo', `Server: ${message.text}`));
let listedMatchServers = [];
function connectNamedServer(server) {
  if (!server?.origin) return Promise.resolve(false);
  if (!state.account?.verified) { noteConsole('error', 'Sign in through Omerta Chat before connecting.'); return Promise.resolve(false); }
  joinedServer = server.name;
  matchmaking.leave();
  return fetch('/api/match/ticket', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ server: server.name }) }).then(async response => {
    const issued = await response.json().catch(() => ({}));
    if (!response.ok || typeof issued.ticket !== 'string') { noteConsole('error', issued.error || `Could not connect to ${server.name}.`); return false; }
    const url = server.origin.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') + '/api/matchmaking';
    matchmaking.setTransport(socketTransport({ url, authenticate: async () => issued.ticket }));
    noteConsole('echo', `Ready on ${server.name}.`);
    return true;
  }).catch(() => { noteConsole('error', `Could not connect to ${server.name}.`); return false; });
}
fetch('/api/instance', { credentials: 'same-origin' }).then(response => response.ok ? response.json() : null).then(instance => {
  const servers = Array.isArray(instance?.matchServers) ? instance.matchServers : [];
  listedMatchServers = servers;
  setMatchDirectory(servers, query => {
    const text = String(query || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
    const server = servers.find(item => item.name === text || item.host === text || String(item.host).split(':')[0] === text);
    if (!server?.origin) return { ok: false, text: `Unknown server "${query}". Type servers.` };
    void connectNamedServer(server);
    return { ok: true, text: `Connecting to ${server.name} (${server.host}).` };
  });
  if (!joinedServer && (instance?.matchServerUrl || instance?.matchProxied)) joinedServer = instance.serverName || 'match';
  const community = new URLSearchParams(location.search);
  if (community.get('community') === '1') {
    const mode = community.get('mode') === 'ffa' ? 'ffa' : 'tdm';
    state.playlist = mode;
    state.selected = Math.max(0, MODES.findIndex(entry => entry.id === 'multiplayer'));
    state.modePage = 'lobby';
    state.menuScreen = 'searching';
    matchmaking.search({ playlist: { id: mode, teams: mode !== 'ffa' }, region: casualRegion(), profile: { name: state.profile.name, clan: state.profile.clan, level: currentRank().level } });
    renderModeView();
    showDialog('mode-dialog');
  }
  if (!instance?.matchServerUrl && !instance?.matchProxied) return;
  matchmaking.setTransport(autoTransport({ matchServerUrl: instance.matchServerUrl, ticket: async () => {
    const response = await fetch('/api/match/ticket', { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw Error('Match authentication is unavailable.'); const value = await response.json(); return typeof value?.ticket === 'string' ? value.ticket : null;
  } }));
}).catch(() => {});
matchmaking.onDedicated(message => {
  if (message.type === 'dedicated_status') {
    state.launchError = message.note; if (!state.session) { state.menuScreen = 'notice'; renderModeView(); } return;
  }
  if (message.type !== 'dedicated_ready' || state.launching || state.session || state.netMatch) return;
  const client = createDedicatedClient({ initial: message, send: matchmaking.dedicated, subscribe: matchmaking.onDedicated });
  const s = client.snapshot, mode = s.mode === 'zombies' ? 'zombies' : 'multiplayer';
  const map = mapChoices(mode).find(entry => entry.mapId === s.mapId || entry.id === s.mapId);
  if (!map) { client.dispose(); matchmaking.leave(); state.launchError = 'Dedicated map is not mounted in this browser.'; return; }
  state.maps[mode] = map.id; if (mode === 'multiplayer') state.playlist = s.mode;
  setMatchNet({ matchId: client.id, you: client.you, players: s.players, map: { id: s.mapId }, playlist: s.mode, dedicated: client, relay: matchmaking.relay, onRelay: matchmaking.onRelay });
  publishStoredCrosshair(storage, { immediate: true });
  seedLooks(s.players); publishPlayerLook({ force: true });
  state.netMatch = client.id;
  if (!availability(mode).available) { state.launchError = 'Dedicated presentation is not available in this build.'; client.dispose(); endNetMatch(); return; }
  launchMode(mode);
});
matchmaking.subscribe(mm => {
  if (state.netMatch && matchNet()?.playlist === 'director') {
    if (mm.phase === 'idle') { document.querySelector('.city-match')?.dispatchEvent(new CustomEvent('codcity:match-exit', { detail: { action: 'leave' } })); return; }
    if (mm.matchId === state.netMatch) {
      for (const player of mm.players) if (player.crosshair) noteRemoteCrosshair(player.id, player.crosshair);
      seedLooks(mm.players);
      const net = matchNet(); net.players.splice(0, net.players.length, ...mm.players.map(({id,name,team,role,host,crosshair,pc,st,hd})=>({id,name,team,role,host, ...(crosshair ? { crosshair } : {}), ...(Number.isInteger(pc) ? { pc } : {}), ...(st != null ? { st } : {}), ...(hd ? { hd } : {})})));
    }
  }
  const inMenu = $('#mode-dialog').open && ['lobby', 'reserved'].includes(state.modePage);
  if (mm.phase === 'lobby' && mm.countdown != null && mm.countdown !== countdownCue) {
    countdownCue = mm.countdown;
    if (mm.countdown === 3) menuVoice.line('ready');
    else if (mm.countdown === 2) menuVoice.line('set');
    else if (mm.countdown === 1) menuVoice.line('go');
  } else if (mm.phase !== 'lobby') countdownCue = null;
  if ((mm.signInRequired || mm.unavailable) && state.menuScreen === 'searching') { if (mm.signInRequired) uiClip('error'); state.menuScreen = 'notice'; }
  if (mm.phase === 'lobby' && state.menuScreen === 'searching') state.menuScreen = 'lobby';
  if (mm.phase === 'starting' && !state.launching && !state.session && !state.netMatch) {
    {
      if (state.modePage === 'reserved') state.playlist = 'director';
      const mode = COOP_PLAYLISTS[mm.playlist?.id]?.mode ?? 'multiplayer', name = MODES.find(entry => entry.id === mode)?.title ?? mode;
      applyLobbyMap(mm, mode); // check the map the lobby picked, not the last local choice
      if (availability(mode).available) { startNetMatch(mm, mode); launchMode(mode); }
      else matchmaking.hold(name + ' can’t start yet: this build can’t run it online.');
    }
  }
  if (inMenu) { renderModeView(); if (state.menuScreen === 'notice') focusCodMenu($('#mode-view')); }
});
// A server match hands the game its relay link (MATCHMAKING.md, web/game/match-net.mjs) and
// plays the map the lobby picked; the bot stub has no matchId and starts a local match.
function applyLobbyMap(mm, mode) {
  const map = mm.map && mapChoices(mode).find(entry => entry.mapId === mm.map.id || entry.id === mm.map.id);
  if (map) state.maps[mode] = map.id;
}
function startNetMatch(mm, mode = 'multiplayer') {
  applyLobbyMap(mm, mode);
  const you = mm.players.find(player => player.you)?.id;
  if (!mm.matchId || !you) return;
  setMatchNet({ matchId: mm.matchId, you, map: mm.map, playlist: mm.playlist?.id ?? null, thirdPersonAllowed: mm.thirdPersonAllowed === true,
    players: mm.players.map(({ id, name, team, role, host, crosshair, pc, st, hd }) => ({ id, name, team, role, host, ...(crosshair ? { crosshair } : {}), ...(Number.isInteger(pc) ? { pc } : {}), ...(st != null ? { st } : {}), ...(hd ? { hd } : {}) })), relay: matchmaking.relay, onRelay: matchmaking.onRelay });
  for (const player of mm.players) if (player.crosshair) noteRemoteCrosshair(player.id, player.crosshair);
  seedLooks(mm.players); publishPlayerLook({ force: true });
  state.netMatch = mm.matchId;
  publishStoredCrosshair(storage, { immediate: true });
}
function endNetMatch(options = {}) {
  if (!state.netMatch) return;
  const wasDedicated = !!matchNet()?.dedicated; matchNet()?.dedicated?.dispose();
  state.netMatch = null; setMatchNet(null); resetRemoteCrosshairs();
  if (state.playlist === 'director') state.playlist = 'tdm';
  if (!options.stay && (wasDedicated || matchmaking.state.phase !== 'idle')) matchmaking.leave();
}
function returnForMapVote(mm) {
  if (state.launching) return;
  applyLobbyMap(mm, 'multiplayer');
  state.session?.dispose();
  state.session = null;
  document.querySelector('.city-match')?.remove();
  document.body.classList.remove('in-match', 'match-loading');
  $('#game-shell').inert = false;
  endNetMatch({ stay: true });
  state.selected = Math.max(0, MODES.findIndex(mode => mode.id === 'multiplayer'));
  state.modePage = 'lobby';
  state.menuScreen = 'lobby';
  renderModeView();
  showDialog('mode-dialog');
  focusCodMenu($('#mode-view'));
}
async function launchMode(mode) {
  if (!modeOpen(mode)) { uiClip('error'); openProfile(); return; }
  if (state.launching || !availability(mode).available || (!state.netMatch && comingSoon(mode))) return;
  state.launching = true; renderModeView();
  const menuWasOpen = $('#mode-dialog').open;
  if (menuWasOpen) $('#mode-dialog').close();
  $('#game-shell').inert = true;
  const root = document.createElement('section'); root.className = 'city-match';
  root.innerHTML = '<canvas tabindex="0" aria-label="Game view"></canvas><button class="city-button city-match-leave" aria-label="Leave match" hidden>Back to channels</button>';
  document.body.append(root); document.body.classList.add('match-loading');
  const leave = () => { state.session?.dispose(); state.session = null; root.remove(); document.body.classList.remove('in-match', 'match-loading'); $('#game-shell').inert = false; endNetMatch(); if(mode==='zombies')void refreshPills(); };
  root.querySelector('button').onclick = leave;
  // Adapter end screens (Kino game over): Back to menu leaves; Restart starts a
  // fresh match of the same mode (new adapter, so everything resets).
  // In co-op the game restarts in place over the relay, so only a solo match relaunches here.
  root.addEventListener('codcity:match-exit', event => {
    const solo = !state.netMatch, returnToDirector = state.playlist === 'director'; leave();
    if (solo && event.detail?.action === 'restart') setTimeout(() => launchMode(mode), 0);
    else { state.modePage = returnToDirector ? 'reserved' : 'lobby'; state.menuScreen = 'main'; renderModeView(); showDialog('mode-dialog'); focusCodMenu($('#mode-view')); }
  });
  try {
    await beginProgressionTicket(mode, state.maps[mode]);
    state.adapter = adapterFor(mode, true);
    // A load that never settles surfaces as an error instead of an endless "Loading…".
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Loading took longer than 3 minutes and was stopped. Check the console for the stage that stalled.')), LAUNCH_TIMEOUT_MS); });
    try {
      state.session = await Promise.race([launchMatch(matchConfig(mode), { slices: state.slices, adapter: state.adapter, canvas: root.querySelector('canvas'), preview: previewFor(mode), test: { unlimitedPoints: devPreview() && !!state.testUnlimitedPoints },
        onResult: result => settleAndReport(result),
        onRuntimeError: error => { leave(); console.error(error); } }), timeout]);
    } finally { clearTimeout(timer); }
    if (!root.isConnected) { state.session?.dispose(); state.session = null; return; }
    document.body.classList.remove('match-loading'); document.body.classList.add('in-match');
    root.querySelector('button').hidden = false;
    root.querySelector('canvas').onclick = () => state.session?.capture();
    root.querySelector('canvas').focus({ preventScroll: true });
  } catch (error) {
    console.error('Match launch failed:', error);
    state.session?.dispose(); state.session = null; state.adapter?.dispose(); root.remove(); document.body.classList.remove('match-loading'); $('#game-shell').inert = false;
    state.launchError = 'Could not start: ' + error.message;
    // A found match that can't start here goes back to the menu with the reason.
    if (state.netMatch) { state.menuScreen = 'notice'; endNetMatch(); }
    if (menuWasOpen) { renderModeView(); showDialog('mode-dialog'); focusCodMenu($('#mode-view')); }
  } finally { state.launching = false; if ($('#mode-dialog').open) renderModeView(); }
}
// Local play (split screen, 2-4 players on this PC): Zombies co-op on Kino and
// TDM / FFA on the ready multiplayer maps. Each player runs the online adapter
// over an in-memory relay (game/local-match.mjs).
const LOCAL_MODES = ['zombies', 'multiplayer'];
function localPlayOpen(mode) {
  if (!LOCAL_MODES.includes(mode) || state.loading || state.netMatch) return false;
  const config = { ...matchConfig(mode), players: 2, ...(mode === 'multiplayer' ? { playlist: MATCHMAKING_PLAYLISTS.includes(state.playlist) ? state.playlist : 'tdm' } : {}) };
  return launchAvailability(config, { slices: state.slices, adapter: adapterFor(mode), preview: previewFor(mode) }).available;
}
// The join screen's slots; while the match loads, the last slots stay up with a loading note.
function localView() {
  if (state.menuScreen !== 'local') return null;
  if (state.localJoin) return (state.localView = state.localJoin.view());
  return state.localView ? { ...state.localView, ready: false, note: state.launching ? 'Loading local play… every player loads the map in turn.' : state.localView.note } : null;
}
function syncLocalJoin(mode) {
  const wanted = mode && state.menuScreen === 'local' && $('#mode-dialog').open && !state.session && !state.launching;
  if (!wanted) { state.localJoin?.dispose(); state.localJoin = null; return; }
  if (state.localJoin) return;
  state.localJoin = mountLocalJoin({ mode, storage,
    onChange: () => { if (state.localJoin && $('#mode-dialog').open) renderModeView(); },
    onBack: () => menuBack(),
    onStart: players => launchLocal(mode, players) });
}
async function launchLocal(mode, players) {
  if (state.launching || state.session || !localPlayOpen(mode)) return;
  state.launching = true; syncLocalJoin(null); renderModeView();
  const menuWasOpen = $('#mode-dialog').open;
  if (menuWasOpen) $('#mode-dialog').close();
  $('#game-shell').inert = true;
  const root = document.createElement('section'); root.className = 'city-match';
  root.innerHTML = '<button class="city-button city-match-leave" aria-label="Leave match" hidden>Back to channels</button>';
  document.body.append(root); document.body.classList.add('match-loading');
  const backToLocal = () => { state.modePage = 'lobby'; state.menuScreen = 'local'; renderModeView(); showDialog('mode-dialog'); focusCodMenu($('#mode-view')); };
  const leave = () => { state.session?.dispose(); state.session = null; root.remove(); document.body.classList.remove('in-match', 'match-loading'); $('#game-shell').inert = false; };
  root.querySelector('button').onclick = () => { leave(); backToLocal(); };
  // End screens: Back to menu (and a client's Restart) return to the join screen; the host restarts in place.
  root.addEventListener('codcity:match-exit', () => { leave(); backToLocal(); });
  try {
    await beginProgressionTicket(mode, state.maps[mode]);
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Loading took longer than the limit and was stopped. Check the console for the stage that stalled.')), LAUNCH_TIMEOUT_MS * players.length); });
    try {
      state.session = await Promise.race([launchLocalMatch(matchConfig(mode), { players, slices: state.slices, createAdapter: () => adapterFor(mode, true), root, preview: previewFor(mode), test: { unlimitedPoints: devPreview() && !!state.testUnlimitedPoints },
        onResult: result => settleAndReport(result),
        onRuntimeError: error => { leave(); console.error(error); } }), timeout]);
    } finally { clearTimeout(timer); }
    if (!root.isConnected) { state.session?.dispose(); state.session = null; return; }
    document.body.classList.remove('match-loading'); document.body.classList.add('in-match');
    root.querySelector('button').hidden = false;
  } catch (error) {
    console.error('Local match launch failed:', error);
    state.session?.dispose(); state.session = null; root.remove(); document.body.classList.remove('match-loading'); $('#game-shell').inert = false;
    state.launchError = 'Could not start local play: ' + error.message;
    if (menuWasOpen) { renderModeView(); showDialog('mode-dialog'); focusCodMenu($('#mode-view')); }
  } finally { state.launching = false; if ($('#mode-dialog').open) renderModeView(); }
}
function persistProfile() {
  state.profile = normalizeProfile(state.profile);
  try { state.profile = saveProfile(storage, state.profile); return true; }
  catch { return false; }
}
let profileOpenRequest = 0;
async function openProfile(trigger = $('#profile-button'), destination = 'profile') {
  const request = ++profileOpenRequest;
  const dialog = $('#profile-dialog'); dialog.classList.add('signin-dialog');
  $('#profile-view').innerHTML = retroSignInMarkup();
  $('#profile-view').querySelector('[data-close]').onclick = () => dialog.close();
  showDialog('profile-dialog', trigger);
  const setSignIns = () => {
    for (const provider of ['steam', 'xbox', 'psn']) {
      const button = $('#' + provider + '-signin'); if (!button) continue;
      const url = trustedIllicitSignIn(state.access, provider);
      button.disabled = !url;
      button.title = url ? provider === 'xbox' ? 'Xbox / Microsoft sign-in · retro styling only' : 'Sign in through Illicit' : 'Provider unavailable or not configured';
      button.onclick = !url ? null : returnsToCodcity(url) ? async () => {
        button.disabled = true;
        try { const result = await accountRequest('signin', { provider }); location.assign(result.url); }
        catch (error) { $('#signin-feedback').textContent = error.message; button.disabled = false; }
      } : () => window.open(url, '_blank', 'noopener,noreferrer');
    }
  };
  setSignIns();
  let access = null;
  try { const response = await fetch('/api/access/status', { cache: 'no-store', credentials: 'same-origin' }); if (!response.ok) throw new Error('Unavailable'); access = await response.json(); }
  catch { /* A failed current request keeps game channels locked. */ }
  if (request !== profileOpenRequest || !dialog.open) return;
  state.access = access;
  channels.render(HOME_CHANNELS);
  if (!dialog.open) return;
  seedLocalDevProfile(state.access);
  if (accountUIOpen(state.access)) {
    if (destination === 'settings') { dialog.close(); openUserSettings(trigger); }
    else { dialog.classList.remove('signin-dialog'); renderProfile(); $('#profile-view').querySelector('[data-close]')?.focus({ preventScroll: true }); }
  }
  else { setSignIns(); $('#signin-feedback').textContent = 'Game channels stay locked until CoD 3, CoD 4, World at War, Black Ops and MW3 entitlements are verified. iNFO and LiCENSES stay open.'; }
}
function openCustomize() {
  state.modePage = 'customize-tile';
  state.menuScreen = 'main';
  state.menuOverlay = null;
  renderModeView();
  showDialog('mode-dialog', $('#mode-list').querySelector('[data-mode="customize"]'));
  $('#channel-start')?.focus({ preventScroll: true });
}
$('#customize-dialog').addEventListener('close', () => {
  if (state.launching) return;
  $('#game-shell').classList.remove('is-covered');
});
let disposeLocker;
$('#profile-dialog').addEventListener('close', () => { disposeLocker?.(); disposeLocker = null; });
function renderProfile() {
  disposeLocker?.(); disposeLocker = null;
  const rank = currentRank(), entry = state.profile.classes[state.editingClass];
  const locked = !unlocks().classes;
  const identityLabel = devAccount() ? '2iLL · LOCAL DEV ACCOUNT' : 'iLL · PLAYER PROFILE';
  $('#profile-view').innerHTML = '<header class="city-dialog-head"><div><small>' + identityLabel + '</small><h1>' + escapeHTML(state.profile.name) + '</h1></div><button data-close="profile-dialog" data-sfx="back" aria-label="Close profile">×</button></header><nav class="profile-tabs" aria-label="Profile sections"><button data-profile-tab="overview" aria-pressed="' + (state.profileTab === 'overview') + '">Overview</button><button data-profile-tab="classes" aria-pressed="' + (state.profileTab === 'classes') + '">Create a class</button></nav>' +
    '<div class="city-dialog-body">' + (state.profileTab === 'inventory' ? '<section id="owned-locker" aria-label="Inventory and prestige"></section>' : state.profileTab === 'overview'
      ? '<div class="rank-panel">' + icon('rank') + '<div><small>LEVEL</small><strong>' + rank.level + '</strong><span>' + (rank.next ? rank.xp + ' / ' + rank.next + ' XP' : 'MAX LEVEL') + '</span></div><div class="xp-track"><i style="width:' + (rank.progress * 100) + '%"></i></div></div><button id="edit-user-settings" class="city-button">User settings</button><div class="profile-stats">' + [['Matches', 'matches'], ['Kills', 'kills'], ['Deaths', 'deaths'], ['Wins', 'wins']].map(([label, key]) => '<div><b>' + state.profile.stats[key] + '</b><span>' + label + '</span></div>').join('') + '</div>' + careerMarkup() + '<p class="fine-print">' + (devAccount() ? '2iLL local development identity · provider checks are bypassed only on this loopback build.' : 'One shared preview rank, earned through completed matches and saved on this browser. Separate from your Illicit account and points.') + '</p>'
      : locked ? '<p class="rank-panel">Create a class unlocks at level 4. Current level: ' + unlocks().level + '.</p>'
      : '<div class="class-editor"><nav aria-label="Custom classes">' + state.profile.classes.map((item, index) => '<button data-class-index="' + index + '" aria-pressed="' + (index === state.editingClass) + '">' + escapeHTML(item.name) + (index === state.profile.selectedClass ? '<i>Equipped</i>' : '') + '</button>').join('') + '</nav><form id="class-form"><label>Class name<input id="class-name" maxlength="24" value="' + escapeHTML(entry.name) + '" required></label>' + ['primary', 'secondary'].map(slot => '<label>' + (slot === 'primary' ? 'Primary weapon' : 'Secondary weapon') + '<select id="class-' + slot + '">' + CLASS_WEAPONS.map(weapon => '<option value="' + weapon.id + '"' + (weapon.id === entry[slot] ? ' selected' : '') + '>' + escapeHTML(weapon.name) + '</option>').join('') + '</select></label>').join('') + '<label>Lethal grenade<select id="class-lethal">' + CLASS_LETHALS.map(grenade => '<option value="' + grenade.id + '"' + (grenade.id === entry.lethal ? ' selected' : '') + '>' + escapeHTML(grenade.name) + '</option>').join('') + '</select></label><label>Tactical grenade<select id="class-tactical">' + CLASS_TACTICALS.map(grenade => '<option value="' + grenade.id + '"' + (grenade.id === entry.tactical ? ' selected' : '') + '>' + escapeHTML(grenade.name) + '</option>').join('') + '</select></label><fieldset class="streak-picks"><legend>Killstreaks</legend>' + [3, 4, 5].map((kills, index) => '<label>' + kills + ' kills<select id="class-streak-' + index + '">' + CLASS_STREAKS.map(streak => '<option value="' + streak.id + '"' + (streak.id === (entry.streaks?.[index] ?? ['uav', 'rcxd', 'predator'][index]) ? ' selected' : '') + '>' + escapeHTML(streak.name) + '</option>').join('') + '</select></label>').join('') + '</fieldset><button class="city-button primary" type="submit" data-sfx="confirm">Save & equip</button></form></div><p class="fine-print">Shared by Multiplayer and Campaign wherever mission rules permit. Killstreaks are the 3, 4 and 5 kill rewards in multiplayer. Zombies and Survival start with their own progression weapons. This is a saved loadout selection, not a claim that every weapon is playable yet.</p>') +
    '<p id="profile-feedback" class="profile-feedback" role="status" aria-live="polite"></p></div>';
  $('#profile-view .profile-tabs').insertAdjacentHTML('beforeend', '<button data-profile-tab="inventory" aria-pressed="' + (state.profileTab === 'inventory') + '">Inventory & Prestige</button>');
  if (state.profileTab === 'inventory') disposeLocker = mountLockerMenu($('#owned-locker'), { storage, onProgress: progress => { state.accountProgress = progress; } });
  if (state.profileTab === 'overview' && state.account?.verified) $('#profile-view .fine-print').textContent = 'Account rank and match XP save through Omerta. Weapon levels, camos, and calling-card challenges save on this browser and are sent with the match report.';
  $('#profile-view').querySelector('[data-close]').onclick = () => $('#profile-dialog').close();
  $('#profile-view').querySelectorAll('[data-profile-tab]').forEach(button => { button.onclick = () => { state.profileTab = button.dataset.profileTab; renderProfile(); $('#profile-view').querySelector('[data-profile-tab="' + state.profileTab + '"]').focus({ preventScroll: true }); }; });
  $('#profile-view').querySelectorAll('[data-class-index]').forEach(button => { button.onclick = () => { state.editingClass = Number(button.dataset.classIndex); renderProfile(); $('#profile-view').querySelector('[data-class-index="' + state.editingClass + '"]').focus({ preventScroll: true }); }; });
  $('#edit-user-settings')?.addEventListener('click', () => { $('#profile-dialog').close(); openUserSettings($('#profile-button')); });
  $('#local-prestige')?.addEventListener('click', () => {
    state.profile = enterLocalPrestige(state.profile); persistProfile(); renderProfile();
    const feedback = $('#profile-feedback'); if (feedback) feedback.textContent = 'Prestige ' + state.profile.prestige + '. Rank reset. Weapons and challenges stay.';
  });
  $('#class-form')?.addEventListener('submit', event => {
    event.preventDefault(); if (!unlocks().classes) { renderProfile(); return; } Object.assign(state.profile.classes[state.editingClass], { name: $('#class-name').value, primary: $('#class-primary').value, secondary: $('#class-secondary').value, lethal: $('#class-lethal').value, tactical: $('#class-tactical').value, streaks: [0, 1, 2].map(index => $('#class-streak-' + index)?.value ?? ['uav', 'rcxd', 'predator'][index]) });
    state.profile.selectedClass = state.editingClass;
    const saved = persistProfile(); renderProfile();
    $('#profile-feedback').textContent = saved ? 'Class saved and equipped for Multiplayer and applicable Campaign missions.' : 'Storage is unavailable. This class will only last for this session.';
    if ($('#mode-dialog').open) renderModeView();
  });
}
// CRT styling and menu sounds are part of the product, not saved preferences.
function openUserSettings(trigger) {
  if (!accountUIOpen(state.access)) { openProfile(trigger, 'settings'); return; }
  $('#settings-username').value = state.profile.name;
  $('#settings-clan').value = state.profile.clan;
  $('#settings-feedback').textContent = '';
  showDialog('settings-dialog', trigger);
  void mountAccountConnections($('#account-connections'));
  $('#settings-username').focus({ preventScroll: true });
}
$('#account-settings-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!accountUIOpen(state.access)) { $('#settings-dialog').close(); openProfile($('#settings-button'), 'settings'); return; }
  const name = $('#settings-username').value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!name) { $('#settings-feedback').textContent = 'Enter a username.'; $('#settings-username').focus(); return; }
  state.profile = normalizeProfile({ ...state.profile, name, clan: $('#settings-clan').value });
  const saved = persistProfile(); clickSound('confirm');
  $('#settings-username').value = state.profile.name;
  $('#settings-clan').value = state.profile.clan;
  $('#settings-feedback').textContent = saved ? 'Saved on this browser.' : 'Storage unavailable. Changes last for this session only.';
  if ($('#mode-dialog').open) renderModeView();
});
$('#settings-button').innerHTML = icon('settings');
$('#profile-button').onclick = () => openProfile();
$('#settings-button').onclick = () => openProfile($('#settings-button'), 'settings');
document.querySelectorAll('[data-close]').forEach(button => { button.onclick = () => document.getElementById(button.dataset.close).close(); });

pointer.classList.add('pointer-idle');
// The shelf hand is position:fixed and gets reparented into an open dialog.
// menu-dialog-in's translate makes that dialog the hand's containing block, so
// a raw clientX translate draws the fingertip a dialog away from the cursor.
let pointerAt = null;
function placePointer(clientX, clientY) {
  if (!pointer.offsetWidth || !pointer.offsetHeight) return;
  pointer.style.left = '0px';
  pointer.style.top = '0px';
  pointer.style.transform = 'none';
  const origin = pointer.getBoundingClientRect();
  const { x, y } = pointerTranslate(clientX, clientY, origin, { width: pointer.offsetWidth, height: pointer.offsetHeight });
  pointer.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
}
// The dialog's translate animates for 0.42s, which moves the containing block
// under a stationary cursor. Follow until that settles.
let pointerFollow = 0;
function followPointer(ms = 480) {
  const until = performance.now() + ms;
  cancelAnimationFrame(pointerFollow);
  const step = () => {
    if (pointerAt) placePointer(pointerAt.x, pointerAt.y);
    if (performance.now() < until) pointerFollow = requestAnimationFrame(step);
  };
  pointerFollow = requestAnimationFrame(step);
}
addEventListener('pointermove', event => {
  document.body.classList.remove('gamepad-navigation');
  if (event.pointerType === 'touch') { pointer.classList.add('pointer-idle'); return; }
  document.body.classList.remove('keyboard-navigation'); pointer.classList.remove('pointer-idle');
  pointerAt = { x: event.clientX, y: event.clientY };
  placePointer(event.clientX, event.clientY);
});
addEventListener('pointerdown', () => pointer.classList.add('is-pressing'));
addEventListener('pointerup', () => pointer.classList.remove('is-pressing'));
addEventListener('blur', () => { pointer.classList.remove('is-pressing'); pointer.classList.add('pointer-idle'); });
addEventListener('pointerout', event => { if (!event.relatedTarget) pointer.classList.add('pointer-idle'); });
addEventListener('pointercancel', () => pointer.classList.remove('is-pressing'));
function syncPointerLayer() {
  const parent = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
  if (pointer.parentElement !== parent) {
    parent.append(pointer);
    if (pointerAt) placePointer(pointerAt.x, pointerAt.y);
    followPointer();
  }
}
addEventListener('animationend', event => {
  if (event.target === pointer.parentElement && pointerAt) placePointer(pointerAt.x, pointerAt.y);
});
const pointerObserver = new MutationObserver(syncPointerLayer);
dialogs.forEach(dialog => pointerObserver.observe(dialog, { attributes: true, attributeFilter: ['open'] }));
addEventListener('keydown', event => {
  if (event.isTrusted) document.body.classList.remove('gamepad-navigation');
  if (['Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) document.body.classList.add('keyboard-navigation');
}, { capture: true });
addEventListener('keydown', event => {
  if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
  if (!state.entered && event.key === 'Enter') { event.preventDefault(); bootPortal.enter(); return; }
  if (!state.entered || document.querySelector('dialog[open]') || state.session || event.target.closest?.('a,button,input,select,textarea')) return;
  if (event.key === 'Enter') openMode(state.selected);
});
function tickerExtras(now = Date.now()) {
  return menuTickerExtras(currentPulseLines(matchmaking.state), now);
}
async function refreshMenuPulse() {
  if (document.hidden) return;
  try { rememberMenuPulse(await loadMenuPulse()); updateClock(); }
  catch { /* Keep the last reading. A quiet menu is better than a fake count. */ }
}
function updateClock() {
  const value = clockValues(); const clock = $('#clock'), calendar = $('#calendar-date');
  clock.innerHTML = clockMarkup(value.time); clock.setAttribute('aria-label', value.time); clock.dateTime = value.time;
  calendar.textContent = value.date; calendar.dateTime = new Date().toLocaleDateString('en-CA');
  const profile = { name: state.profile.name, ...state.profile.stats, level: currentRank().level };
  const extras = tickerExtras();
  updateMenuTicker($('#home-ticker-track'), CODCITY_VERSION, profile, extras);
  const menuTrack = document.querySelector('#mode-dialog[open] .cod-ticker-track');
  if (menuTrack) updateMenuTicker(menuTrack, CODCITY_VERSION, profile, extras);
  menuLife.show(currentPulseLines(matchmaking.state));
}
updateClock(); setInterval(updateClock, 1000);
setInterval(() => { if (state.entered) void refreshMenuPulse(); }, 45000);
const refreshAccountAccess = createAccessRefresher({ account: () => state.account, apply: value => {
  state.access = value;
  if (!state.session) channels.render(HOME_CHANNELS);
  if (state.catalogError && !state.session && gameChannelsOpen(value, location.hostname)) void loadCatalog();
} });
setInterval(() => { if (!document.hidden) refreshAccountAccess(); }, 30000);
addEventListener('focus', refreshAccountAccess);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAccountAccess(); });
// The local-play join screen reads every pad itself (A joins, B leaves).
mountMenuGamepad({ entered: () => state.entered, enter: () => bootPortal.enter(), enabled: () => !state.launching && !state.session && !state.localJoin });
applyCrosshair(document);
let catalogLoading = false;
async function loadCatalog() {
  if (catalogLoading) return;
  catalogLoading = true; state.loading = true;
  const results = await Promise.allSettled([fetch('/build/product-scope.json', { cache: 'no-store' }), fetch('/api/playable-slices', { cache: 'no-store' }), fetch('/api/channel-art', { cache: 'no-store' }), fetch('/api/access/status', { cache: 'no-store', credentials: 'same-origin' })]);
  try {
    if (results[0].status === 'fulfilled' && results[0].value.ok) state.scope = await results[0].value.json();
    if (results[1].status === 'fulfilled' && results[1].value.ok) {
      state.slices = withNuketownZombies(await results[1].value.json()).slices ?? []; state.catalogError = '';
    } else {
      const response = results[1].status === 'fulfilled' ? results[1].value : null;
      const details = response ? await response.json().catch(() => ({})) : {};
      state.catalogError = catalogErrorMessage(response?.status ?? 0, details);
    }
    if (results[2].status === 'fulfilled' && results[2].value.ok) {
      const art = await results[2].value.json();
      state.channelArt = new Set(Array.isArray(art.available) ? art.available : []);
      channels.render(HOME_CHANNELS);
    }
    if (results[3].status === 'fulfilled' && results[3].value.ok) { state.access = await results[3].value.json(); seedLocalDevProfile(state.access); channels.render(HOME_CHANNELS); }
  } catch { state.catalogError = catalogErrorMessage(0); /* Never fabricate readiness from a malformed catalog. */ }
  state.loading = false; catalogLoading = false;
  if ($('#mode-dialog').open) renderModeView();
}
function applyOmertaChatStyle(payload) {
  const style = payload?.chat || payload?.locker?.chat || readOmertaChatStyle(payload) || readOmertaChatStyle(payload?.locker) || readOmertaChatStyle(payload?.identity);
  if (!style) return;
  state.profile = normalizeProfile({ ...state.profile, nameStyle: { ...state.profile.nameStyle, ...style } });
}
async function connectOmertaAccount() {
  try { await resumeIllicitAccount(); }
  catch (error) { state.launchError = error.message; }
  const params = new URLSearchParams(location.hash.startsWith('#') ? location.hash.slice(1) : location.hash);
  const ticket = params.get('omerta_ticket'), signInError = params.get('omerta_error');
  if (signInError) {
    params.delete('omerta_error');
    history.replaceState(null, '', location.pathname + location.search + (params.size ? '#' + params.toString() : ''));
    state.launchError = signInErrorMessage(signInError);
  }
  if (ticket) {
    params.delete('omerta_ticket');
    history.replaceState(null, '', location.pathname + location.search + (params.size ? '#' + params.toString() : ''));
    try {
      const response = await fetch('/api/account/redeem', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Omerta sign-in failed.');
      applyOmertaChatStyle(data);
    } catch (error) { state.launchError = error.message; }
  }
  try {
    const response = await fetch('/api/account', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) return;
    const data = await response.json();
    if (!data.signedIn || !data.account?.verified) return;
    state.account = data.account;
    state.accountProgress = data.locker?.progress ?? null;
    void fetch('/api/progression/status', { cache: 'no-store', credentials: 'same-origin' }).then(response => response.ok ? response.json() : null).then(status => { if (status?.progress) state.accountProgress = { ...state.accountProgress, ...status.progress }; }).catch(() => {});
    state.profile = normalizeProfile({ ...state.profile, name: data.account.name || state.profile.name });
    applyOmertaChatStyle(data);
    persistProfile();
    const remote = data.locker?.customization;
    if (remote) {
      const current = readCustomization(storage);
      saveCustomization(storage, mergeLockerCustomization(current, remote, data.account.name));
    }
  } catch { /* Omerta being unavailable leaves the local shell usable. */ }
}
mountXpFeedback({ xp: () => state.profile.xp, onLevel: () => menuVoice.line('level') });
await connectOmertaAccount();
await loadCatalog();
