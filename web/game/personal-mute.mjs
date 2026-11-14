// Personal mute and block. This browser only. Nothing here tells the server,
// writes a table, or mutes someone because other people reported them.
// The key is the display name until the roster carries an opaque public
// handle. Two people who share a name share a mute on this browser.
const KEY = 'cod.city.personal-mute.v1';
const MAX_PLAYERS = 200;

const clean = value => String(value ?? '').replace(/[\u0000-\u001f]/g, '').trim();

export function muteKey(player) {
  const name = clean(player?.name).toLowerCase().replace(/\s+/g, ' ').slice(0, 24);
  return name;
}

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function readBag(storage) {
  try {
    const saved = JSON.parse(storage?.getItem?.(KEY) ?? 'null');
    const players = saved?.players;
    if (!players || typeof players !== 'object' || Array.isArray(players)) return {};
    const out = {};
    for (const [key, row] of Object.entries(players)) {
      if (!key || typeof row !== 'object' || !row) continue;
      const voice = row.voice === true, text = row.text === true, emblem = row.emblem === true;
      if (!voice && !text && !emblem) continue;
      out[key.slice(0, 24)] = { voice, text, emblem, name: clean(row.name).slice(0, 24), clan: clean(row.clan).slice(0, 6), at: Number.isFinite(row.at) ? row.at : 0 };
    }
    return out;
  } catch { return {}; }
}

export function createPersonalMutes(storage = null) {
  const bag = () => storage ?? (typeof globalThis !== 'undefined' ? globalThis.localStorage : null);
  let data = null;
  const listeners = new Set();
  const load = () => { data = readBag(bag()); };
  const notify = () => {
    for (const fn of listeners) { try { fn(); } catch { /* a listener cannot block the rest */ } }
    try { globalThis.dispatchEvent?.(new CustomEvent('codcity:personal-mute')); } catch { /* no window */ }
  };
  const save = () => {
    const keys = Object.keys(data);
    if (keys.length > MAX_PLAYERS) {
      keys.sort((a, b) => (data[a].at || 0) - (data[b].at || 0)).slice(0, keys.length - MAX_PLAYERS).forEach(key => { delete data[key]; });
    }
    try { bag()?.setItem?.(KEY, JSON.stringify({ version: 1, players: data })); } catch { /* private mode */ }
    notify();
  };
  const row = player => {
    if (!data) load();
    const key = muteKey(player);
    return key && data[key] ? data[key] : { voice: false, text: false, emblem: false };
  };
  return {
    key: muteKey,
    get: row,
    voiceMuted: player => row(player).voice === true,
    textMuted: player => row(player).text === true,
    hidesArt: player => row(player).emblem === true,
    toggle(which, player) {
      const key = muteKey(player);
      if (!key || !['voice', 'text', 'emblem', 'block'].includes(which)) return row(player);
      if (!data) load();
      const current = { voice: false, text: false, emblem: false, ...(data[key] || {}) };
      if (which === 'block') {
        const on = !(current.voice && current.text && current.emblem);
        current.voice = current.text = current.emblem = on;
      } else current[which] = !current[which];
      if (!current.voice && !current.text && !current.emblem) delete data[key];
      else data[key] = { voice: current.voice, text: current.text, emblem: current.emblem, name: clean(player?.name).slice(0, 24), clan: clean(player?.clan).slice(0, 6), at: Date.now() };
      save();
      return row(player);
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

export const personalMutes = createPersonalMutes();

export function viewedAppearance(appearance, player, mutes = personalMutes) {
  if (!mutes.hidesArt(player)) return appearance ?? null;
  const base = appearance && typeof appearance === 'object' ? { ...appearance } : {};
  base.charm = 'none';
  base.skin = 'standard';
  base.weaponSkins = {};
  base.operatorSkin = 'default';
  base.cape = { style: 'none', emblem: false };
  if (base.playercard && typeof base.playercard === 'object') base.playercard = { ...base.playercard, background: '' };
  base.emblem = { background: '#102319', layers: [] };
  return base;
}

export function moderateRemoteBody(body, player, mutes = personalMutes) {
  if (!body || !mutes.hidesArt(player)) return body;
  return { ...body, weaponFinish: 'standard', appearance: viewedAppearance(body.appearance, player, mutes) };
}

export function muteChipMarkup(player, mutes = personalMutes) {
  if (!muteKey(player) || player?.you || player?.bot || /^bot/i.test(String(player?.id ?? ''))) return '';
  const state = mutes.get(player);
  const blocked = state.voice && state.text && state.emblem;
  const name = escape(player.name || '');
  const clan = escape(player.clan || '');
  const id = escape(player.id || '');
  const button = (kind, label, on) => `<button type="button" class="pm-chip" data-pm="${kind}" aria-pressed="${on ? 'true' : 'false'}">${label}</button>`;
  return `<span class="pm-chips" data-pm-player data-pm-name="${name}" data-pm-clan="${clan}" data-pm-id="${id}" role="group" aria-label="Mute ${name}">${button('voice', 'Voice', state.voice)}${button('text', 'Text', state.text)}${button('emblem', 'Art', state.emblem)}${button('block', 'Block', blocked)}</span>`;
}

export function paintMuteChips(host, player, mutes = personalMutes) {
  if (!host?.querySelectorAll) return;
  const state = mutes.get(player);
  const blocked = state.voice && state.text && state.emblem;
  for (const button of host.querySelectorAll('[data-pm]')) {
    const on = button.dataset.pm === 'block' ? blocked : state[button.dataset.pm] === true;
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

function refreshArt(root, mutes) {
  if (!root?.querySelectorAll) return;
  for (const card of root.querySelectorAll('[data-art-name]')) {
    const hidden = mutes.hidesArt({ name: card.dataset.artName, clan: card.dataset.artClan || '' });
    card.classList.toggle('is-art-hidden', hidden);
    const emblem = card.querySelector?.('.playercard-emblem');
    if (emblem) emblem.hidden = hidden;
    if (card.style) card.style.backgroundImage = hidden ? 'none' : (card.dataset.artBg ? `url("${card.dataset.artBg}")` : '');
  }
}

export function ensureMuteStyle(doc) {
  if (!doc?.head || typeof doc.querySelector !== 'function' || doc.querySelector('link[data-personal-mute]')) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./player-moderation.css', import.meta.url).href;
  link.dataset.personalMute = '';
  doc.head.append(link);
}

export function bindMuteClicks(root, mutes = personalMutes) {
  if (!root?.addEventListener || root.dataset?.pmClicks) return;
  if (root.dataset) root.dataset.pmClicks = '1';
  ensureMuteStyle(root.ownerDocument);
  root.addEventListener('click', event => {
    const chip = event.target?.closest?.('[data-pm]');
    if (!chip || !root.contains(chip)) return;
    event.preventDefault();
    event.stopPropagation();
    const host = chip.closest('[data-pm-player]');
    if (!host) return;
    const player = { name: host.dataset.pmName || '', clan: host.dataset.pmClan || '', id: host.dataset.pmId || '' };
    mutes.toggle(chip.dataset.pm, player);
    paintMuteChips(host, player, mutes);
    refreshArt(root, mutes);
  });
  root.ownerDocument?.defaultView?.addEventListener?.('codcity:personal-mute', () => {
    for (const host of root.querySelectorAll?.('[data-pm-player]') ?? []) paintMuteChips(host, { name: host.dataset.pmName, clan: host.dataset.pmClan }, mutes);
    refreshArt(root, mutes);
  });
}
