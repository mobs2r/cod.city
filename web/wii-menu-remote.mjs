// Wii Remote pointer for the splash and every menu (DolphinBar mode 4, WebHID).
// Buttons already navigate through menu-gamepad.mjs (wiiMenuPad); this adds
// what a Wii Menu has on top: the IR pointer drives the hand cursor and hovers
// buttons with a rumble tick, A clicks where the hand is (hold A to drag
// channels, emblem layers and sliders), text fields open an on-screen keyboard
// (B deletes, − caps, + done) and Home closes every dialog, back to the
// channels. In a paused match Home leaves it; the match itself reads the
// remote while it is being played.
import { createPointerFilter } from './game/wii-pointer.mjs';
import { mountWiiKeyboard, isTextField } from './wii-keyboard.mjs';

// The IR camera sees the sensor bar across less than the full screen: a small
// overscan lets the hand reach every edge without pointing past the TV.
export const MENU_OVERSCAN = 1.2;
export function irToScreen(ir, width, height, overscan = MENU_OVERSCAN) {
  if (!ir || !Number.isFinite(ir.x) || !Number.isFinite(ir.y) || !(width > 0) || !(height > 0)) return null;
  const clamp = v => Math.max(-1, Math.min(1, v * overscan));
  return { x: (clamp(ir.x) + 1) / 2 * (width - 1), y: (clamp(ir.y) + 1) / 2 * (height - 1) };
}

const FOCUSABLE = 'button,a[href],input,select,textarea,summary,[tabindex]:not([tabindex="-1"])';

export function mountWiiMenuRemote({ document: doc = document, devices, entered = () => true, enabled = () => true, paused = () => null, pointer = null, rumble = true }) {
  const win = doc.defaultView, filter = createPointerFilter({ deadzone: .004, smoothing: .3 }), keyboard = mountWiiKeyboard({ document: doc });
  let frame = 0, timer = 0, disposed = false, driver = null, lastTime = 0, aDown = null, wasA = false, wasHome = false, hovered = null, screen = null, lastMove = null;
  const visible = node => node && !node.disabled && !node.closest('[inert],[hidden]') && node.getClientRects().length > 0;
  const fire = (target, type, at, buttons) => {
    if (!target) return;
    const init = { bubbles: true, cancelable: true, composed: true, clientX: at.x, clientY: at.y, screenX: at.x, screenY: at.y, button: 0, buttons, view: win };
    // pointerId 1 is the mouse pointer, so pages may setPointerCapture() on it.
    const Pointer = win.PointerEvent ?? win.MouseEvent;
    target.dispatchEvent(new Pointer('pointer' + type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    target.dispatchEvent(new win.MouseEvent('mouse' + type, init));
  };
  const under = at => doc.elementFromPoint(at.x, at.y);
  const useInput = () => { doc.body.classList.add('wii-input'); doc.body.classList.remove('keyboard-navigation'); };
  function hover(node) {
    const target = node?.closest?.(FOCUSABLE) ?? null;
    if (target === hovered) return;
    hovered?.classList.remove('wii-hover'); hovered = target && visible(target) ? target : null;
    if (!hovered) return;
    hovered.classList.add('wii-hover');
    // On-screen keys keep focus in the text field being typed into.
    if (!keyboard.contains(hovered) && !(keyboard.isOpen && hovered === keyboard.field)) hovered.focus({ preventScroll: true, focusVisible: true });
    if (rumble) driver?.rumble?.(18);
  }
  function setRange(input, at) {
    const r = input.getBoundingClientRect(), min = Number(input.min || 0), max = Number(input.max || 100), step = Number(input.step) || 1;
    const ratio = Math.max(0, Math.min(1, (at.x - r.left) / (r.width || 1)));
    const value = String(Math.round((min + ratio * (max - min)) / step) * step);
    if (input.value !== value) { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }
  }
  function move(at) {
    if (lastMove && Math.hypot(at.x - lastMove.x, at.y - lastMove.y) < .75) {
      // A still pointer re-hovers when the menu re-renders under it.
      if (!aDown && hovered && !hovered.isConnected) hover(under(at));
      return;
    }
    lastMove = at;
    pointer?.classList.remove('pointer-idle');
    const target = aDown?.target ?? under(at);
    fire(target ?? doc.body, 'move', at, aDown ? 1 : 0);
    if (aDown?.range) setRange(aDown.range, at);
    if (!aDown && entered()) hover(target);
  }
  function lost() {
    if (screen) { pointer?.classList.add('pointer-idle'); screen = null; lastMove = null; }
    if (hovered && !aDown) { hovered.classList.remove('wii-hover'); hovered = null; }
  }
  function pressA() {
    const target = screen ? under(screen) : null;
    if (!target || target === doc.body || target === doc.documentElement) return null;
    fire(target, 'down', screen, 1); pointer?.classList.add('is-pressing');
    const range = target.closest?.('input[type=range]');
    if (range) { range.focus({ preventScroll: true }); setRange(range, screen); }
    return { target, at: screen, range };
  }
  function releaseA() {
    const down = aDown; aDown = null; pointer?.classList.remove('is-pressing');
    if (!down) return;
    const at = screen ?? down.at, upTarget = under(at) ?? down.target;
    fire(down.target, 'up', at, 0);
    if (down.range) { down.range.dispatchEvent(new Event('change', { bubbles: true })); return; }
    // A browser click lands on the nearest element holding both press and release.
    let target = down.target;
    while (target && !target.contains(upTarget)) target = target.parentElement;
    if (!target?.isConnected) return;
    const field = target.closest?.('input,textarea') ?? target.closest?.('label')?.control;
    if (isTextField(field)) { keyboard.open(field); return; }
    const control = target.closest?.('label,button,a[href],input,select,summary') ?? target;
    if (control.matches?.('select')) {
      // A native list can't open without a mouse: A steps to the next option.
      const options = [...control.options].filter(o => !o.disabled), next = options[(options.indexOf(control.selectedOptions[0]) + 1) % options.length];
      if (next && next.value !== control.value) { control.value = next.value; control.dispatchEvent(new Event('change', { bubbles: true })); }
      return;
    }
    control.click();
  }
  function home(match) {
    if (keyboard.isOpen) { keyboard.close(); return; }
    if (match) { match.leave(); return; }
    // Close every open dialog, back to the channel grid (the Wii Menu button).
    for (const dialog of [...doc.querySelectorAll('dialog[open]')].reverse()) {
      if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    }
  }
  function step(now) {
    frame = timer = 0;
    if (disposed) return;
    const next = !doc.hidden && doc.hasFocus() ? devices.primary(now) : null;
    if (!next) { if (driver) { if (aDown) releaseA(); lost(); driver = null; } timer = win.setTimeout(() => step(win.performance.now()), 400); return; }
    driver = next; frame = win.requestAnimationFrame(step);
    const state = driver.state, buttons = state.buttons ?? {}, match = paused();
    // While the game (or the local-play join screen) owns the remote, buttons
    // still held when it hands back need a fresh press.
    if (!match && !enabled()) { if (aDown) releaseA(); lost(); wasA = !!buttons.a; wasHome = !!buttons.home; return; }
    const homeNow = !!buttons.home;
    if (homeNow && !wasHome) { useInput(); home(match); }
    wasHome = homeNow;
    if (match) { lost(); wasA = !!buttons.a; return; }
    if (keyboard.isOpen && (!keyboard.field?.isConnected || !visible(keyboard.field))) keyboard.close();
    const dt = Math.min(.05, Math.max(0, (now - lastTime) / 1000)) || 1 / 60; lastTime = now;
    const ir = state.ir ? filter.update(state.ir, dt) : null;
    if (!state.ir) filter.reset();
    const at = ir ? irToScreen(ir, win.innerWidth, win.innerHeight) : null;
    if (at) { if (!screen) useInput(); screen = at; move(at); } else lost();
    // A clicks or drags at the hand; without a pointer, menu-gamepad confirms.
    const a = !!buttons.a;
    // On the splash A always means Start (menu-gamepad), wherever the hand is.
    if (a && !wasA && screen && entered()) { useInput(); aDown = pressA(); }
    else if (!a && wasA) releaseA();
    wasA = a;
  }
  const wake = () => { if (disposed) return; win.cancelAnimationFrame(frame); win.clearTimeout(timer); frame = timer = 0; step(win.performance.now()); };
  // A real mouse or keyboard takes over the prompts again.
  const handOff = event => { if (event.isTrusted) doc.body.classList.remove('wii-input'); };
  const unsubscribe = devices.onChange?.(wake) ?? (() => {});
  win.addEventListener('focus', wake); doc.addEventListener('visibilitychange', wake);
  win.addEventListener('mousemove', handOff, true); win.addEventListener('keydown', handOff, true);
  wake();
  return {
    keyboard,
    // menu-gamepad leaves A to the hand while it points (or holds a press).
    get pointing() { return !!screen || !!aDown; },
    // B / + / − edit text while the on-screen keyboard is open.
    intercept(value) {
      if (!keyboard.isOpen) return false;
      if (value === 'back') keyboard.backspace();
      else if (value === 'start') keyboard.close();
      else if (value === 'select') keyboard.toggleCaps();
      else return false;
      return true;
    },
    dispose() {
      disposed = true; win.cancelAnimationFrame(frame); win.clearTimeout(timer); keyboard.close(); unsubscribe();
      win.removeEventListener('focus', wake); doc.removeEventListener('visibilitychange', wake);
      win.removeEventListener('mousemove', handOff, true); win.removeEventListener('keydown', handOff, true);
    },
  };
}
