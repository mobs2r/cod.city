import { createClientCvars } from './client-cvars.mjs';
import { noteFeelCvars } from './feel-settings.mjs';
import { noteZombieEyeCvars } from './zombie-eye-tracers.mjs';
import { mountDevConsole } from './dev-console.mjs';
import { mountScoreboard } from './scoreboard.mjs';
import { scoreboardEmblems } from '../social/emblem-gate.mjs';
import { mountTeammateMarkers } from './teammate-markers.mjs';
import { mountEmoteWheel, readEmoteWheel } from './emote-wheel.mjs';
import { renderKillFeed } from './kill-feed.mjs';
import { applyCrosshair, readCrosshair, writeCrosshair } from '../crosshairs.mjs';
import { syncCrosshairs } from './crosshair-draw.mjs';
import {
  acceptCrosshairCode, builtinShape, builtinShapeIndex, cvarBagFromStyle, crosshairRevision, encodeCrosshair, findCrosshairPlayer, friendUnderCrosshair,
  loadCrosshairState, normalizeStyle, planCrosshairImport, saveCrosshairState, styleForWeapon, styleFromCvarBag, writeCrosshairExtras,
} from './crosshair-style.mjs';
import { noteRemoteCrosshair, publishStoredCrosshair, remoteCrosshair } from './crosshair-sync.mjs';
import { matchNet } from './match-net.mjs';
import { layoutGrenadeIndicators } from './grenade-indicator.mjs';
import { cheatsOpen, serverOpen } from './console-commands.mjs';
import { thirdPersonAllowed } from './third-person.mjs';
import { applyContextItem, contextMenuModel, menuKeyLabel, mountHoldMenu } from './context-menu.mjs';
import { menuKeyCodes, padMenuHeld } from './fps-input.mjs';
import { adminStaff, refreshAdminStaff } from './admin-staff.mjs';
import { createProximityVoice } from './proximity-voice.mjs';
import { personalMutes } from './personal-mute.mjs';

const HUD_COLORS = ['', '#9dffb0', '#9fd0ff', '#ffb199', '#ffe08a', '#e7c4ff', '#ffffff', '#ff8d78', '#7dffb0', '#d7c49a', '#8fd6ff'];
const GRENADE_ICON = `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="18" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 10 V6 M13 7 h6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M22 8 l3-3" stroke="currentColor" stroke-width="2"/></svg>`;

function formatPos(frame) {
  const p = frame?.camera?.position ?? frame?.state?.position ?? [0, 0, 0];
  const v = frame?.state?.velocity ?? [0, 0, 0];
  const yaw = ((frame?.camera?.yaw ?? 0) * 180 / Math.PI);
  const pitch = ((frame?.camera?.pitch ?? 0) * 180 / Math.PI);
  const speed = Math.hypot(v[0] || 0, v[1] || 0, v[2] || 0);
  const n = value => Number.isFinite(value) ? value.toFixed(1) : '0.0';
  return `pos  ${n(p[0])} ${n(p[1])} ${n(p[2])}\nang  ${n(pitch)} ${n(yaw)}\nvel  ${n(speed)}`;
}

export function mountMatchShell({ parent, canvas, input, controller, adapter, capture, keyboard = true, getChatOpen = () => false } = {}) {
  const doc = parent.ownerDocument;
  const held = { key: false, mouse: false, pad: false, wii: false, command: false };
  const currentGate = () => {
    const base = adapter?.consoleGate?.() ?? { publicMatch: false, admin: false, host: true };
    const reported = adapter?.thirdPersonAllowed?.();
    const allowed = reported == null
      ? thirdPersonAllowed({ ranked: !!base.ranked, publicMatch: !!base.publicMatch, enabled: cvars.values().sv_thirdperson })
      : reported === true && !base.ranked;
    return {
      publicMatch: !!base.publicMatch, admin: !!(base.admin || adminStaff()), host: base.host !== false,
      ranked: !!base.ranked, thirdPersonAllowed: allowed,
    };
  };
  const cvars = createClientCvars(globalThis.localStorage, { onEffect(effect) {
    if (effect.type === 'bind') {
      const ok = input?.bind?.(effect.key, effect.action);
      return { text: ok === false ? `Could not bind ${effect.key} ${effect.action}` : `bound ${effect.key}` };
    }
    if (effect.type === 'unbind') {
      const ok = input?.unbind?.(effect.action);
      return { text: ok === false ? `Could not unbind ${effect.action}` : `unbound ${effect.action}` };
    }
    if (effect.type === 'hold') {
      if (effect.action === 'menu') { held.command = !!effect.down; syncMenu(); return null; }
      input?.setCommand?.(effect.action, effect.down);
      return null;
    }
    if (effect.type === 'chaos') {
      doc.dispatchEvent(new CustomEvent('codcity:chaos-command', { detail: effect }));
      return { text: 'Sent to the server.' };
    }
    if (effect.type === 'view') {
      if (controller?.viewAllowsThirdPerson?.() === false) return { text: 'The server has forced first person.' };
      if (effect.name === 'shoulder') controller?.swapShoulder?.();
      else controller?.setThirdPerson?.(!controller.thirdPerson);
      return { text: controller?.thirdPerson ? `Third person · shoulder ${controller.shoulder < 0 ? 'left' : 'right'}` : 'First person' };
    }
    if (effect.type === 'practice') {
      if (effect.name === 'thirdperson' || effect.name === 'firstperson') {
        if (controller?.viewAllowsThirdPerson?.() === false) return { text: 'The server has forced first person.' };
        controller?.setThirdPerson?.(effect.name === 'thirdperson');
    if (effect.type === 'shoulder') {
      const next = cvars.get('cl_thirdperson_shoulder') === 1 ? 0 : 1;
      cvars.replace({ cl_thirdperson_shoulder: next });
      controller?.setShoulder?.(next === 1 ? -1 : 1);
      return { text: next === 1 ? 'Left shoulder' : 'Right shoulder' };
    }
    if (effect.type === 'practice') {
      if (effect.name === 'thirdperson' || effect.name === 'firstperson') {
        const allowed = currentGate().thirdPersonAllowed;
        controller?.setThirdPerson?.(effect.name === 'thirdperson' && allowed);
      }
      const gate = currentGate();
      return adapter?.practice?.(effect, { cheats: cheatsOpen(gate, cvars.values()), server: serverOpen(gate) }) ?? { text: effect.name };
    }
    if (effect.type === 'status') return { text: adapter?.statusLine?.() ?? 'Local session. Type players for a lobby.' };
    if (effect.type === 'ping') return { text: 'ping local' };
    if (effect.type === 'disconnect' || effect.type === 'retry') return { text: `${effect.type}: leave from the pause menu. The console does not drop a public match.` };
    if (effect.type === 'crosshair_export' || effect.type === 'crosshair_import' || effect.type === 'crosshair_copy' || effect.type === 'crosshair_undo') return applyCrosshairEffect(effect, cvars);
    return null;
  } });
  const root = doc.createElement('div'); root.className = 'hud-shell'; parent.append(root);
  if (!doc.querySelector('link[data-hud-shell]')) {
    const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./hud-shell.css', import.meta.url).href; link.dataset.hudShell = ''; doc.head.append(link);
  }
  const markers = mountTeammateMarkers(root);
  const feed = doc.createElement('div'); feed.className = 'hud-killfeed'; feed.hidden = true; root.append(feed);
  const board = mountScoreboard(root, {
    onApply(code) { return applyShared(code) ? 'Applied. Undo puts your crosshair back.' : 'Could not apply that crosshair.'; },
    onUndo() { const undo = loadCrosshairState(globalThis.localStorage).undo; if (!undo) return 'Nothing to undo.'; return applyShared(undo) ? 'Restored your crosshair.' : 'Could not restore it.'; },
    mutes: personalMutes,
  });
  const voice = createProximityVoice({ parent: root });
  const showpos = doc.createElement('pre'); showpos.className = 'cl-showpos'; showpos.hidden = true; root.append(showpos);
  const fps = doc.createElement('div'); fps.className = 'cl-showfps'; fps.hidden = true; root.append(fps);
  const graph = doc.createElement('pre'); graph.className = 'net-graph'; graph.hidden = true; root.append(graph);
  const nades = doc.createElement('div'); nades.className = 'grenade-indicators'; root.append(nades);
  let frames = 0, fpsAt = performance.now(), shownFps = 0;
  let blocking = false, aim = { x: 0, y: 0 };
  const apply = () => {
    const fov = cvars.get('fov'), sens = cvars.get('sensitivity');
    controller?.setHipFov?.(fov);
    input?.setLookScale?.(sens);
    if (input) input.invertY = cvars.get('cl_invert_mouse') === 1;
    const hud = parent.querySelector('.kino-hud, .dedicated-hud, .mp-hud');
    if (hud) hud.hidden = cvars.get('cl_drawhud') === 0;
    root.classList.toggle('hud-hidden', cvars.get('cl_drawhud') === 0);
    for (const cross of parent.querySelectorAll('.kino-crosshair, .dedicated-reticle, .fps-crosshair')) cross.style.visibility = cvars.get('cl_crosshair') === 0 ? 'hidden' : '';
    applyCrosshair(doc);
    noteZombieEyeCvars(cvars.get('cl_zombie_eyeglow'), cvars.get('cl_zombie_eyeglow_color'), cvars.get('cl_zombie_eyeglow_trail'));
    noteFeelCvars(cvars.values(), { pointer: !!input?.pointerMode });
    const gate = currentGate();
    cvars.setGate(gate);
    const values = cvars.values();
    const cheats = cvars.cheats();
    const server = serverOpen(gate);
    if (!cheats) {
      values.sv_grenade_trajectory = 0; values.cl_grenadepreview = 0; values.r_drawclipbrushes = 0; values.cl_draw_clipbrushes = 0;
      values.mat_fullbright = 0; values.mat_wireframe = 0; values.sv_infinite_ammo = 0; values.sv_showimpacts = 0; values.host_timescale = 1;
    }
    adapter?.applyConsole?.(values, { cheats, server });
    adapter?.setPlayerColor?.(values.cl_playercolor || values.cl_color || '');
    controller?.setTimescale?.(cheats && !gate.publicMatch ? values.host_timescale : 1);
    controller?.setViewPolicy?.(adapter?.viewPolicy?.() ?? { mode: 'allow' });
    controller?.setThirdPersonAllowed?.(gate.thirdPersonAllowed);
    controller?.setShoulder?.(values.cl_thirdperson_shoulder === 1 ? -1 : 1);
    if (!gate.thirdPersonAllowed) controller?.setThirdPerson?.(false);
    const tint = HUD_COLORS[values.cl_hud_color] ?? '';
    root.style.setProperty('--hud-accent', tint || '#9dffb0');
    root.classList.toggle('hud-death-only', values.cl_draw_only_deathnotices === 1);
  };
  let lastPlayers = [];
  const storage = globalThis.localStorage;
  function applyShared(text) {
    const saved = loadCrosshairState(storage);
    const plan = planCrosshairImport(styleFromCvarBag(cvars.values()), saved.profiles, text);
    if (!plan?.code && !plan?.style) return '';
    writeCrosshairExtras(storage, { profiles: plan.profiles, undo: plan.undo });
    cvars.replace(cvarBagFromStyle(plan.style));
    if (plan.shown != null) cvars.replace({ cl_crosshair: plan.shown });
    const legacy = plan.style.style === 4 ? builtinShape(plan.style.shape).id : 'classic';
    writeCrosshair(storage, legacy);
    applyCrosshair(doc);
    if (plan.code) publishStoredCrosshair(storage, { immediate: true });
    return plan.code || 'updated';
  }
  function applyCrosshairEffect(effect) {
    if (effect.type === 'crosshair_export') {
      const code = encodeCrosshair(styleFromCvarBag(cvars.values()), loadCrosshairState(storage).profiles);
      return { text: code || 'Could not encode that crosshair.' };
    }
    if (effect.type === 'crosshair_undo') {
      const undo = loadCrosshairState(storage).undo;
      if (!undo) return { text: 'Nothing to undo.' };
      return { text: applyShared(undo) ? 'Restored the previous crosshair.' : 'Could not restore that crosshair.' };
    }
    if (effect.type === 'crosshair_import') {
      const applied = applyShared(effect.text);
      return { text: applied ? 'Imported the crosshair. crosshair_undo puts the previous one back.' : 'Could not read that crosshair. Paste a CX1- code or cl_crosshair commands.' };
    }
    const player = findCrosshairPlayer(lastPlayers, effect.query);
    if (!player) return { text: 'No player matches that name or #id.' };
    if (player.bot) return { text: 'Bots have no crosshair code.' };
    const code = remoteCrosshair(player.id) || acceptCrosshairCode(player.crosshair) || '';
    if (!code) return { text: 'That player has no crosshair code.' };
    return { text: applyShared(code) ? `Copied ${player.name || 'their'} crosshair. crosshair_undo puts yours back.` : 'Could not copy that crosshair.' };
  }
  {
    const choice = readCrosshair(storage);
    const saved = loadCrosshairState(storage);
    if (choice.id !== 'classic' && saved.style.style === 0 && !saved.style.shape) {
      const index = builtinShapeIndex(choice.id);
      if (index) {
        const style = normalizeStyle({ ...saved.style, style: 4, shape: index });
        saveCrosshairState(storage, style, saved.profiles, saved.undo);
        cvars.replace(cvarBagFromStyle(style));
      }
    }
  }
  cvars.subscribe(() => { apply(); publishStoredCrosshair(storage); });
  apply();
  publishStoredCrosshair(storage, { immediate: true });
  const net = matchNet();
  for (const player of net?.players || []) if (player.crosshair) noteRemoteCrosshair(player.id, player.crosshair);
  const offRelay = net?.onRelay?.(msg => { if (msg?.kind === 'player_info') noteRemoteCrosshair(msg.from, msg.data?.crosshair); }) ?? null;
  let seenCrosshair = crosshairRevision(), cachedCrosshair = null, cachedCrosshairRev = -1, nadeSig = '';
  let cachedLook = null, cachedLookRev = -1, cachedLookWeapon = undefined;
  const crosshairLook = () => {
    const rev = crosshairRevision();
    if (!cachedCrosshair || rev !== cachedCrosshairRev) {
      cachedCrosshairRev = rev;
      cachedCrosshair = loadCrosshairState(storage);
    }
    return cachedCrosshair;
  };
  const lookForWeapon = weapon => {
    const rev = crosshairRevision();
    if (cachedLook && cachedLookRev === rev && cachedLookWeapon === weapon) return cachedLook;
    const saved = crosshairLook();
    cachedLookRev = rev; cachedLookWeapon = weapon;
    cachedLook = styleForWeapon(saved.style, saved.profiles, weapon);
    return cachedLook;
  };
  let viewW = 0, viewH = 0;
  const measureView = () => {
    const box = canvas?.getBoundingClientRect?.();
    viewW = box?.width || viewW; viewH = box?.height || viewH;
  };
  measureView();
  const viewObserver = typeof ResizeObserver === 'function' && canvas ? new ResizeObserver(() => measureView()) : null;
  viewObserver?.observe(canvas);
  const wheel = keyboard ? mountEmoteWheel(root, { play: id => adapter?.playEmote?.(id), slots: () => readEmoteWheel(globalThis.localStorage) }) : null;
  const setBlocking = (next, releasePointer = true) => {
    blocking = next;
    if (input) input.lookSuppressed = next;
    if (next && releasePointer) { try { if (doc.pointerLockElement) doc.exitPointerLock(); } catch {} }
  };
  const consoleUi = keyboard ? mountDevConsole(root, cvars, { onOpen: open => { setBlocking(open || !!wheel?.open || menuOpen, !(menuOpen && cursorFree)); if (!open && !menuOpen) capture?.(); } }) : null;
  if (keyboard) doc.documentElement.dataset.emoteOwner = 'shell';
  const win = doc.defaultView;
  let holding = false, holdAt = 0, holdTimer = null;
  let menuOpen = false, menuPage = 0, cursorFree = false;
  const edges = {};
  const menu = mountHoldMenu(root, { onPage: delta => { menuPage += delta; paintMenu(); } });
  const menuModel = () => contextMenuModel({
    values: cvars.values(), gate: currentGate(), players: adapter?.hudSnapshot?.()?.players ?? [],
    thirdPerson: !!controller?.thirdPerson, viewAllowed: controller?.viewAllowsThirdPerson?.() !== false, slots: readEmoteWheel(globalThis.localStorage), page: menuPage,
    keyLabel: menuKeyLabel(menuKeyCodes(input?.bindings)[0]),
  });
  const paintMenu = () => { const model = menuModel(); menuPage = model.page; menu.update(model); };
  const anyHeld = () => held.key || held.mouse || held.pad || held.wii || held.command;
  const openMenu = () => {
    if (menuOpen || getChatOpen() || consoleUi?.open || wheel?.open) return;
    menuPage = 0;
    const model = menuModel();
    menuPage = model.page;
    menuOpen = true;
    menu.show(model);
    const pointer = held.key || held.mouse || held.command || !(held.pad || held.wii);
    cursorFree = pointer && !input?.pointerMode;
    setBlocking(true, cursorFree);
  };
  const closeMenu = pick => {
    if (!menuOpen) return;
    const item = pick ? menu.hoveredItem() : null;
    menuOpen = false;
    menu.hide();
    setBlocking(!!consoleUi?.open || !!wheel?.open, false);
    if (cursorFree) capture?.();
    cursorFree = false;
    if (item) applyContextItem(item, { exec: line => cvars.exec(line), emote: id => adapter?.playEmote?.(id) });
  };
  const syncMenu = () => { if (anyHeld()) openMenu(); else closeMenu(true); };
  const dismissMenu = () => {
    held.key = held.mouse = held.pad = held.wii = held.command = false;
    input?.setCommand?.('menu', false);
    closeMenu(false);
  };
  const edge = (name, down) => { const fired = !!down && !edges[name]; edges[name] = !!down; return fired; };
  const currentPad = () => {
    if (typeof input?.ownPad === 'function') return input.ownPad() || null;
    return [...(globalThis.navigator?.getGamepads?.() ?? [])].find(pad => pad?.connected && pad.mapping === 'standard') ?? null;
  };
  const wiiFresh = () => {
    const wii = input?.wiimote?.state;
    if (!wii?.connected || !wii.buttons) return null;
    if (Number.isFinite(wii.at) && performance.now() - wii.at > 250) return null;
    return wii;
  };
  const pollMenu = () => {
    const live = !!(input?.active || input?.locked || input?.pointerMode || menuOpen);
    if (!live) {
      if (held.pad || held.wii) { held.pad = false; held.wii = false; syncMenu(); }
    } else {
      const pad = currentPad(), wii = wiiFresh();
      const padDown = padMenuHeld(pad), wiiDown = !!wii?.buttons?.home;
      if (padDown !== held.pad || wiiDown !== held.wii) { held.pad = padDown; held.wii = wiiDown; syncMenu(); }
      if (menuOpen && !cursorFree) {
        const stickX = pad?.axes?.[2] || wii?.nunchuk?.stick?.[0] || 0;
        const stickY = pad?.axes?.[3] || (wii?.nunchuk ? -wii.nunchuk.stick[1] : 0);
        if (Math.hypot(stickX, stickY) > 0.55) menu.aim(stickX * 80, stickY * 80);
        if (edge('up', !!(pad?.buttons?.[12]?.pressed || wii?.buttons?.up))) menu.move(-1);
        if (edge('down', !!(pad?.buttons?.[13]?.pressed || wii?.buttons?.down))) menu.move(1);
        if (edge('page-', !!(pad?.buttons?.[4]?.pressed || wii?.buttons?.left))) { menuPage -= 1; paintMenu(); }
        if (edge('page+', !!(pad?.buttons?.[5]?.pressed || wii?.buttons?.right))) { menuPage += 1; paintMenu(); }
      }
    }
    if (held.command && !menuOpen && !consoleUi?.open && !getChatOpen()) openMenu();
  };
  const onMenuKey = event => {
    if (!keyboard) return;
    const typing = !!event.target?.closest?.('input,textarea,[contenteditable=true]');
    if (event.type === 'keydown' && menuOpen && !event.repeat) {
      if (event.code === 'Escape') { event.preventDefault(); event.stopPropagation(); dismissMenu(); return; }
      if (!typing && (event.code === 'ArrowUp' || event.code === 'ArrowLeft')) { event.preventDefault(); event.stopPropagation(); menu.move(-1); return; }
      if (!typing && (event.code === 'ArrowDown' || event.code === 'ArrowRight')) { event.preventDefault(); event.stopPropagation(); menu.move(1); return; }
    }
    if (!menuKeyCodes(input?.bindings).includes(event.code)) return;
    if (event.type === 'keyup') {
      if (!held.key) return;
      event.preventDefault(); event.stopPropagation();
      held.key = false; syncMenu();
      return;
    }
    if (event.repeat || typing || getChatOpen() || consoleUi?.open) return;
    event.preventDefault(); event.stopPropagation();
    if (held.key) return;
    held.key = true; syncMenu();
  };
  const onMenuMouse = event => {
    if (!keyboard || event.button !== 1) return;
    if (event.type === 'mousedown') {
      if (getChatOpen() || consoleUi?.open || !(input?.locked || input?.pointerMode || menuOpen)) return;
      event.preventDefault(); event.stopPropagation();
      held.mouse = true; syncMenu();
      return;
    }
    if (!held.mouse) return;
    event.preventDefault();
    held.mouse = false; syncMenu();
  };
  const onMenuBlur = () => { if (menuOpen) dismissMenu(); };
  const onMenuAux = event => {
    if (event.button === 1 && (menuOpen || input?.locked || input?.pointerMode)) { event.preventDefault(); event.stopPropagation(); }
  };
  refreshAdminStaff().then(() => { if (root.isConnected) { apply(); if (menuOpen) paintMenu(); } });
  const showHeldWheel = () => {
    holdTimer = null;
    if (!holding || getChatOpen() || consoleUi?.open || wheel?.open || menuOpen) return;
    wheel?.show();
    // Keep pointer lock while the radial menu is up. Releasing it fires the
    // match's normal pause path, making a held emote key open the ESC menu.
    setBlocking(true, false);
  };
  const onKey = event => {
    if (!keyboard || getChatOpen() || consoleUi?.open || menuOpen) return;
    if (event.target?.closest?.('input,textarea,[contenteditable=true]')) return;
    if (event.code !== 'KeyB' || menuKeyCodes(input?.bindings).includes('KeyB')) return;
    event.preventDefault(); event.stopPropagation();
    if (event.type === 'keydown' && !event.repeat && !holding) {
      holding = true; holdAt = performance.now(); aim = { x: 0, y: 0 };
      holdTimer = win?.setTimeout(showHeldWheel, 220);
    }
  };
  const onUp = event => {
    if (!keyboard || event.code !== 'KeyB' || !holding) return;
    event.preventDefault(); event.stopPropagation();
    holding = false; if (holdTimer !== null) { win?.clearTimeout(holdTimer); holdTimer = null; }
    const long = performance.now() - holdAt > 220;
    if (long && wheel?.open) wheel.choose();
    else if (!long) { const slots = readEmoteWheel(globalThis.localStorage); adapter?.playEmote?.(slots[0]); }
    wheel?.hide();
    if (menuOpen) setBlocking(true, false);
    else setBlocking(!!consoleUi?.open);
  };
  const onMove = event => {
    if (!holding) return;
    aim.x += event.movementX || 0; aim.y += event.movementY || 0;
    if (!wheel?.open && performance.now() - holdAt > 220) showHeldWheel();
    wheel?.aim(aim.x, aim.y);
  };
  win?.addEventListener('keydown', onKey, true);
  win?.addEventListener('keyup', onUp, true);
  win?.addEventListener('mousemove', onMove, true);
  win?.addEventListener('keydown', onMenuKey, true);
  win?.addEventListener('keyup', onMenuKey, true);
  win?.addEventListener('mousedown', onMenuMouse, true);
  win?.addEventListener('mouseup', onMenuMouse, true);
  win?.addEventListener('blur', onMenuBlur);
  win?.addEventListener('auxclick', onMenuAux, true);
  return {
    get blocking() { return blocking || menuOpen || !!consoleUi?.open || !!wheel?.open; },
    get menuOpen() { return menuOpen; },
    frame(playerFrame) {
      pollMenu();
      apply();
      const snap = adapter?.hudSnapshot?.() ?? { players: [], feed: [] };
      if (!(viewW > 0) || !(viewH > 0)) measureView();
      markers.render(playerFrame?.camera, snap.players, { enabled: cvars.get('cl_drawnames') !== 0, width: viewW, height: viewH });
      renderKillFeed(feed, snap.feed, snap.players);
      const saved = crosshairLook();
      if (crosshairRevision() !== seenCrosshair) {
        seenCrosshair = crosshairRevision();
        cvars.replace(cvarBagFromStyle(saved.style));
      }
      const values = cvars.values();
      const weapon = snap.players?.find(player => player.you)?.weapon || '';
      const look = lookForWeapon(weapon);
      for (const player of snap.players || []) {
        if (player.you || player.bot) player.crosshair = '';
        else player.crosshair = remoteCrosshair(player.id) || acceptCrosshairCode(player.crosshair) || '';
      }
      lastPlayers = snap.players || [];
      const crisp = (globalThis.devicePixelRatio ?? 1) < 0.85 || !!input?.pointerMode || !!globalThis.matchMedia?.('(pointer: coarse)')?.matches;
      const friendly = look.friendly === 1 && friendUnderCrosshair(playerFrame?.camera, snap.players);
      syncCrosshairs(parent, {
        style: saved.style, profiles: saved.profiles, weapon,
        ads: !!(playerFrame?.viewmodel?.command?.ads || (playerFrame?.camera?.adsBlend ?? 0) > 0.5),
        firing: false, shot: !!playerFrame?.viewmodel?.state?.fireAccepted, friendly, crisp, enabled: values.cl_crosshair !== 0,
      });
      board.render(scoreboardEmblems(snap), cvars.get('cl_showscores') === 1);
      const voiceOn = cvars.get('voice_enable') === 1;
      voice.step({
        net, snapshot: snap, camera: playerFrame?.camera,
        talking: voiceOn && !!input?.held?.('voicerecord') && !getChatOpen(),
        enabled: voiceOn, scale: cvars.get('voice_scale'), range: cvars.get('voice_proximity_range'), squelch: cvars.get('voice_squelch') === 1,
      });
      board.guide?.({ pad: currentPad(), wii: wiiFresh(), suspended: menuOpen });
      const show = cvars.get('cl_showpos') === 1;
      showpos.hidden = !show; if (show) showpos.textContent = formatPos(playerFrame);
      frames++;
      const now = performance.now();
      if (now - fpsAt >= 500) { shownFps = Math.round(frames * 1000 / (now - fpsAt)); frames = 0; fpsAt = now; }
      fps.hidden = cvars.get('cl_showfps') !== 1; if (!fps.hidden) fps.textContent = `${shownFps} FPS  fov ${cvars.get('fov')}  sens ${cvars.get('sensitivity')}`;
      const graphOn = cvars.get('net_graph') > 0;
      graph.hidden = !graphOn;
      if (graphOn) graph.textContent = `${shownFps} fps\n${(playerFrame?.droppedSeconds ?? 0).toFixed(2)} dropped\nnet local`;
      const lowQuality = (globalThis.devicePixelRatio ?? 1) < 0.85 || !!input?.pointerMode || globalThis.matchMedia?.('(pointer: coarse)')?.matches;
      const marks = layoutGrenadeIndicators({ camera: playerFrame?.camera, grenades: adapter?.liveGrenades?.() ?? [], width: viewW || 1280, height: viewH || 720, lowQuality });
      if (!marks.length) { if (nadeSig) { nadeSig = ''; nades.replaceChildren(); } }
      else {
        let sig = '';
        for (const mark of marks) sig += `${mark.x.toFixed(1)},${mark.y.toFixed(1)},${mark.size},${mark.alpha.toFixed(2)},${mark.angle.toFixed(2)};`;
        if (sig !== nadeSig) {
          nadeSig = sig;
          nades.replaceChildren(...marks.map(mark => {
            const node = doc.createElement('div');
            node.className = 'grenade-mark';
            node.style.left = `${mark.x}px`; node.style.top = `${mark.y}px`; node.style.opacity = String(mark.alpha); node.style.width = `${mark.size}px`; node.style.height = `${mark.size}px`;
            node.innerHTML = `${GRENADE_ICON}<i style="transform:rotate(${mark.angle}rad)"></i>`;
            return node;
          }));
        }
      }
    },
    fpsMax() { return cvars.get('fps_max'); },
    dispose() {
      if (holdTimer !== null) win?.clearTimeout(holdTimer);
      win?.removeEventListener('keydown', onKey, true);
      win?.removeEventListener('keyup', onUp, true);
      win?.removeEventListener('mousemove', onMove, true);
      win?.removeEventListener('keydown', onMenuKey, true);
      win?.removeEventListener('keyup', onMenuKey, true);
      win?.removeEventListener('mousedown', onMenuMouse, true);
      win?.removeEventListener('mouseup', onMenuMouse, true);
      win?.removeEventListener('blur', onMenuBlur);
      win?.removeEventListener('auxclick', onMenuAux, true);
      viewObserver?.disconnect();
      if (doc.documentElement.dataset.emoteOwner === 'shell') delete doc.documentElement.dataset.emoteOwner;
      if (input) input.lookSuppressed = false;
      offRelay?.(); voice.dispose(); markers.dispose(); board.dispose(); wheel?.dispose(); menu.dispose(); consoleUi?.dispose(); root.remove();
    },
  };
}
