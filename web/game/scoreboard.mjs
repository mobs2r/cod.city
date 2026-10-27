import { feedNameStyle } from './kill-feed.mjs';
import { normalizePlayerHex } from './player-color.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function rowMarkup(player) {
  const style = feedNameStyle(player);
  const accent = normalizePlayerHex(player.color);
  const side = player.side === 'axis' || player.team === 'axis' || player.team === 1 ? 'axis' : player.side === 'allies' || player.team === 'allies' || player.team === 0 ? 'allies' : 'free';
  const name = `${player.clan ? '[' + player.clan + '] ' : ''}${player.name || 'Player'}`;
  return `<tr data-side="${side}" ${player.you ? 'data-you="true"' : ''} ${player.alive === false ? 'data-dead="true"' : ''}>
    <td class="sb-name" style="color:${escape(style.color)};font-family:&quot;${escape(style.font)}&quot;, Arial, sans-serif${accent ? `;--sb-player:${accent}` : ''}">${escape(name)}</td>
    <td>${Number(player.score) || 0}</td><td>${Number(player.kills) || 0}</td><td>${Number(player.deaths) || 0}</td><td>${escape(player.ping ?? '—')}</td></tr>`;
}

export function scoreboardMarkup(snapshot = {}) {
  const players = snapshot.players ?? [];
  const axis = p => p.side === 'axis' || p.team === 'axis' || p.team === 1;
  const teams = snapshot.ffa ? [players] : [players.filter(p => !axis(p)), players.filter(axis)];
  const titles = snapshot.ffa ? ['FREE-FOR-ALL'] : ['ALLIES', 'AXIS'];
  const scores = snapshot.scores ?? [null, null];
  const head = `<header><b>${escape((snapshot.playlist || 'match').toString().toUpperCase())}</b><span>${escape(snapshot.clock || '')}</span></header>`;
  const tables = teams.map((group, index) => `<section data-side="${titles[index] === 'AXIS' ? 'axis' : 'allies'}"><h2>${titles[index]}${scores[index] == null ? '' : `<i>${escape(scores[index])}</i>`}</h2>
    <table><thead><tr><th>Name</th><th>Score</th><th>Kills</th><th>Deaths</th><th>Ping</th></tr></thead><tbody>${group.map(rowMarkup).join('') || '<tr><td colspan="5">No players</td></tr>'}</tbody></table></section>`).join('');
  return `${head}<div class="sb-columns">${tables}</div><footer>Hold TAB · release to return</footer>`;
}

export function mountScoreboard(parent) {
  const doc = parent.ownerDocument, root = doc.createElement('section');
  root.className = 'match-scoreboard'; root.hidden = true; root.setAttribute('aria-label', 'Scoreboard');
  parent.append(root);
  let held = false, forced = false, key = '';
  const win = doc.defaultView;
  const typing = event => !!event.target?.closest?.('input,textarea,[contenteditable=true]');
  const onDown = event => {
    if (event.code !== 'Tab' || typing(event) || event.repeat) return;
    event.preventDefault(); held = true; paint();
  };
  const onUp = event => { if (event.code === 'Tab') { held = false; paint(); } };
  const onBlur = () => { held = false; paint(); };
  win?.addEventListener('keydown', onDown, true);
  win?.addEventListener('keyup', onUp, true);
  win?.addEventListener('blur', onBlur);
  function paint(snapshot) {
    const show = held || forced;
    root.hidden = !show;
    if (!show || !snapshot) return;
    // Include the clock, team score, ping, clan and Omerta style as well as
    // player stats; the old player-only key froze those fields while Tab held.
    const next = scoreboardMarkup(snapshot);
    if (next === key && root.childElementCount) return;
    key = next; root.innerHTML = next;
  }
  return {
    element: root,
    get open() { return !root.hidden; },
    render(snapshot, force = false) { forced = !!force; paint(snapshot); },
    dispose() { win?.removeEventListener('keydown', onDown, true); win?.removeEventListener('keyup', onUp, true); win?.removeEventListener('blur', onBlur); root.remove(); },
  };
}
