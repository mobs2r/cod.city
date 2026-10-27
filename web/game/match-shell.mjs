import { createClientCvars } from './client-cvars.mjs';
import { noteFeelCvars } from './feel-settings.mjs';
import { mountDevConsole } from './dev-console.mjs';
import { mountScoreboard } from './scoreboard.mjs';
import { mountTeammateMarkers } from './teammate-markers.mjs';
import { mountEmoteWheel, readEmoteWheel } from './emote-wheel.mjs';
import { renderKillFeed } from './kill-feed.mjs';
import { applyCrosshair } from '../crosshairs.mjs';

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
  const doc = parent.ownerDocument, cvars = createClientCvars(globalThis.localStorage);
  const root = doc.createElement('div'); root.className = 'hud-shell'; parent.append(root);
  if (!doc.querySelector('link[data-hud-shell]')) {
    const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./hud-shell.css', import.meta.url).href; link.dataset.hudShell = ''; doc.head.append(link);
  }
  const markers = mountTeammateMarkers(root);
  const feed = doc.createElement('div'); feed.className = 'hud-killfeed'; feed.hidden = true; root.append(feed);
  const board = mountScoreboard(root);
  const showpos = doc.createElement('pre'); showpos.className = 'cl-showpos'; showpos.hidden = true; root.append(showpos);
  const fps = doc.createElement('div'); fps.className = 'cl-showfps'; fps.hidden = true; root.append(fps);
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
    },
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
