// Killcam card. Reuses the playercard markup and emblem renderer from the
// customization menu (custom-playercard / playercard-emblem / emblemSVG).

import { emblemSVG, normalizeCustomization } from '../customization.mjs';
import { EMBLEM_SHAPES } from '../emblem/emblem-shapes.mjs';
import { shouldRenderPlayerEmblem } from '../social/emblem-gate.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function weaponTitle(used) {
  const name = String(used || '').toLowerCase();
  if (name.includes('predator')) return 'PREDATOR MISSILE';
  if (name.includes('rcxd') || name.includes('rc-xd')) return 'RC-XD';
  return String(used).replace(/_(zm|mp)$/i, '').replaceAll('_', ' ').toUpperCase();
}

export function killerCard({ name = 'Player', clan = '', appearance = null, seed = 0 } = {}) {
  const base = normalizeCustomization(appearance ?? {});
  const shape = EMBLEM_SHAPES[Math.abs(seed) % EMBLEM_SHAPES.length] || 'circle';
  const emblem = appearance?.emblem ? base.emblem : {
    background: '#14261c',
    layers: [{ shape, color: '#d6e2b8', x: 50, y: 50, size: 42, rotation: 0, opacity: 1 }],
  };
  return normalizeCustomization({ ...base, emblem, playercard: { ...base.playercard, name: name || base.playercard.name, clan: clan || '' } });
}

const safeRoute = route => typeof route === 'string' && /^\/[a-z0-9_./-]+$/i.test(route) ? route : '';

export function playercardMarkup(card, { prefix = 'killcam', background = '', nameStyle = null, you = false } = {}) {
  const value = normalizeCustomization(card);
  const name = value.playercard.name || 'Player';
  const clan = value.playercard.clan;
  const route = safeRoute(background);
  const nameColor = typeof nameStyle?.color === 'string' && /^#[0-9a-f]{6}$/i.test(nameStyle.color) ? nameStyle.color : '';
  const nameFont = typeof nameStyle?.font === 'string' && /^[a-z][a-z0-9 -]{0,49}$/i.test(nameStyle.font) ? nameStyle.font : '';
  const nameCss = nameColor || nameFont ? ` style="${nameColor ? 'color:' + nameColor + ';' : ''}${nameFont ? 'font-family:&quot;' + escape(nameFont) + '&quot;, Arial, sans-serif;' : ''}"` : '';
  const cardCss = route ? ` style="background-image:url(&quot;${escape(route)}&quot;)"` : '';
  const emblem = shouldRenderPlayerEmblem({ you: !!you, id: you ? 'you' : prefix }) ? emblemSVG(value, [], prefix) : '';
  return `<div class="custom-playercard"${cardCss} data-playercard${route ? ' data-calling-card="true"' : ''}><div class="playercard-emblem">${emblem}</div><div><b${nameCss}>${escape(name)}</b><small>${clan ? '[' + escape(clan) + ']' : 'cod.city'}</small></div></div>`;
}

export function mountKillcam(parent) {
  const doc = parent?.ownerDocument ?? document;
  const root = doc.createElement('div');
  root.className = 'killcam-overlay';
  root.hidden = true;
  root.innerHTML = '<div class="killcam-stack"><p data-killcam-kicker>KILLCAM</p><div data-killcam-card></div><p data-killcam-weapon></p></div>';
  parent?.append(root);
  let active = false, weapon = '';
  return {
    element: root,
    get active() { return active; },
    get weapon() { return weapon; },
    show({ card, weapon: used = '', headline = 'KILLCAM', background = '' } = {}) {
      active = true; weapon = used || '';
      root.hidden = false;
      root.querySelector('[data-killcam-kicker]').textContent = headline;
      root.querySelector('[data-killcam-card]').innerHTML = playercardMarkup(card ?? killerCard({}), { prefix: 'killcam' + Math.floor(Math.random() * 999), background });
      root.querySelector('[data-killcam-weapon]').textContent = weapon ? weaponTitle(used) : '';
    },
    hide() { active = false; root.hidden = true; },
    dispose() { root.remove(); active = false; },
  };
}
