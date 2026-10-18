import { chatParts } from './chat-protocol.mjs';
import { normalizeNameStyle } from './match-presentation.mjs';

const stem = value => String(value ?? '').toLowerCase().replace(/_(?:upgraded|pap|zm|mp|sp)$/g, '').replace(/_upgraded/g, '');

// Weapon family plus an optional kill-type mark. Headshots keep the weapon icon.
export function classifyKill({ weapon = '', location = '', kind = '', mod = '' } = {}) {
  const w = stem(weapon), loc = String(location ?? '').toLowerCase(), how = `${kind} ${mod}`.toLowerCase();
  const streak = /rcxd|predator/.test(w);
  const headshot = !streak && (loc === 'head' || loc === 'helmet' || how.includes('head'));
  let family = 'rifle', label = 'Rifle';
  if (!w && !how.trim()) { family = 'world'; label = 'World'; }
  else if (streak) { family = 'explosive'; label = w.includes('predator') ? 'Predator Missile' : 'RC-XD'; }
  else if (how.includes('melee') || /knife|bowie|melee|knuckle/.test(w)) { family = 'melee'; label = 'Melee'; }
  else if (/frag|grenade|claymore|explosive|rocket|rpg|c4|mine/.test(w) || /grenade|projectile|explosive/.test(how)) { family = 'explosive'; label = 'Explosive'; }
  else if (/ray_?gun|thunder|wunder/.test(w)) { family = 'wonder'; label = 'Wonder weapon'; }
  else if (/sniper|dragunov|barrett|l96|m40|intervention/.test(w)) { family = 'sniper'; label = 'Sniper'; }
  else if (/shotgun|olympia|spas|hs10|stakeout|ithaca|rottweil/.test(w)) { family = 'shotgun'; label = 'Shotgun'; }
  else if (/hk21|rpd|m60|lmg|mg42/.test(w)) { family = 'lmg'; label = 'LMG'; }
  else if (/mp5|mp40|ak74|pm63|mpl|uzi|mac11|smg|p90|ump/.test(w)) { family = 'smg'; label = 'SMG'; }
  else if (/m1911|cz75|python|pistol|usp|deagle|makarov/.test(w)) { family = 'pistol'; label = 'Pistol'; }
  if (headshot && family !== 'world') label = `${label} headshot`;
  return { family, headshot, label };
}

const PATHS = {
  rifle: '<path d="M2 9h7l1-2h4v2h2v2H4v2H2z"/>',
  pistol: '<path d="M3 6h8v3H9v4H6V9H3z"/>',
  smg: '<path d="M2 8h6l1-2h3v2h3v2H3v2H2z"/>',
  lmg: '<path d="M1 8h8l1-2h5v2h1v3H4v2H2V10H1z"/>',
  shotgun: '<path d="M2 7h10v2H8v3H5V9H2z"/>',
  sniper: '<path d="M1 8h6l1-1h6v2H4v1H2z"/>',
  melee: '<path d="M8 2l1 7H8l-1 5H6l-1-5H4L5 2z"/>',
  explosive: '<circle cx="8" cy="9" r="3.2"/><path d="M8 5.5V3M10.2 6.2l1.4-1.4"/>',
  wonder: '<path d="M8 2l1.4 4.2L14 8l-4.6 1.2L8 14l-1.4-4.8L2 8l4.6-1.8z"/>',
  world: '<path d="M8 2v3M8 13v1M3 8H5M11 8h2M4.2 4.2l1.4 1.4M10.4 10.4l1.4 1.4M11.8 4.2l-1.4 1.4M5.6 10.4l-1.4 1.4"/>',
  headshot: '<circle cx="8" cy="7" r="2.3"/><path d="M5 13c.6-2 1.6-3 3-3s2.4 1 3 3"/>',
};

export function killIcon(kind) {
  const body = PATHS[kind] ?? PATHS.rifle;
  return `<svg viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
}

function teamColor(player) {
  if (!player) return '#d5d0c6';
  if (player.side === 'axis' || player.team === 1) return '#ffb199';
  if (player.side === 'allies' || player.team === 0) return '#9fd0ff';
  return '#e7fff4';
}

export function feedNameStyle(player) {
  const style = player?.nameStyle ? normalizeNameStyle(player.nameStyle) : null;
  return { color: style?.color || teamColor(player), font: style?.font || 'Arial' };
}

// Appends text and only the emotes the caller already approved.
export function paintRichText(parent, text, emotes = []) {
  const doc = parent.ownerDocument ?? parent;
  const parts = chatParts(String(text ?? ''), emotes);
  for (const part of parts) {
    if (typeof part === 'string') { parent.append(doc.createTextNode(part)); continue; }
    const img = doc.createElement('img');
    img.className = 'chat-emote';
    img.src = part.url; img.alt = part.code; img.title = `${part.code} · ${part.provider || 'emote'}`;
    const provider = part.provider || 'steam';
    if (img.dataset) img.dataset.provider = provider; else img.setAttribute?.('data-provider', provider);
    img.referrerPolicy = 'no-referrer'; img.decoding = 'async';
    img.addEventListener?.('error', () => {
      const fallback = doc.createTextNode(part.code);
      if (typeof img.replaceWith === 'function' && img.isConnected !== false) img.replaceWith(fallback);
    });
    parent.append(img);
  }
}

export function renderKillFeed(host, entries, players = []) {
  const doc = host.ownerDocument, byId = new Map(players.map(p => [p.id, p]));
  host.replaceChildren();
  const rows = (entries ?? []).slice(0, 6);
  host.hidden = !rows.length;
  for (const entry of rows) {
    const killer = entry.killer ? byId.get(entry.killer) : null;
    const victim = byId.get(entry.victim);
    const info = classifyKill(entry);
    const row = doc.createElement('p');
    row.className = 'kill-row';
    row.dataset.family = info.family;
    row.dataset.headshot = String(info.headshot);
    if (/rcxd|predator/.test(stem(entry.weapon))) row.dataset.streak = info.label;
    const name = (person, fallback) => {
      const el = doc.createElement('b');
      el.className = 'kill-name';
      const style = feedNameStyle(person);
      el.style.color = style.color;
      el.style.fontFamily = `"${style.font}", "Arial Narrow", Arial, sans-serif`;
      if (person?.you) el.dataset.you = 'true';
      paintRichText(el, person ? `${person.clan ? '[' + person.clan + '] ' : ''}${person.name}` : fallback, person?.emotes ?? []);
      return el;
    };
    row.append(name(killer, entry.killer ? String(entry.killer) : 'World'));
    const icon = doc.createElement('i');
    icon.className = 'kill-icon';
    icon.dataset.kind = info.family;
    icon.title = info.label;
    icon.setAttribute('aria-label', info.label);
    icon.innerHTML = killIcon(info.family) + (info.headshot ? killIcon('headshot') : '');
    row.append(icon);
    if (row.dataset.streak) {
      const tag = doc.createElement('span');
      tag.className = 'kill-streak';
      tag.textContent = info.label;
      row.append(tag);
    }
    row.append(name(victim, entry.victim ? String(entry.victim) : 'Unknown'));
    host.append(row);
  }
}
