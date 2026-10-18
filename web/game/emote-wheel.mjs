import { OPERATOR_EMOTES } from '../operator-emotes.mjs';

export const EMOTE_WHEEL_KEY = 'cod.city.emote-wheel.v1';
export const WHEEL_SLOTS = 8;

export function defaultEmoteWheel() {
  const ids = OPERATOR_EMOTES.map(emote => emote.id);
  while (ids.length < WHEEL_SLOTS) ids.push(ids[ids.length % OPERATOR_EMOTES.length]);
  return ids.slice(0, WHEEL_SLOTS);
}

export function normalizeEmoteWheel(value) {
  const known = new Set(OPERATOR_EMOTES.map(emote => emote.id));
  const picked = Array.isArray(value) ? value.filter(id => known.has(id)).slice(0, WHEEL_SLOTS) : [];
  const fallback = defaultEmoteWheel();
  while (picked.length < WHEEL_SLOTS) picked.push(fallback[picked.length]);
  return picked;
}

export function readEmoteWheel(storage) {
  try { return normalizeEmoteWheel(JSON.parse(storage?.getItem(EMOTE_WHEEL_KEY) ?? 'null')); }
  catch { return defaultEmoteWheel(); }
}

export function saveEmoteWheel(storage, value) {
  const wheel = normalizeEmoteWheel(value);
  storage?.setItem(EMOTE_WHEEL_KEY, JSON.stringify(wheel));
  return wheel;
}

export function wheelSlotFromAngle(dx, dy, slots = WHEEL_SLOTS) {
  if (![dx, dy].every(Number.isFinite) || dx * dx + dy * dy < 36) return 0;
  const turns = (Math.atan2(dx, -dy) / (Math.PI * 2) + 1) % 1;
  return Math.min(slots - 1, Math.floor(turns * slots));
}

export function mountEmoteWheel(parent, { play, slots = () => readEmoteWheel(globalThis.localStorage) } = {}) {
  const doc = parent.ownerDocument, root = doc.createElement('div');
  root.className = 'emote-wheel'; root.hidden = true; root.setAttribute('role', 'menu'); root.setAttribute('aria-label', 'Emote wheel');
  parent.append(root);
  let open = false, index = 0, ids = defaultEmoteWheel();
  function paint() {
    root.replaceChildren();
    ids.forEach((id, i) => {
      const emote = OPERATOR_EMOTES.find(item => item.id === id);
      const button = doc.createElement('button');
      button.type = 'button'; button.dataset.slot = String(i); button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', String(i === index));
      const turns = i / Math.max(1, ids.length);
      button.style.left = `${50 + Math.sin(turns * Math.PI * 2) * 34}%`;
      button.style.top = `${50 - Math.cos(turns * Math.PI * 2) * 34}%`;
      button.textContent = emote?.name ?? id;
      button.onpointerdown = event => { event.preventDefault(); event.stopPropagation(); index = i; paint(); };
      root.append(button);
    });
  }
  return {
    get open() { return open; },
    get index() { return index; },
    element: root,
    show() { ids = normalizeEmoteWheel(slots()); open = true; root.hidden = false; paint(); },
    hide() { open = false; root.hidden = true; },
    aim(dx, dy) { if (!open) return; const next = wheelSlotFromAngle(dx, dy, ids.length); if (next !== index) { index = next; paint(); } },
    choose(next = index) {
      index = Math.max(0, Math.min(ids.length - 1, next));
      const id = ids[index];
      this.hide();
      return play?.(id) ?? id;
    },
    dispose() { root.remove(); },
  };
}
