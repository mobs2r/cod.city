// Local share code goes out only when it changes. Remote codes stay in a map
// the scoreboard reads. Bots never get an entry.
import { acceptCrosshairCode, encodeCrosshair, loadCrosshairState } from './crosshair-style.mjs';

const remotes = new Map();
let sender = null, sent = '', pending = '', timer = 0;

export function noteRemoteCrosshair(id, code) {
  if (typeof id !== 'string' || !id || id.startsWith('bot')) return false;
  const accepted = acceptCrosshairCode(code);
  if (!accepted) return false;
  if (remotes.get(id) === accepted) return false;
  remotes.set(id, accepted);
  return true;
}

export function remoteCrosshair(id) {
  return remotes.get(id) || '';
}

export function resetRemoteCrosshairs() {
  remotes.clear();
}

function flushPending() {
  timer = 0;
  if (!pending || pending === sent || !sender) return;
  const code = pending;
  if (sender(code) === false) return;
  pending = '';
  sent = code;
}

export function attachCrosshairPublisher(send) {
  sender = typeof send === 'function' ? send : null;
  if (sender && pending) flushPending();
}

export function publishLocalCrosshair(code, { immediate = false } = {}) {
  const accepted = acceptCrosshairCode(code);
  if (!accepted || (accepted === sent && !pending)) return;
  pending = accepted;
  if (immediate || !sent) {
    if (timer) clearTimeout(timer);
    flushPending();
    return;
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(flushPending, 250);
}

export function publishStoredCrosshair(storage, options) {
  const state = loadCrosshairState(storage);
  const code = encodeCrosshair(state.style, state.profiles);
  if (code) publishLocalCrosshair(code, options);
}
