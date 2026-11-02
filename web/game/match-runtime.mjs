import { FPSInput } from './fps-input.mjs';
import { FPSController } from './fps-controller.mjs';
import { MultiplayerRules, PLAYLISTS } from './session.mjs';
import { mountMatchChat } from './match-chat.mjs';
import { mountMatchShell } from './match-shell.mjs';
import { matchNet } from './match-net.mjs';
import { cityWordmark } from '../brand.mjs';
import { wiiDevices, WiiCaptureInput } from './wii-devices.mjs';

const REQUIREMENTS = ['originalWorldRendered', 'materialsBound', 'animatedViewmodel', 'playerCollision', 'combatLoop', 'originalActorsRendered'];
// Only these gates may be deferred by a labelled stage preview. World,
// materials, viewmodel, collision, the runtime and movement are never waived,
// and a preview never changes the slice's gameplayReady flag.
const PREVIEW_DEFERRABLE = new Set(['combatLoop', 'originalActorsRendered', 'verifiedPlayableMap']);
export function launchAvailability(config, { slices = [], adapter = null, preview = false } = {}) {
  const slice = slices.find(entry => entry.mode === config.mode && entry.mapId === config.mapId && entry.discId === config.source);
  const missing = REQUIREMENTS.filter(key => adapter?.capabilities?.[key] !== true);
  if (!slice?.readiness?.gameplayReady) missing.push('verifiedPlayableMap');
  if (!adapter || !['initialize', 'step', 'render', 'dispose'].every(name => typeof adapter[name] === 'function')) missing.push('gameRuntime');
  if (!adapter?.movement || !['step', 'getState'].every(name => typeof adapter.movement[name] === 'function')) missing.push('movementRuntime');
  if (config.players > 1 && adapter?.capabilities?.networked !== true) missing.push('networkedSession');
  if (config.mode === 'multiplayer' && !adapter?.capabilities?.playlists?.includes(config.playlist)) missing.push('playlistRuntime');
  if (config.mode === 'coop' && adapter?.capabilities?.campaignTriggers !== true) missing.push('cooperativeMission');
  if (!missing.length) return { available: true, missing, slice, preview: false };
  const deferred = new Set(adapter?.previewStage?.deferred ?? []);
  const previewable = preview === true && typeof adapter?.previewStage?.id === 'string' && !!slice && missing.every(key => PREVIEW_DEFERRABLE.has(key) && deferred.has(key));
  return { available: previewable, missing, slice, preview: previewable, stage: previewable ? adapter.previewStage : null };
}

// One match boundary for every channel. Asset inspectors / constructor probes
// / procedural game.mjs are deliberately not adapters and cannot launch here.
export async function launchMatch(config, { slices = [], adapter = null, canvas, preview = false, test = {}, onResult = () => null, onPause = () => {}, onCaptureError = () => {}, onRuntimeError = error => console.error(error) } = {}) {
  const availability = launchAvailability(config, { slices, adapter, preview });
  if (!availability.available) throw new Error('This match is not available in this build. Original map rendering, animated actors and the combat loop still need integration.');
  if (!canvas?.ownerDocument || !canvas.isConnected) throw new Error('A connected game canvas is required.');
  if (config.mode === 'multiplayer' && !PLAYLISTS.some(entry => entry.id === config.playlist)) throw new Error('Unknown playlist.');
  const input = new FPSInput(), wiiCapture = new WiiCaptureInput(); let controls, controller, frame, chat, shell, disposed = false, previousTime = null;
  const watermark = canvas.parentElement ? canvas.ownerDocument.createElement('div') : null;
  if (watermark) { watermark.className = 'match-watermark'; watermark.innerHTML = cityWordmark(); (canvas.ownerDocument.body ?? canvas.parentElement).append(watermark); }
  const dispose=()=>{if(disposed)return;disposed=true;cancelAnimationFrame(frame);shell?.dispose();chat?.dispose();watermark?.remove();try{controls?.dispose();}finally{try{controller?.dispose();}finally{adapter.dispose();}}};
  try {
    // Test options (e.g. unlimited points) only reach a preview launch.
    const initial = await adapter.initialize(config, availability.slice, { canvas, preview: availability.preview, test: availability.preview ? test : {}, onResult });
    if (disposed) throw new Error('Match cancelled.');
    controller = new FPSController({ ...initial.controllerSettings, movement: adapter.movement });
    const rules = config.mode === 'multiplayer' ? new MultiplayerRules(config.playlist, initial.players, { initialInfected: initial.initialInfected }) : null;
    controls = adapter.freePointer ? { capture: () => canvas.focus(), dispose() {} } : input.attach(canvas, { onCaptureError, unlockedFallback: true, onLockChange: locked => { input.active = locked; if (chat?.open || shell?.menuOpen) return; adapter.setCaptured?.(locked); if (!locked) onPause(); } });
    // Adapters wire input options (Wii Remote over WebHID, DolphinBar pointer
    // mode, pointer aim geometry) without owning the input object.
    adapter.attachInput?.(input);
    shell = canvas.parentElement ? mountMatchShell({ parent: canvas.parentElement, canvas, input, controller, adapter, capture: () => controls.capture(), getChatOpen: () => !!chat?.open }) : null;
    chat = canvas.parentElement ? mountMatchChat({ parent: canvas.parentElement, canvas, net: matchNet(), input, capture: () => controls.capture(), freePointer: adapter.freePointer }) : { open: false, update() {}, dispose() {} };
    const recapture = () => controls.capture(); canvas.addEventListener('codcity:recapture', recapture);
    const previousDispose = controls.dispose.bind(controls); controls.dispose = () => { canvas.removeEventListener('codcity:recapture', recapture); previousDispose(); };
    const draw = now => {
      if (disposed) return;
      try {
      const cap = shell?.fpsMax?.() ?? 0;
      if (cap >= 30 && previousTime !== null && (now - previousTime) / 1000 < 1 / Math.min(300, cap)) { frame = requestAnimationFrame(draw); return; }
      const dt = previousTime === null ? 0 : Math.min(.05, Math.max(0, (now - previousTime) / 1000)); previousTime = now;
      if (!input.wiimote) { const remote = wiiDevices.primary(now); if (remote) input.setWiimote(remote); }
      // IR aiming does not require a mouse pointer lock. A resumes; Plus
      // pauses below. Home holds the context menu. Never resume on a held
      // menu button or in a hidden tab.
      const focused = !canvas.ownerDocument.hidden && canvas.ownerDocument.hasFocus();
      const resume = wiiCapture.sample(input.wiimote?.state, { active: input.active, focused, now });
      const blocked = chat.open || !!shell?.blocking;
      if (resume && !blocked && !adapter.freePointer) { input.clear(); input.active = true; adapter.setCaptured?.(true); }
      const pad = [...(navigator.getGamepads?.() ?? [])].find(pad => pad?.connected && pad.mapping === 'standard');
      let command = blocked || resume ? { active: true, resetSerial: input.resetSerial, moveX: 0, moveY: 0, pressed: {} } : input.sample(dt, pad);
      if (command.pressed?.pause && !adapter.freePointer) {
        input.active = false; input.clear(); adapter.setCaptured?.(false);
        if (canvas.ownerDocument.pointerLockElement === canvas) canvas.ownerDocument.exitPointerLock();
        onPause(); command = input.sample(dt);
      }
      if(command.pressed?.flashlight)adapter.toggleFlashlight?.();
      const wii = input.wiimote?.state, status = canvas.parentElement?.querySelector('[data-wii-status]');
      if (wii?.connected && status) {
        const text = wii.motionPlus ? wii.gyro?.calibrated ? 'MotionPlus ready · 1 sprint · 2 recalibrate' : 'MotionPlus · hold still to calibrate' : 'Wii Remote · 1 sprint · hold C to dive while sprinting';
        if (status.textContent !== text) status.textContent = text;
      }
      const playerFrame=controller.advance(command,dt);
      if (input.active || adapter.freePointer || chat.open || shell?.menuOpen) { adapter.step(command, dt, rules, playerFrame); if (config.playlist !== 'director' && !adapter.ownsMatchClock) rules?.tick(dt); }
      adapter.render(playerFrame); shell?.frame(playerFrame); chat.update(); frame = requestAnimationFrame(draw);
      } catch(error) {dispose();onRuntimeError(error);}
    };
    frame = requestAnimationFrame(draw);
    return { config, rules, preview: availability.preview, stage: availability.stage, capture: () => controls.capture(),
      applyChaos: effect => adapter.applyChaos?.(effect),
      dispose };
  } catch (error) { dispose();throw error; }
}
