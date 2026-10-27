import { createClientCvars } from './client-cvars.mjs';
import { noteFeelCvars } from './feel-settings.mjs';
import { mountDevConsole } from './dev-console.mjs';
import { mountScoreboard } from './scoreboard.mjs';
import { mountTeammateMarkers } from './teammate-markers.mjs';
import { mountEmoteWheel, readEmoteWheel } from './emote-wheel.mjs';
import { renderKillFeed } from './kill-feed.mjs';
import { applyCrosshair } from '../crosshairs.mjs';
import { layoutGrenadeIndicators } from './grenade-indicator.mjs';
import { cheatsOpen, serverOpen } from './console-commands.mjs';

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
  const cvars = createClientCvars(globalThis.localStorage, { onEffect(effect) {
    if (effect.type === 'bind') { input?.bind?.(effect.key, effect.action); return { text: `bound ${effect.key}` }; }
    if (effect.type === 'unbind') { input?.unbind?.(effect.action); return { text: `unbound ${effect.action}` }; }
    if (effect.type === 'hold') { input?.setCommand?.(effect.action, effect.down); return null; }
    if (effect.type === 'practice') {
      if (effect.name === 'thirdperson') controller?.setThirdPerson?.(true);
      if (effect.name === 'firstperson') controller?.setThirdPerson?.(false);
      const gate = adapter?.consoleGate?.() ?? { publicMatch: false, admin: false, host: true };
      return adapter?.practice?.(effect, { cheats: cheatsOpen(gate, cvars.values()), server: serverOpen(gate) }) ?? { text: effect.name };
    }
    if (effect.type === 'status') return { text: adapter?.statusLine?.() ?? 'Local session. Type players for a lobby.' };
    if (effect.type === 'ping') return { text: 'ping local' };
    if (effect.type === 'disconnect' || effect.type === 'retry') return { text: `${effect.type}: leave from the pause menu. The console does not drop a public match.` };
    return null;
  } });
  const root = doc.createElement('div'); root.className = 'hud-shell'; parent.append(root);
  if (!doc.querySelector('link[data-hud-shell]')) {
    const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./hud-shell.css', import.meta.url).href; link.dataset.hudShell = ''; doc.head.append(link);
  }
  const markers = mountTeammateMarkers(root);
  const feed = doc.createElement('div'); feed.className = 'hud-killfeed'; feed.hidden = true; root.append(feed);
  const board = mountScoreboard(root);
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
    for (const cross of parent.querySelectorAll('.kino-crosshair, .dedicated-reticle')) cross.style.visibility = cvars.get('cl_crosshair') === 0 ? 'hidden' : '';
    applyCrosshair(doc);
    noteFeelCvars(cvars.values(), { pointer: !!input?.pointerMode });
    const gate = adapter?.consoleGate?.() ?? { publicMatch: false, admin: false, host: true };
    cvars.setGate(gate);
    const values = cvars.values();
    const cheats = cvars.cheats();
    const server = serverOpen(gate);
    if (!cheats) {
      values.sv_grenade_trajectory = 0; values.cl_grenadepreview = 0; values.r_drawclipbrushes = 0; values.cl_draw_clipbrushes = 0;
      values.mat_fullbright = 0; values.mat_wireframe = 0; values.sv_infinite_ammo = 0; values.sv_showimpacts = 0; values.host_timescale = 1;
    }
    adapter?.applyConsole?.(values, { cheats, server });
    controller?.setTimescale?.(cheats && !gate.publicMatch ? values.host_timescale : 1);
    if (!cheats) controller?.setThirdPerson?.(false);
    const tint = HUD_COLORS[values.cl_hud_color] ?? '';
    root.style.setProperty('--hud-accent', tint || '#9dffb0');
    root.classList.toggle('hud-death-only', values.cl_draw_only_deathnotices === 1);
    const classic = values.cl_crosshairsize === 5 && values.cl_crosshairgap === 1 && values.cl_crosshairthickness === 1 && values.cl_crosshairdot === 0;
    for (const cross of parent.querySelectorAll('.kino-crosshair, .dedicated-reticle')) {
      if (classic) { cross.style.color = ''; cross.style.opacity = ''; cross.style.transform = ''; }
      else {
        cross.style.color = `rgb(${values.cl_crosshaircolor_r},${values.cl_crosshaircolor_g},${values.cl_crosshaircolor_b})`;
        cross.style.opacity = String(values.cl_crosshairalpha);
        cross.style.transform = `scale(${Math.max(0.4, values.cl_crosshairsize / 5)})`;
      }
    }
  };
  cvars.subscribe(apply); apply();
  const wheel = keyboard ? mountEmoteWheel(root, { play: id => adapter?.playEmote?.(id), slots: () => readEmoteWheel(globalThis.localStorage) }) : null;
  const setBlocking = (next, releasePointer = true) => {
    blocking = next;
    if (input) input.lookSuppressed = next;
    if (next && releasePointer) { try { if (doc.pointerLockElement) doc.exitPointerLock(); } catch {} }
  };
  const consoleUi = keyboard ? mountDevConsole(root, cvars, { onOpen: open => { setBlocking(open || !!wheel?.open); if (!open) capture?.(); } }) : null;
  if (keyboard) doc.documentElement.dataset.emoteOwner = 'shell';
  const win = doc.defaultView;
  let holding = false, holdAt = 0, holdTimer = null;
  const showHeldWheel = () => {
    holdTimer = null;
    if (!holding || getChatOpen() || consoleUi?.open || wheel?.open) return;
    wheel?.show();
    // Keep pointer lock while the radial menu is up. Releasing it fires the
    // match's normal pause path, making a held emote key open the ESC menu.
    setBlocking(true, false);
  };
  const onKey = event => {
    if (!keyboard || getChatOpen() || consoleUi?.open) return;
    if (event.target?.closest?.('input,textarea,[contenteditable=true]')) return;
    if (event.code !== 'KeyB') return;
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
    wheel?.hide(); setBlocking(!!consoleUi?.open);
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
  return {
    get blocking() { return blocking || !!consoleUi?.open || !!wheel?.open; },
    frame(playerFrame) {
      apply();
      const snap = adapter?.hudSnapshot?.() ?? { players: [], feed: [] };
      const box = canvas?.getBoundingClientRect?.();
      markers.render(playerFrame?.camera, snap.players, { enabled: cvars.get('cl_drawnames') !== 0, width: box?.width, height: box?.height });
      renderKillFeed(feed, snap.feed, snap.players);
      board.render(snap, cvars.get('cl_showscores') === 1);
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
      const marks = layoutGrenadeIndicators({ camera: playerFrame?.camera, grenades: adapter?.liveGrenades?.() ?? [], width: box?.width || 1280, height: box?.height || 720, lowQuality });
      nades.replaceChildren(...marks.map(mark => {
        const node = doc.createElement('div');
        node.className = 'grenade-mark';
        node.style.left = `${mark.x}px`; node.style.top = `${mark.y}px`; node.style.opacity = String(mark.alpha); node.style.width = `${mark.size}px`; node.style.height = `${mark.size}px`;
        node.innerHTML = `${GRENADE_ICON}<i style="transform:rotate(${mark.angle}rad)"></i>`;
        return node;
      }));
    },
    fpsMax() { return cvars.get('fps_max'); },
    dispose() {
      if (holdTimer !== null) win?.clearTimeout(holdTimer);
      win?.removeEventListener('keydown', onKey, true);
      win?.removeEventListener('keyup', onUp, true);
      win?.removeEventListener('mousemove', onMove, true);
      if (doc.documentElement.dataset.emoteOwner === 'shell') delete doc.documentElement.dataset.emoteOwner;
      if (input) input.lookSuppressed = false;
      markers.dispose(); board.dispose(); wheel?.dispose(); consoleUi?.dispose(); root.remove();
    },
  };
}
