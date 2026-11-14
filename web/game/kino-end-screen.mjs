// Kino game-over screen: the round reached plus Restart / Back to menu.
// Works with the mouse, the keyboard (arrows + Enter/Space/E), a standard
// gamepad (D-pad/stick + A) and the Wii Remote (D-pad + A; B goes back), read
// straight from the drivers because pointer lock (and the match input) is
// released while the screen is up.
import { rankForXP } from '../profile.mjs';
import { mountMatchLineup } from './match-lineup.mjs';
import { matchNet } from './match-net.mjs';
import { rememberMatch } from '../social/local.mjs';
export const END_ACTIONS = Object.freeze(['restart', 'menu']);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const number = n => Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
export function afterActionMarkup(result, receipt) {
  if (!result) return '';
  const minutes = Math.floor(number(result.seconds) / 60), seconds = String(number(result.seconds) % 60).padStart(2, '0');
  const stats = [['Kills', result.kills], ['Assists', result.assists || 0], ['Headshots', result.headshots], [result.mode === 'multiplayer' ? 'Deaths' : 'Downs', result.deaths], ['Time', `${minutes}:${seconds}`]];
  const rank = receipt?.before ?? rankForXP(0), rows = receipt?.rows ?? [];
  return `<div class="aar-context">${escape(result.mode === 'coop' ? 'CAMPAIGN' : result.mode.toUpperCase())}<i></i>${escape(result.map)}</div>
    <div class="aar-stats">${stats.map(([label, value]) => `<div><small>${label}</small><strong>${typeof value === 'string' ? escape(value) : number(value)}</strong></div>`).join('')}</div>
    ${receipt ? `<section class="aar-progression" aria-label="Match experience"><div class="aar-rank"><span data-rank-level>${rank.level}</span><div><small>SHARED RANK</small><b data-rank-title>LEVEL ${rank.level}</b><em data-rank-notice>${receipt.assisted ? 'Test modifiers · XP disabled' : receipt.duplicate ? 'Result already recorded' : 'LOCAL PROGRESSION'}</em></div></div>
      <div class="aar-xp-list">${rows.filter(r => r.xp > 0).map(row => `<div><span>${escape(row.label)}</span><b>+${number(row.xp).toLocaleString()} XP</b></div>`).join('') || '<div><span>No XP earned</span><b>0 XP</b></div>'}</div>
      <div class="aar-total"><span>MATCH XP</span><strong data-xp-count>+0</strong></div>
      <div class="aar-track" role="progressbar" aria-label="Level progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(rank.progress * 100)}"><i data-rank-bar style="width:${rank.progress * 100}%"></i></div>      <div class="aar-next"><span data-xp-remaining></span><span>${receipt.saved === false ? 'Not saved · this session only' : 'Saved on this device'}</span></div>
      ${receipt.unlocks?.length ? `<p class="aar-unlocks">${receipt.unlocks.map(escape).join(' · ')}</p>` : ''}
      ${receipt.account ? '<p id="aar-account">Saving to your account…</p>' : ''}
    </section>` : ''}`;
}

// Edge-detected menu navigation from one sample of the held buttons.
export function createMenuNav(count) {
  // Everything counts as held at first: a button still down from play (A was
  // use) must be released before it selects anything.
  let focus = 0, previous = { prev: true, next: true, confirm: true, back: true };
  return {
    get focus() { return focus; },
    set focus(i) { focus = Math.max(0, Math.min(count - 1, i)); },
    // held: { prev, next, confirm, back } booleans. Returns 'confirm' | 'back' | null.
    poll(held) {
      const pressed = k => held[k] && !previous[k];
      let result = null;
      if (pressed('prev')) focus = (focus + count - 1) % count;
      if (pressed('next')) focus = (focus + 1) % count;
      if (pressed('confirm')) result = 'confirm';
      else if (pressed('back')) result = 'back';
      previous = { ...held };
      return result;
    },
  };
}

// Held menu buttons from a Wii Remote state and/or a standard gamepad.
export function menuButtons({ wii = null, pad = null } = {}) {
  const fresh = wii?.connected && (!Number.isFinite(wii.at) || performance.now() - wii.at < 250);
  const b = fresh ? wii.buttons ?? {} : {}, btn = i => pad?.connected !== false && !!pad?.buttons?.[i]?.pressed, ax = i => pad?.connected === false ? 0 : pad?.axes?.[i] ?? 0;
  return {
    prev: !!(b.left || b.up) || btn(14) || btn(12) || ax(0) < -.6 || ax(1) < -.6,
    next: !!(b.right || b.down) || btn(15) || btn(13) || ax(0) > .6 || ax(1) > .6,
    confirm: !!b.a || btn(0),
    back: !!b.b || btn(1),
  };
}

// restart: 'solo' | 'host' (Restart shown) or 'waiting' (co-op client: only the
// host restarts; the others see "Waiting for host…" and Back to menu).
export function createEndScreen(parent, { round = 0, onAction, restart = 'solo', result = null, receipt = null, players = [], stage = null } = {}) {
  const doc = parent.ownerDocument, el = doc.createElement('div'), canRestart = restart !== 'waiting';
  el.className = 'kino-end'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', result?.mode === 'coop' ? 'Mission results' : 'Game over');
  const title = result?.mode === 'coop' ? result.outcome === 'victory' ? 'MISSION COMPLETE' : 'MISSION FAILED' : result?.mode === 'multiplayer' ? { victory: 'VICTORY', defeat: 'DEFEAT', draw: 'DRAW' }[result.outcome] ?? 'MATCH COMPLETE' : result?.mode === 'survival' ? 'MISSION FAILED' : 'GAME OVER';
  const summary = result ? result.mode === 'coop' ? escape(result.map) : ['zombies', 'survival'].includes(result.mode) ? `${result.rounds} ${result.mode === 'survival' ? 'waves' : 'rounds'} completed · Reached ${result.reached}` : 'Match complete' : `You survived ${round} round${round === 1 ? '' : 's'}`;
  let recentNote = '';
  try {
    const net = matchNet();
    const roster = net?.players?.length ? net.players : players;
    const count = rememberMatch(globalThis.localStorage, {
      players: roster,
      youId: net?.you || roster.find(player => player?.you)?.id || 'local',
      map: result?.map || net?.map?.name || net?.map?.id || '',
      mode: typeof net?.playlist === 'string' ? net.playlist : net?.playlist?.id || result?.mode || '',
    });
    if (count) recentNote = `<p class="aar-recent">${count} recent player${count === 1 ? '' : 's'} saved. Open Social to add them.</p>`;
  } catch { /* A full roster is still on the report. */ }
  el.innerHTML = `<div class="kino-end-panel"><header class="aar-heading"><small>AFTER ACTION REPORT</small><b>${title}</b><span>${summary}</span></header>${afterActionMarkup(result, receipt)}${recentNote}
    <div class="kino-end-actions">${canRestart ? '<button type="button" data-end="restart">Play again</button>' : '<span class="kino-end-wait">Waiting for host…</span>'}<button type="button" data-end="menu">Continue to lobby</button></div>
    <em>Enter / A · Select <span>Esc / B · Lobby</span></em></div>`;
  parent.append(el);
  let lineup;
  if(players.length){const slot=doc.createElement('div');el.querySelector('.aar-heading').after(slot);lineup=mountMatchLineup(slot,players,stage);el.classList.add('has-lineup');}
  if(stage){el.classList.add('map-lineup');const details=doc.createElement('details'),summary=doc.createElement('summary');details.className='aar-map-report';summary.textContent='Match report';details.append(summary);for(const e of el.querySelectorAll('.aar-context,.aar-stats,.aar-progression'))details.append(e);el.querySelector('.kino-end-panel').append(details);}
  const buttons = [...el.querySelectorAll('[data-end]')], actions = buttons.map(b => b.dataset.end), nav = createMenuNav(buttons.length);
  let done = false;
  const choose = action => { if (done) return; done = true; onAction?.(action); };
  const paint = () => buttons.forEach((b, i) => b.classList.toggle('focused', i === nav.focus));
  buttons.forEach((b, i) => {
    b.addEventListener('click', event => { event.stopPropagation(); choose(b.dataset.end); });
    b.addEventListener('mouseenter', () => { nav.focus = i; paint(); });
  });
  // Keys act on the event itself (a quick tap can fall between two frames);
  // auto-repeat from a key held since play (E was use) is ignored.
  const keyMap = { ArrowLeft: 'prev', ArrowUp: 'prev', ArrowRight: 'next', ArrowDown: 'next', Enter: 'confirm', Space: 'confirm', KeyE: 'confirm', Backspace: 'back', Escape: 'back' };
  const keydown = event => {
    if(event.target?.closest?.('.aar-lineup,.aar-map-report')&&event.code!=='Escape')return;
    const k = keyMap[event.code]; if (!k) return; event.preventDefault(); if (event.repeat || done) return;
    if (k === 'prev' || k === 'next') { nav.focus = (nav.focus + (k === 'next' ? 1 : buttons.length - 1)) % buttons.length; paint(); }
    else if (k === 'confirm') choose(actions[nav.focus]); else choose('menu');
  };
  doc.addEventListener('keydown', keydown, true);
  paint(); buttons[0].focus({ preventScroll: true });
  const started = performance.now(), reduced = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const animate = () => {
    if (!receipt) return;
    const t = reduced ? 1 : Math.min(1, Math.max(0, (performance.now() - started - 450) / 1800));
    const gained = Math.floor(number(receipt.gained) * (1 - (1 - t) ** 3));
    const rank = rankForXP(receipt.before.xp + gained), promoted = rank.level > receipt.before.level;
    el.querySelector('[data-xp-count]').textContent = '+' + gained.toLocaleString();
    el.querySelector('[data-rank-level]').textContent = rank.level;
    el.querySelector('[data-rank-title]').textContent = (promoted ? 'PROMOTED · LEVEL ' : 'LEVEL ') + rank.level;
    el.querySelector('[data-rank-bar]').style.width = rank.progress * 100 + '%';
    el.querySelector('.aar-track').setAttribute('aria-valuenow', Math.round(rank.progress * 100));
    el.querySelector('[data-xp-remaining]').textContent = rank.next ? (rank.next - rank.xp).toLocaleString() + ' XP to next rank' : 'Maximum rank';
    el.classList.toggle('is-promoted', promoted);
  };
  animate();
  return {
    element: el,
    camera: (fallback,dt) => lineup?.camera?.(fallback,dt) ?? fallback,
    get focus() { return actions[nav.focus]; },
    // Called every rendered frame with the raw controller states.
    poll(sources = {}) {
      animate();
      if (done) return;
      const r = nav.poll(menuButtons(sources)); paint();
      if (r === 'confirm') choose(actions[nav.focus]); else if (r === 'back') choose('menu');
    },
    dispose() { lineup?.dispose(); doc.removeEventListener('keydown', keydown, true); el.remove(); },
  };
}
