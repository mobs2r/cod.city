// On-screen keyboard for Wii Remote players (no physical keyboard in DolphinBar
// mode 4). Opens over a text field when the remote's A activates it: point and
// press A on a key, B deletes, − toggles caps, + is Done.
const ROWS = Object.freeze(['1234567890', 'qwertyuiop', 'asdfghjkl-', 'zxcvbnm_.']);
const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', '']);

export const isTextField = node => !!node && !node.disabled && !node.readOnly && (node.tagName === 'TEXTAREA' || node.tagName === 'INPUT' && TEXT_TYPES.has((node.getAttribute('type') ?? '').toLowerCase()));

// Pure edit: insert or delete at the caret, respecting maxlength.
export function editText(value, { start = value.length, end = start, insert = '', backspace = false, maxLength = -1 } = {}) {
  let before = value.slice(0, start), after = value.slice(end);
  if (backspace && start === end) before = before.slice(0, -1);
  if (insert && maxLength >= 0) insert = insert.slice(0, Math.max(0, maxLength - before.length - after.length));
  const text = before + insert + after;
  return { value: text, caret: before.length + insert.length };
}

export function mountWiiKeyboard({ document: doc = document } = {}) {
  let host = null, field = null, caps = false;
  const keyButton = (key, label = key, wide = '') => `<button type="button" tabindex="-1" class="wii-key${wide}" data-wii-key="${key}">${label}</button>`;
  function render() {
    if (!host) return;
    host.querySelector('.wii-keyboard-keys').innerHTML = ROWS.map(row => `<div>${[...row].map(k => keyButton(k, caps ? k.toUpperCase() : k)).join('')}</div>`).join('')
      + `<div>${keyButton('caps', caps ? 'abc' : 'ABC', ' wii-key-wide' + (caps ? ' is-on' : ''))}${keyButton('space', 'Space', ' wii-key-space')}${keyButton('back', '⌫', ' wii-key-wide')}${keyButton('done', 'Done', ' wii-key-wide wii-key-done')}</div>`;
    host.querySelector('output').textContent = field?.value || field?.placeholder || '';
  }
  function apply(change) {
    if (!field) return;
    const start = field.selectionStart ?? field.value.length, end = field.selectionEnd ?? start;
    const next = editText(field.value, { start, end, maxLength: field.maxLength, ...change });
    if (next.value === field.value) return;
    field.value = next.value;
    try { field.setSelectionRange(next.caret, next.caret); } catch { /* email/number fields have no caret API */ }
    field.dispatchEvent(new Event('input', { bubbles: true }));
    render();
  }
  function press(key) {
    if (key === 'done') { keyboard.close(); return; }
    if (key === 'back') apply({ backspace: true });
    else if (key === 'caps') { caps = !caps; render(); }
    else apply({ insert: key === 'space' ? ' ' : caps ? key.toUpperCase() : key });
  }
  const keyboard = {
    get isOpen() { return !!host; },
    get field() { return field; },
    open(input) {
      if (!isTextField(input)) return false;
      keyboard.close(); field = input; caps = false;
      host = doc.createElement('div'); host.className = 'wii-keyboard'; host.setAttribute('role', 'group'); host.setAttribute('aria-label', 'On-screen keyboard');
      host.innerHTML = `<header><span>${(input.labels?.[0]?.firstChild?.textContent ?? input.getAttribute('aria-label') ?? 'Text').trim()}</span><output></output></header><div class="wii-keyboard-keys"></div><footer>Point and press <b>A</b> · <b>B</b> delete · <b>−</b> caps · <b>+</b> done</footer>`;
      // Keep pointer focus on the field so typing on a real keyboard still works.
      host.addEventListener('pointerdown', event => event.preventDefault());
      host.addEventListener('click', event => { const key = event.target.closest?.('[data-wii-key]')?.dataset.wiiKey; if (key) press(key); });
      // A modal dialog is the top layer: the keyboard must live inside it to be clickable.
      ([...doc.querySelectorAll('dialog[open]')].at(-1) ?? doc.body).append(host);
      render(); input.focus({ preventScroll: true });
      return true;
    },
    close() {
      host?.remove(); host = null;
      const done = field; field = null;
      done?.dispatchEvent(new Event('change', { bubbles: true }));
      return !!done;
    },
    backspace() { apply({ backspace: true }); },
    toggleCaps() { caps = !caps; render(); },
    contains(node) { return !!host && host.contains(node); },
  };
  return keyboard;
}
