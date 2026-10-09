import { chatText, emoteUrl } from './chat-protocol.mjs';

export function mountMatchChat({ parent, canvas, net, input, capture, freePointer = false }) {
  const doc = parent.ownerDocument, win = doc.defaultView, abort = new AbortController();
  const root = doc.createElement('section'); root.className = 'match-chat'; root.setAttribute('aria-label', 'Match chat');
  root.innerHTML = '<div class="match-chat-feed" role="log" aria-live="polite"></div><form hidden><label><span>ALL</span><input aria-label="Chat message" maxlength="240" autocomplete="off" placeholder="Message…"></label><button type="button" data-emotes aria-label="Steam emotes">☺</button><button type="submit">Send</button></form><section class="match-emotes" hidden><input type="search" aria-label="Search Steam emotes" placeholder="Search your Steam backpack"><div></div><button type="button" data-more hidden>More emotes</button><small></small></section><small class="match-chat-keys">Y All · U Team</small>';
  parent.append(root);
  const feed = root.querySelector('[role=log]'), form = root.querySelector('form'), field = form.querySelector('input'), label = form.querySelector('span');
  const picker = root.querySelector('.match-emotes'), search = picker.querySelector('input'), grid = picker.querySelector('div'), note = picker.querySelector('small'), more = picker.querySelector('[data-more]');
  let open = false, disposed = false, channel = 'all', library = [], loaded = false, offset = 0;
  function append(data) {
    const line = doc.createElement('p'), who = doc.createElement('b');
    who.textContent = `${data.channel === 'team' ? '[TEAM] ' : ''}${String(data.name || 'Player').slice(0, 24)}: `; line.append(who);
    const text = chatText(data.text), allowed = new Set(Array.isArray(data.emotes) ? data.emotes : []);
    let at = 0;
    for (const m of text.matchAll(/:([A-Za-z0-9_\-]{1,80}):/g)) {
      line.append(doc.createTextNode(text.slice(at, m.index)));
      if (allowed.has(m[1]) && emoteUrl(m[1])) { const img = doc.createElement('img'); img.src = emoteUrl(m[1]); img.alt = m[0]; img.title = m[0]; img.referrerPolicy = 'no-referrer'; line.append(img); }
      else line.append(doc.createTextNode(m[0]));
      at = m.index + m[0].length;
    }
    line.append(doc.createTextNode(text.slice(at))); feed.append(line);
    while (feed.children.length > 40) feed.firstElementChild.remove();
    feed.scrollTop = feed.scrollHeight;
  }
  const unsubscribe = net?.onRelay(msg => { if (msg.kind === 'chat' && msg.matchId === net.matchId) append(msg.data ?? {}); });
  function close(resume = true) {
    open = false; input.suspended = false; input.clear(); root.classList.remove('is-open'); form.hidden = picker.hidden = true;
    if (resume) { if (!freePointer) void capture(); else canvas.focus(); }
  }
  function show(next) {
    if (parent.classList.contains('is-ended')) return;
    channel = next; label.textContent = next.toUpperCase(); open = true; input.suspended = true; input.clear();
    root.classList.add('is-open'); form.hidden = false;
    if (doc.pointerLockElement === canvas) doc.exitPointerLock();
    field.focus();
  }
  function populate(reset = true) {
    if (reset) { offset = 0; grid.replaceChildren(); }
    const matches = library.filter(e => e.name.toLowerCase().includes(search.value.trim().toLowerCase()));
    for (const e of matches.slice(offset, offset + 80)) {
      const button = doc.createElement('button'); button.type = 'button'; button.title = e.code; button.setAttribute('aria-label', e.code);
      const img = doc.createElement('img'); img.src = emoteUrl(e.name); img.alt = e.code; img.loading = 'lazy'; button.append(img);
      button.onclick = () => { const start = field.selectionStart ?? field.value.length, end = field.selectionEnd ?? start; const value = field.value.slice(0, start) + e.code + ' ' + field.value.slice(end); if (value.length <= 240) { field.value = value; field.focus(); field.setSelectionRange(start + e.code.length + 1, start + e.code.length + 1); } };
      grid.append(button);
    }
    offset += 80; more.hidden = offset >= matches.length;
    if (library.length) note.textContent = `${matches.length} Steam emotes`;
  }
  root.addEventListener('pointerdown', e => e.stopPropagation());
  root.querySelector('[data-emotes]').onclick = async () => {
    picker.hidden = !picker.hidden;
    if (!loaded) { note.textContent = 'Loading Steam backpack…'; try { const res = await fetch('/api/account/emotes', { signal: abort.signal }); const data = await res.json(); if (disposed) return; library = Array.isArray(data.emotes) ? data.emotes.filter(e => emoteUrl(e.name)) : []; loaded = res.ok; note.textContent = data.error || (library.length ? '' : 'No Steam emotes in your synced backpack.'); } catch { if (!disposed) note.textContent = 'Could not load backpack. Try again.'; } }
    if (!disposed) populate();
  };
  search.oninput = () => populate(); more.onclick = () => populate(false);
  form.onsubmit = e => { e.preventDefault(); const text = chatText(field.value); if (text) { if (net) net.relay('chat', { channel, text }); else append({ name: 'Local', channel, text, emotes: [] }); field.value = ''; } close(); };
  const key = e => {
    if (open) {
      e.stopImmediatePropagation();
      if (e.code === 'Escape') { e.preventDefault(); close(); }
      return;
    }
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.target?.closest?.('input,textarea,[contenteditable=true]')) return;
    if ((input.active || freePointer) && ['KeyY', 'KeyU'].includes(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); show(e.code === 'KeyY' ? 'all' : 'team'); }
  };
  win.addEventListener('keydown', key, { capture: true, signal: abort.signal });
  return { get open() { return open; }, update() { if (open && parent.classList.contains('is-ended')) close(false); }, dispose() { disposed = true; abort.abort(); unsubscribe?.(); input.suspended = false; root.remove(); } };
}
