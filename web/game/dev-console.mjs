export function mountDevConsole(parent, cvars, { onOpen } = {}) {
  const doc = parent.ownerDocument, win = doc.defaultView;
  const root = doc.createElement('section');
  root.className = 'dev-console'; root.hidden = true; root.setAttribute('aria-label', 'Developer console');
  root.innerHTML = '<div class="dev-console-log" role="log" aria-live="polite"></div><div class="dev-admin" hidden><button type="button" data-admin="players">Players</button><button type="button" data-admin="kick">Kick</button><button type="button" data-admin="ban">Ban</button><button type="button" data-admin="end">End</button><button type="button" data-admin="say">Say</button></div><form><span>]</span><input aria-label="Console command" autocomplete="off" spellcheck="false" placeholder="help"></form>';
  parent.append(root);
  const log = root.querySelector('.dev-console-log'), form = root.querySelector('form'), field = form.querySelector('input'), adminBar = root.querySelector('.dev-admin');
  adminBar.onclick = event => {
    const action = event.target?.dataset?.admin;
    if (!action) return;
    const typed = field.value.trim();
    field.value = '';
    run(action === 'say' || action === 'kick' || action === 'ban' ? `${action} ${typed}`.trim() : action);
  };
  const history = [], lines = [];
  let open = false, cursor = -1;
  function write(entry) {
    if (!entry?.text && entry?.cls !== 'echo') return;
    lines.push(entry); if (lines.length > 200) lines.shift();
    const row = doc.createElement('p'); row.className = entry.cls || 'echo'; row.textContent = entry.text; log.append(row);
    while (log.childElementCount > 200) log.firstElementChild.remove();
    log.scrollTop = log.scrollHeight;
  }
  function setOpen(next) {
    open = next; root.hidden = !open;
    onOpen?.(open);
    if (open) { write({ cls: 'echo', text: 'cod.city console — help lists client cvars. ` or ~ closes.' }); field.focus(); }
  }
  function run(text) {
    const result = cvars.exec(text);
    if (result.clear) { log.replaceChildren(); lines.length = 0; return; }
    for (const line of result.lines) write(line);
  }
  form.onsubmit = event => {
    event.preventDefault();
    const text = field.value;
    if (text.trim()) { history.unshift(text); if (history.length > 50) history.pop(); run(text); }
    field.value = ''; cursor = -1;
  };
  const typing = event => event.target?.closest?.('input,textarea,[contenteditable=true]') && event.target !== field;
  const onKey = event => {
    if (event.code !== 'Backquote') {
      if (!open || event.target !== field) return;
      if (event.code === 'ArrowUp' || event.code === 'ArrowDown') {
        event.preventDefault();
        cursor = Math.max(-1, Math.min(history.length - 1, cursor + (event.code === 'ArrowUp' ? 1 : -1)));
        field.value = cursor < 0 ? '' : history[cursor];
      }
      if (event.code === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); }
      return;
    }
    if (!open && typing(event)) return;
    event.preventDefault(); event.stopPropagation();
    setOpen(!open);
  };
  const onConsole = event => {
    const text = String(event.detail?.text ?? '');
    for (const line of text.split('\n')) write({ cls: event.detail?.cls, text: line });
  };
  const onAdmin = event => { adminBar.hidden = event.detail?.admin !== true; };
  win?.addEventListener('keydown', onKey, true);
  doc.addEventListener('codcity:console', onConsole);
  doc.addEventListener('codcity:admin', onAdmin);
  root.addEventListener('pointerdown', event => event.stopPropagation());
  run('echo Ready. Type help.');
  return { element: root, get open() { return open; }, exec: run, dispose() { win?.removeEventListener('keydown', onKey, true); doc.removeEventListener('codcity:console', onConsole); doc.removeEventListener('codcity:admin', onAdmin); root.remove(); } };
}
