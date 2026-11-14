import { feedNameStyle } from './kill-feed.mjs';
import { normalizePlayerHex } from './player-color.mjs';
import { paintCrosshair } from './crosshair-draw.mjs';
import { acceptCrosshairCode, decodeCrosshair } from './crosshair-style.mjs';
import { bindMuteClicks, muteChipMarkup } from './personal-mute.mjs';
import { trustedEmblem } from '../social/emblem-gate.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function rowMarkup(player, mutes) {
  const style = feedNameStyle(player);
  const accent = normalizePlayerHex(player.color);
  const side = player.side === 'axis' || player.team === 'axis' || player.team === 1 ? 'axis' : player.side === 'allies' || player.team === 'allies' || player.team === 0 ? 'allies' : 'free';
  const name = `${player.clan ? '[' + player.clan + '] ' : ''}${player.name || 'Player'}`;
  const code = !player.you && !player.bot ? acceptCrosshairCode(player.crosshair) : '';
  const copy = code ? `<button type="button" class="sb-copy" data-copy-crosshair="${escape(player.id)}" data-code="${escape(code)}" data-name="${escape(name)}">Copy crosshair</button>` : '';
  const chips = mutes ? muteChipMarkup(player, mutes) : '';
  const mark = trustedEmblem(player.emblemMark);
  const badge = mark ? `<span class="sb-emblem" aria-hidden="true">${mark}</span>` : '';
  return `<tr data-side="${side}" data-id="${escape(player.id)}" data-name="${escape(player.name || '')}" data-clan="${escape(player.clan || '')}" ${player.you ? 'data-you="true"' : ''} ${player.alive === false ? 'data-dead="true"' : ''}>
    <td class="sb-name" style="color:${escape(style.color)};font-family:&quot;${escape(style.font)}&quot;, Arial, sans-serif${accent ? `;--sb-player:${accent}` : ''}">${badge}<span>${escape(name)}</span>${chips}${copy}</td>
    <td>${Number(player.score) || 0}</td><td>${Number(player.kills) || 0}</td><td>${Number(player.deaths) || 0}</td><td>${escape(player.ping ?? '—')}</td></tr>`;
}

export function scoreboardMarkup(snapshot = {}, mutes = null) {
  const players = snapshot.players ?? [];
  const axis = p => p.side === 'axis' || p.team === 'axis' || p.team === 1;
  const teams = snapshot.ffa ? [players] : [players.filter(p => !axis(p)), players.filter(axis)];
  const titles = snapshot.ffa ? ['FREE-FOR-ALL'] : ['ALLIES', 'AXIS'];
  const scores = snapshot.scores ?? [null, null];
  const head = `<header><b>${escape((snapshot.playlist || 'match').toString().toUpperCase())}</b><span>${escape(snapshot.clock || '')}</span></header>`;
  const tables = teams.map((group, index) => `<section data-side="${titles[index] === 'AXIS' ? 'axis' : 'allies'}"><h2>${titles[index]}${scores[index] == null ? '' : `<i>${escape(scores[index])}</i>`}</h2>
    <table><thead><tr><th>Name</th><th>Score</th><th>Kills</th><th>Deaths</th><th>Ping</th></tr></thead><tbody>${group.map(player => rowMarkup(player, mutes)).join('') || '<tr><td colspan="5">No players</td></tr>'}</tbody></table></section>`).join('');
  return `${head}<div class="sb-columns">${tables}</div><footer>Hold TAB · release to return</footer>`;
}

export function mountScoreboard(parent, { onApply, onUndo, mutes = null } = {}) {
  const doc = parent.ownerDocument, root = doc.createElement('section');
  root.className = 'match-scoreboard'; root.hidden = true; root.setAttribute('aria-label', 'Scoreboard');
  const dialog = doc.createElement('div');
  dialog.className = 'xh-copy'; dialog.hidden = true; dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-label', 'Copy crosshair');
  parent.append(root, dialog);
  bindMuteClicks(root);
  let held = false, forced = false, key = '', pending = '', rowIndex = 0, dialogIndex = 0, lastSnapshot = null;
  const unlisten = mutes?.subscribe?.(() => { key = ''; if (lastSnapshot && (held || forced)) paint(lastSnapshot); });
  const edges = { up: false, down: false, a: false, b: false };
  const win = doc.defaultView;
  const typing = event => !!event.target?.closest?.('input,textarea,[contenteditable=true]');
  const buttons = () => typeof root.querySelectorAll === 'function' ? [...root.querySelectorAll('[data-copy-crosshair]')] : [];
  const actions = () => typeof dialog.querySelectorAll === 'function' ? [...dialog.querySelectorAll('button')] : [];
  const menuHolding = () => { const menu = doc.querySelector?.('.hold-menu'); return !!menu && !menu.hidden; };
  const onDown = event => {
    if (typing(event)) return;
    if (event.code === 'Tab') { if (event.repeat) return; event.preventDefault(); held = true; paint(); return; }
    if (menuHolding() || (root.hidden && dialog.hidden)) return;
    if (event.code === 'Escape') { closeCopy(); return; }
    if (event.code === 'ArrowDown' || event.code === 'ArrowUp') { event.preventDefault(); move(event.code === 'ArrowDown' ? 1 : -1); }
    if (event.code === 'Enter') { event.preventDefault(); (dialog.hidden ? buttons()[rowIndex] : actions()[dialogIndex])?.click(); }
  };
  const onUp = event => { if (event.code === 'Tab') { held = false; paint(); } };
  const onBlur = () => { held = false; paint(); };
  win?.addEventListener('keydown', onDown, true);
  win?.addEventListener('keyup', onUp, true);
  win?.addEventListener('blur', onBlur);
  function move(step) {
    const list = dialog.hidden ? buttons() : actions();
    if (!list.length) return;
    const index = dialog.hidden ? rowIndex : dialogIndex;
    const next = (index + step + list.length) % list.length;
    if (dialog.hidden) rowIndex = next; else dialogIndex = next;
    list[next]?.focus?.();
  }
  function closeCopy() { pending = ''; dialog.hidden = true; dialog.replaceChildren?.(); }
  function openCopy(code, label) {
    const decoded = decodeCrosshair(code);
    if (!decoded) return;
    pending = code; dialogIndex = 0; dialog.hidden = false;
    dialog.innerHTML = `<p>Copy ${escape(label)}'s crosshair?</p><canvas data-xh-preview width="360" height="140" aria-label="Their crosshair"></canvas><p data-xh-status role="status"></p><div class="xh-actions"><button type="button" data-xh-apply>Apply</button><button type="button" data-xh-clipboard>Copy code</button><button type="button" data-xh-undo>Undo</button><button type="button" data-xh-cancel>Cancel</button></div><textarea data-xh-code rows="2" readonly></textarea>`;
    const canvas = dialog.querySelector('canvas');
    if (typeof canvas?.getContext === 'function') paintCrosshair(canvas, decoded.style, { width: 360, height: 140, background: 'dark', profiles: decoded.profiles });
    const status = dialog.querySelector('[data-xh-status]');
    const box = dialog.querySelector('[data-xh-code]');
    box.value = code;
    dialog.querySelector('[data-xh-apply]').onclick = () => { status.textContent = onApply?.(code) || 'Applied.'; };
    dialog.querySelector('[data-xh-undo]').onclick = () => { status.textContent = onUndo?.() || 'Nothing to undo.'; };
    dialog.querySelector('[data-xh-cancel]').onclick = closeCopy;
    dialog.querySelector('[data-xh-clipboard]').onclick = async () => {
      try { await doc.defaultView?.navigator?.clipboard?.writeText(code); status.textContent = 'Copied the share code.'; }
      catch { box.focus(); box.select(); status.textContent = 'Select the code and copy it.'; }
    };
    actions()[0]?.focus?.();
  }
  root.addEventListener?.('click', event => {
    if (event.target?.closest?.('[data-pm]')) return;
    const button = event.target?.closest?.('[data-copy-crosshair]');
    if (!button) return;
    event.preventDefault();
    const list = buttons();
    rowIndex = Math.max(0, list.indexOf(button));
    openCopy(button.dataset.code, button.dataset.name || 'their');
  });
  function paint(snapshot) {
    const show = held || forced;
    root.hidden = !show;
    if (snapshot) lastSnapshot = snapshot;
    if (!show || !snapshot) return;
    // Include the clock, team score, ping, clan and Omerta style as well as
    // player stats; the old player-only key froze those fields while Tab held.
    const next = scoreboardMarkup(snapshot, mutes);
    if (next === key && root.childElementCount) return;
    const keep = typeof root.querySelector === 'function' ? root.querySelector('[data-copy-crosshair]:focus')?.dataset?.copyCrosshair : '';
    key = next; root.innerHTML = next;
    if (keep && typeof root.querySelectorAll === 'function') {
      for (const button of root.querySelectorAll('[data-copy-crosshair]')) if (button.dataset.copyCrosshair === keep) button.focus?.();
    }
  }
  function rising(name, down) {
    const was = edges[name];
    edges[name] = !!down;
    return !!down && !was;
  }
  return {
    element: root,
    get open() { return !root.hidden; },
    render(snapshot, force = false) { forced = !!force; paint(snapshot); },
    guide({ pad, wii, suspended = false } = {}) {
      const up = rising('up', !!pad?.buttons?.[12]?.pressed || !!wii?.buttons?.up);
      const down = rising('down', !!pad?.buttons?.[13]?.pressed || !!wii?.buttons?.down);
      const accept = rising('a', !!pad?.buttons?.[0]?.pressed || !!wii?.buttons?.a);
      const cancel = rising('b', !!pad?.buttons?.[1]?.pressed || !!wii?.buttons?.b);
      if (suspended || (root.hidden && dialog.hidden)) return;
      if (cancel && !dialog.hidden) { closeCopy(); return; }
      if (up) move(-1);
      if (down) move(1);
      if (accept) (dialog.hidden ? buttons()[rowIndex] : actions()[dialogIndex])?.click();
    },
    dispose() { win?.removeEventListener('keydown', onDown, true); win?.removeEventListener('keyup', onUp, true); win?.removeEventListener('blur', onBlur); unlisten?.(); closeCopy(); dialog.remove?.(); root.remove(); },
  };
}
