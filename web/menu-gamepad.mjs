import { MenuPadInput } from './menu-pad-input.mjs';
import { wiiDevices, wiiMenuPad } from './game/wii-devices.mjs';

export function directionalTarget(items, origin, direction) {
  const [dx, dy] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[direction] ?? [0, 0];
  if (!dx && !dy) return null;
  let winner = null, best = Infinity;
  for (const item of items) {
    const x = item.x - origin.x, y = item.y - origin.y;
    const forward = x * dx + y * dy;
    if (forward < 2) continue;
    const cross = Math.abs(x * dy - y * dx);
    const score = Math.hypot(x, y) + cross * 2.5;
    if (score < best) { winner = item; best = score; }
  }
  return winner;
}

// wiiPointing: while the Wii Remote points at the screen its A clicks at the
// hand (wii-menu-remote.mjs), so A is left out here. intercept(value) lets the
// on-screen keyboard take B / + / − first.
export function mountMenuGamepad({ document: doc = document, entered, enter, enabled = () => true, wiiPointing = () => false, intercept = () => false }) {
  const win = doc.defaultView, input = new MenuPadInput(), wiiInput = new MenuPadInput();
  let timer = 0, frame = 0, disposed = false, lastPoll = -Infinity;
  const isAwake = () => !disposed && !doc.hidden && doc.hasFocus();
  const scope = () => [...doc.querySelectorAll('dialog[open]')].at(-1) ?? doc.querySelector('#game-shell');
  const visible = node => node && !node.disabled && !node.closest('[inert],[hidden]') && node.getClientRects().length > 0 && win.getComputedStyle(node).visibility !== 'hidden';
  const controls = root => [...root.querySelectorAll('button,a[href],input,select,[tabindex="0"]')].filter(visible);
  function key(node, value) {
    const event = new win.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true });
    node.dispatchEvent(event);
    return event.defaultPrevented;
  }
  function focus(node) {
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  }
  function move(root, direction) {
    const active = doc.activeElement;
    if (root.contains(active) && active.matches('[data-slot]')) {
      key(active, 'Arrow' + direction[0].toUpperCase() + direction.slice(1));
      if (doc.activeElement !== active) return;
    }
    // Widgets marked [data-pad-keys] (the emblem editor stage) take the d-pad as arrow keys;
    // if they handle the key, focus stays put instead of moving to the next control.
    if (root.contains(active) && active.matches('[data-pad-keys]') && key(active, 'Arrow' + direction[0].toUpperCase() + direction.slice(1))) return;
    if (root.contains(active) && ['left', 'right'].includes(direction)) {
      if (active.matches('select')) {
        const options = [...active.options].filter(option => !option.disabled && !option.parentElement.disabled);
        const next = Math.max(0, Math.min(options.length - 1, options.indexOf(active.selectedOptions[0]) + (direction === 'left' ? -1 : 1)));
        if (options[next] && options[next].value !== active.value) { active.value = options[next].value; active.dispatchEvent(new win.Event('change', { bubbles: true })); }
        return;
      }
      if (active.matches('input[type=range]')) {
        if (direction === 'left') active.stepDown(); else active.stepUp();
        active.dispatchEvent(new win.Event('input', { bubbles: true })); active.dispatchEvent(new win.Event('change', { bubbles: true })); return;
      }
      if (active.closest('.profile-tabs')) { key(active, direction === 'left' ? 'ArrowLeft' : 'ArrowRight'); return; }
    }
    const nodes = controls(root);
    if (!nodes.includes(active)) { focus(nodes.find(node => node.matches('[data-mode]')) ?? nodes[0]); return; }
    const center = node => { const r = node.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, node }; };
    focus(directionalTarget(nodes.filter(node => node !== active).map(center), center(active), direction)?.node);
  }
  function action(value) {
    doc.body.classList.add('gamepad-navigation');
    if (!entered()) { if (value === 'confirm' || value === 'start') enter(); return; }
    const root = scope(); if (!root || root.hasAttribute('inert')) return;
    const active = doc.activeElement;
    if (['left', 'right', 'up', 'down'].includes(value)) { move(root, value); return; }
    // Wiimote + (start) and − (select) press the menu's Stats and Social prompts when it has them.
    const prompt = value === 'start' ? root.querySelector('[data-pad-plus]') : value === 'select' ? root.querySelector('[data-pad-minus]') : null;
    if (prompt && visible(prompt)) { prompt.click(); return; }
    if (value === 'back') {
      if (root.matches('dialog')) {
        const cancel = new win.Event('cancel', { cancelable: true });
        if (root.dispatchEvent(cancel)) root.close();
      } else {
        const picked = root.querySelector('.is-picked-up');
        const channel = picked ?? (root.contains(active) && active.matches('[data-slot]') ? active : null);
        if (channel) key(channel, 'Escape');
      }
      return;
    }
    if (value === 'pickup') { if (root.contains(active) && active.matches('[data-mode]')) key(active, ' '); return; }
    if (value === 'previous-tab' || value === 'next-tab') {
      const tabs = [...root.querySelectorAll('.profile-tabs button')].filter(visible);
      const selected = tabs.findIndex(tab => tab.getAttribute('aria-pressed') === 'true');
      const next = tabs[(Math.max(0, selected) + (value === 'previous-tab' ? -1 : 1) + tabs.length) % tabs.length];
      if (next) { focus(next); next.click(); } return;
    }
    if (value === 'confirm' || value === 'start') {
      const node = root.contains(active) && visible(active) ? active : controls(root)[0];
      if (!node) return;
      focus(node);
      if (node.matches('[data-slot]') && key(node, 'Enter')) return;
      if (node.matches('button,input[type=checkbox],input[type=radio]')) node.click();
      // External links and auth providers keep their normal browser activation rules.
    }
  }
  function stop() { win.cancelAnimationFrame(frame); win.clearTimeout(timer); frame = timer = 0; input.reset(); wiiInput.reset(); }
  function poll(now) {
    frame = timer = 0;
    if (!isAwake()) { input.reset(); wiiInput.reset(); return; }
    let pad;
    try { pad = [...(win.navigator.getGamepads?.() ?? [])].find(pad => pad?.connected && pad.mapping === 'standard'); } catch {}
    const wii = wiiMenuPad(wiiDevices.primary(now)?.state, now);
    if (wii && entered() && wiiPointing()) wii.buttons[0] = { pressed: false, value: 0 };
    if (enabled() && now - lastPoll >= 1000 / 30) { lastPoll = now; [...new Set([...input.sample(pad, now), ...wiiInput.sample(wii, now)])].forEach(value => { if (!intercept(value)) action(value); }); }
    else if (!enabled()) { input.reset(); wiiInput.reset(); }
    if ((pad || wii || wiiDevices.drivers.size) && enabled()) frame = win.requestAnimationFrame(poll);
    else timer = win.setTimeout(() => poll(win.performance.now()), 500);
  }
  function wake() { stop(); lastPoll = -Infinity; if (isAwake()) poll(win.performance.now()); }
  win.addEventListener('focus', wake); win.addEventListener('blur', stop);
  win.addEventListener('gamepadconnected', wake); win.addEventListener('gamepaddisconnected', wake);
  doc.addEventListener('visibilitychange', wake);
  wiiDevices.restore().then(() => { if (!disposed) wake(); }).catch(() => {});
  wake();
  return { action, dispose() { disposed = true; stop(); win.removeEventListener('focus', wake); win.removeEventListener('blur', stop); win.removeEventListener('gamepadconnected', wake); win.removeEventListener('gamepaddisconnected', wake); doc.removeEventListener('visibilitychange', wake); } };
}
