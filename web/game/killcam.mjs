// Killcam card. Reuses the playercard markup and emblem renderer from the
// customization menu (custom-playercard / playercard-emblem / emblemSVG).

import { emblemSVG, normalizeCustomization } from '../customization.mjs';
import { EMBLEM_SHAPES } from '../emblem/emblem-shapes.mjs';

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

export function playercardMarkup(card, { prefix = 'killcam' } = {}) {
  const value = normalizeCustomization(card);
  const name = value.playercard.name || 'Player';
  const clan = value.playercard.clan;
  return `<div class="custom-playercard" data-playercard><div class="playercard-emblem">${emblemSVG(value, [], prefix)}</div><div><b>${escape(name)}</b><small>${clan ? '[' + escape(clan) + ']' : 'cod.city'}</small></div></div>`;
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
    show({ card, weapon: used = '', headline = 'KILLCAM' } = {}) {
      active = true; weapon = used || '';
      root.hidden = false;
      root.querySelector('[data-killcam-kicker]').textContent = headline;
      root.querySelector('[data-killcam-card]').innerHTML = playercardMarkup(card ?? killerCard({}), { prefix: 'killcam' + Math.floor(Math.random() * 999) });
      root.querySelector('[data-killcam-weapon]').textContent = weapon ? weaponTitle(used) : '';
    },
    hide() { active = false; root.hidden = true; },
    dispose() { root.remove(); active = false; },
  };
}
