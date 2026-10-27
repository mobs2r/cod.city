// Shelf depth, optional menu ambience, and the live status line.
// Ambience is off until a player turns it on. It is a very quiet low-passed
// Kenney interface whoosh, not a noise bed.
// Icons: Kenney Game Icons, CC0. Project: Illicit / cod.city.
import { KENNEY_ICON_SHAPES } from './emblem/kenney-icons.mjs';
import { startKenney } from './kenney-audio.mjs';

const AMBIENCE_KEY = 'cod.city.menu-ambience';
const STAR = KENNEY_ICON_SHAPES['icon-star'];

function sky(doc) {
  const shell = doc.getElementById('game-shell');
  if (!shell || shell.querySelector('.menu-sky')) return;
  const root = doc.createElement('div');
  root.className = 'menu-sky';
  root.setAttribute('aria-hidden', 'true');
  const shift = doc.createElement('div');
  shift.className = 'menu-sky-shift';
  const glow = doc.createElement('span');
  glow.className = 'menu-sky-glow';
  const glowB = doc.createElement('span');
  glowB.className = 'menu-sky-glow menu-sky-glow-b';
  shift.append(glow, glowB);
  const ns = 'http://www.w3.org/2000/svg';
  for (let i = 0; i < 7; i++) {
    const svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '-0.4 -0.4 0.8 0.8');
    svg.setAttribute('class', 'menu-mote');
    svg.style.setProperty('--i', String(i));
    const path = doc.createElementNS(ns, 'path');
    path.setAttribute('d', STAR?.d || '');
    path.setAttribute('fill', 'currentColor');
    svg.append(path);
    shift.append(svg);
  }
  root.append(shift);
  shell.prepend(root);
  const reduced = doc.defaultView.matchMedia('(prefers-reduced-motion: reduce)');
  doc.defaultView.addEventListener('pointermove', event => {
    if (reduced.matches || event.pointerType === 'touch') return;
    const x = (event.clientX / doc.defaultView.innerWidth - .5) * 18;
    const y = (event.clientY / doc.defaultView.innerHeight - .5) * 12;
    shift.style.transform = 'translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,0)';
  }, { passive: true });
}

function ambience(doc, getContext) {
  const footer = doc.querySelector('.home-footer');
  if (!footer) return { enter() {}, stop() {} };
  const button = doc.createElement('button');
  button.type = 'button';
  button.id = 'menu-ambience';
  button.className = 'menu-ambience';
  button.textContent = 'Ambience';
  footer.append(button);
  let enabled = false, armed = false, source = null, tries = 0, timer = 0;
  try { enabled = doc.defaultView.localStorage?.getItem(AMBIENCE_KEY) === 'on'; } catch { enabled = false; }
  const quiet = () => {
    const body = doc.body.classList;
    return body.contains('in-game') || body.contains('in-match') || body.contains('match-loading');
  };
  const stopSource = () => {
    doc.defaultView.clearTimeout(timer); tries = 0;
    try { source?.stop(); } catch { /* already stopped */ }
    source = null;
  };
  const paint = () => {
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', enabled ? 'Menu ambience on' : 'Menu ambience off');
  };
  const start = () => {
    if (!armed || !enabled || quiet() || source) return;
    const context = getContext?.();
    if (!context) return;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 720; filter.Q.value = .7;
    filter.connect(context.destination);
    source = startKenney(context, 'scroll', { volume: 0.03, loop: true, playbackRate: 0.62, destination: filter });
    if (!source && tries < 8) { tries += 1; timer = doc.defaultView.setTimeout(start, 450); }
    else tries = 0;
  };
  const apply = () => { paint(); if (!enabled || quiet()) stopSource(); else start(); };
  button.addEventListener('click', () => {
    enabled = !enabled;
    try { doc.defaultView.localStorage?.setItem(AMBIENCE_KEY, enabled ? 'on' : 'off'); } catch { /* this visit only */ }
    apply();
  });
  doc.addEventListener('pointerdown', () => { if (enabled) start(); }, { capture: true });
  new MutationObserver(apply).observe(doc.body, { attributes: true, attributeFilter: ['class'] });
  paint();
  return { enter() { armed = true; if (enabled) start(); }, stop() { enabled = false; apply(); button.remove(); } };
}

export function mountMenuLife(doc = document, { getContext } = {}) {
  sky(doc);
  const live = doc.createElement('p');
  live.id = 'menu-live';
  live.className = 'menu-live';
  live.setAttribute('role', 'status');
  const pager = doc.querySelector('.channel-page-nav');
  if (pager) pager.before(live); else doc.querySelector('.channel-stage')?.append(live);
  const sound = ambience(doc, getContext);
  return {
    enter() { sound.enter(); },
    show(lines) {
      const text = (Array.isArray(lines) ? lines : []).filter(line => typeof line === 'string' && line).join(' · ');
      if (live.textContent !== text) live.textContent = text;
    },
  };
}
