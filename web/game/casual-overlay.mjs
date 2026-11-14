// In-match map vote, kick vote, and roll-the-dice. The panel sizes to its
// buttons and does not scroll. The server decides the result.

import { rtdEffect } from './casual-effects.mjs';

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

export function mountCasualOverlay({ matchmaking, getSession, onPassed }) {
  const doc = document;
  if (!doc.querySelector('link[data-casual-overlay]')) {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('./casual-overlay.css', import.meta.url).href;
    link.dataset.casualOverlay = '';
    doc.head.append(link);
  }
  const root = doc.createElement('div');
  root.className = 'casual-chaos';
  root.hidden = true;
  doc.body.append(root);
  let asked = '';
  let applied = 0;
  let activeRoll = '';

  const send = message => matchmaking.send(message);

  function paint(state) {
    const inMatch = !!doc.querySelector('.city-match');
    const vote = state?.vote;
    const rtd = state?.rtd;
    const ended = !!doc.querySelector('.city-match .kino-end');
    if (ended && inMatch && state?.matchId && asked !== state.matchId && !state.alwaysOn) {
      asked = state.matchId;
      send({ type: 'vote', action: 'end' });
    }
    if (!inMatch) { root.hidden = true; root.replaceChildren(); activeRoll = ''; getSession?.()?.applyChaos?.(null); return; }
    if (vote?.status === 'passed' && vote.kind === 'map' && vote.generation && vote.generation !== applied) {
      applied = vote.generation;
      onPassed?.(state);
    }
    const rollKey = rtd ? rtd.id + ':' + rtd.seconds : '';
    if (rollKey !== activeRoll) {
      activeRoll = rollKey;
      getSession?.()?.applyChaos?.(rtd ? rtdEffect(rtd.id) : null);
    }
    if (!vote && !rtd) { root.hidden = true; root.replaceChildren(); return; }
    root.hidden = false;
    const bits = [];
    if (rtd) bits.push(`<p class="casual-roll">${escapeHTML(rtd.name)} · ${rtd.seconds}s</p>`);
    if (vote?.kind === 'map' && vote.status === 'open') {
      bits.push(`<p>Map vote · ${vote.seconds}s</p>`);
      bits.push(vote.choices.map(choice => `<button type="button" data-vote="${escapeHTML(choice.id)}"${vote.you === choice.id ? ' disabled' : ''}>${escapeHTML(choice.name)} · ${choice.votes}</button>`).join(''));
    } else if (vote?.kind === 'kick' && vote.status === 'open') {
      bits.push(`<p>Kick ${escapeHTML(vote.target)}? ${vote.yes}/${vote.need} · ${vote.seconds}s</p>`);
      bits.push(`<button type="button" data-vote="yes"${vote.you ? ' disabled' : ''}>Yes</button>`);
    } else if (vote?.status === 'passed' && vote.winner) bits.push(`<p>Next map: ${escapeHTML(vote.winner.name)}</p>`);
    else if (vote?.status === 'failed') bits.push('<p>Vote failed.</p>');
    const html = bits.join('');
    if (root.dataset.html !== html) {
      root.dataset.html = html;
      root.innerHTML = html;
      root.querySelectorAll('[data-vote]').forEach(button => button.addEventListener('click', () => {
        const choice = button.dataset.vote;
        send({ type: 'vote', action: choice === 'yes' ? 'yes' : 'cast', choice });
      }));
    }
  }

  const off = matchmaking.subscribe(paint);
  const onCommand = event => {
    const effect = event.detail || {};
    const name = effect.name;
    const parts = String(effect.arg || '').trim().split(/\s+/).filter(Boolean);
    if (name === 'rtd') send({ type: 'rtd' });
    else if (name === 'rtd_force') send({ type: 'vote', action: 'rtd_force', effect: parts[0] || '' });
    else if (name === 'votemap') send({ type: 'vote', action: 'end' });
    else if (name === 'votekick') send({ type: 'vote', action: 'kick', target: parts[0] || '' });
    else if (name === 'vote') send({ type: 'vote', action: parts[0] === 'yes' ? 'yes' : 'cast', choice: parts[0] || '' });
    else if (name === 'callvote') {
      if ((parts[0] || 'map').toLowerCase() === 'kick') send({ type: 'vote', action: 'kick', target: parts[1] || '' });
      else send({ type: 'vote', action: 'end' });
    }
  };
  doc.addEventListener('codcity:chaos-command', onCommand);
  return () => { off(); doc.removeEventListener('codcity:chaos-command', onCommand); root.remove(); };
}
