// cod.city menu shown after a channel's Start: the shared pearl wordmark on top, a right-aligned
// list on the left with a dark selection bar, the highlighted item's description under it,
// the party (or lobby) on the right, and along the bottom a scrolling ticker over the button
// prompts: Back (B), Stats (+) and Social (−), like the Wiimote's buttons. Multiplayer adds Find Match, searching and lobby screens
// driven by a matchmaking state (see matchmaking.mjs). Works with mouse, keyboard, gamepad
// and a Wiimote pointer (A clicks, B backs out).
import { cityWordmark } from './brand.mjs';
import { MAX_RANK } from './profile.mjs';
import { menuTickerTrackMarkup, updateMenuTicker } from './menu-ticker.mjs';
import { playerStatRows, zombieRecordRows } from './player-stats.mjs';
import { mapPickerMarkup, mapPreviewMarkup } from './map-previews.mjs';
import { menuCaps } from './menu-case.mjs';
import { pillsMarkup, pillsPoppedText } from './game/zombie-pills.mjs';
import { socialMenu, socialParty } from './social/panel.mjs';
import { shouldRenderPlayerEmblem, trustedEmblem } from './social/emblem-gate.mjs';
import { bindMuteClicks, muteChipMarkup } from './game/personal-mute.mjs';
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
export const clockText = seconds => { const s = Math.max(0, Math.floor(seconds || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

const button = name => '<i class="cod-btn cod-btn-' + ({ '+': 'plus', '−': 'minus' }[name] ?? name.toLowerCase()) + '" aria-hidden="true">' + name + '</i>';
const item = (key, label, desc, attrs = '') => '<button class="cod-item" data-key="' + key + '" data-desc="' + escapeHTML(desc) + '"' + attrs + '><span>' + escapeHTML(menuCaps(label)) + '</span>' + button('A') + '</button>';
const option = (key, label, desc, id, entries, current) => '<label class="cod-item cod-option" data-key="' + key + '" data-desc="' + escapeHTML(desc) + '"><span>' + escapeHTML(menuCaps(label)) + ':</span><select id="' + id + '">' +
  entries.map(entry => '<option value="' + escapeHTML(entry.id) + '"' + (String(entry.id) === String(current) ? ' selected' : '') + '>' + escapeHTML(menuCaps(entry.name)) + '</option>').join('') + '</select>' + button('A') + '</label>';
const back = (label = 'Back', desc = 'Return to the previous menu.') => item('back', label, desc, ' id="back-button" data-sfx="back"');

export function verifiedBoards(data, zombies) {
  if (!data || data.loading) return '<div class="cod-records" role="status">Loading verified standings…</div>';
  if (data.error) return '<div class="cod-records" role="status">' + escapeHTML(data.error) + '</div>';
  const groups = zombies ? (data.zombies ?? []).map((rows, i) => [i === 0 ? 'Solo' : (i + 1) + ' players', rows]) : [['Team Deathmatch', data.tdm ?? []], ['Free-for-All', data.ffa ?? []]];
  const header = zombies ? ['Place', 'Squad', 'Completed rounds', 'Time'] : ['Place', 'Player', 'Rating', 'Wins'];
  return '<div class="cod-records" tabindex="0" role="region" aria-label="Dedicated standings">' + groups.map(([title, rows]) => '<section><h2>' + escapeHTML(title) + '</h2>' + (rows.length ? '<table><thead><tr>' + header.map(c => '<th scope="col">' + c + '</th>').join('') + '</tr></thead><tbody>' + rows.map((row, i) => '<tr>' + (zombies ? [i + 1, row.players.map(p => p.name).join(' · '), row.completedRounds, clockText(row.ticks / 60)] : [i + 1, row.name, row.rating, row.wins]).map(c => '<td>' + escapeHTML(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>' : '<p>No verified results yet.</p>') + '</section>').join('') + '</div>';
}

function screenMarkup(view) {
  const { mode, screen, mm, playlist } = view;
  const classRows = view.loadout ? view.classesLocked ? item('class-locked', 'Create a class · Level 4', 'Unlocks at level 4. Rookie loadout equipped.', ' disabled') : option('class', 'Class', '', 'lobby-class', view.classes, view.selectedClass) +
    item('create-class', 'Create a class', 'Edit your custom classes.', ' id="edit-loadout"') : '';
  const mapRow = mode.id === 'coop' ? option('map', 'Campaign', 'Choose the campaign to play.', 'map-select', view.maps, view.map.id) :
    item('map', 'Map: ' + view.map.name, 'Preview and choose a map.', ' id="map-browse" data-go="maps"');
  const play = '<button id="play-button" class="cod-item" data-key="play" data-desc="' + escapeHTML(view.launch.status) + '"' + (view.launch.disabled ? ' disabled' : '') + '><span>' + escapeHTML(menuCaps(view.launch.label)) + '</span>' + button('A') + '</button>';
  const test = view.testToggle ? '<label class="cod-check"><input type="checkbox" id="test-unlimited-points"' + (view.testToggle.checked ? ' checked' : '') + '> Test build: unlimited points</label>' : '';

  if (view.overlay) return overlayMarkup(view);
  if(screen==='pills'&&mode.id==='zombies')return {header:'PiLLS',rows:back(),info:[],extra:pillsMarkup(view.pills)};
  if (screen === 'maps') return { header:'SELECT MAP', rows:back(), info:[], extra:mapPickerMarkup(view.maps,view.map.id) };
  if (screen === 'notice') {
    const rows = (mm.signInRequired ? item('signin', 'Sign in', 'Sign in with iLL (Steam, Xbox or PSN) to play online.', ' data-signin') : '') + back();
    return { header: mm.signInRequired ? 'SIGN IN' : 'MATCHMAKING', rows, info: [mm.note || view.notice || (mm.signInRequired ? 'Online matches need an iLL sign-in.' : 'The matchmaking server isn’t answering. Try again later.')] };
  }
  // Local play: split screen for 2-4 players on this PC, one controller each (local-join.mjs).
  if (screen === 'local' && view.local) {
    const local = view.local, mp = mode.id === 'multiplayer';
    const start = '<button class="cod-item" data-key="local-start" data-local-start data-desc="Start with everyone who joined."' + (local.ready ? '' : ' disabled') + '><span>Start match</span>' + button('A') + '</button>';
    const wii = item('local-wii', 'Connect Wii Remotes', local.wiiSupported ? 'Pick the Wii Remotes this browser may use. Set the DolphinBar to mode 4 so each remote is its own player; modes 1–3 only drive the keyboard-and-mouse player as a pointer.' : 'Wii Remotes need WebHID: use Chrome or Edge.', ' data-local-wii' + (local.wiiSupported ? '' : ' disabled'));
    const rows = start + (mp ? option('playlist', 'Game type', 'Choose the game type.', 'playlist-select', view.playlists, playlist.id) : '') + (mp ? mapRow : '') + wii + back();
    const summary = (mp ? playlist.name : 'Co-op') + ': ' + view.map.name;
    return { header: 'LOCAL PLAY', rows, info: [summary, local.note || view.notice || (local.ready ? 'Ready. Player 1 presses Start, + or Enter to begin.' : 'Press A or Start on a controller, A on a Wii Remote, or Enter on the keyboard to join.')],
      blurb: 'Wii Remotes: set the DolphinBar to mode 4 so each remote is its own player. In modes 1–3 the DolphinBar acts as a mouse pointer and can only drive the keyboard-and-mouse player.' + (mp ? ' Empty slots stay empty: bots are not in local matches yet.' : '') };
  }
  if (mode.id === 'director' && screen === 'main') {
    return { header: mode.title, rows: item('find', 'Find match', 'Join a 2–5 player DiRECTOR lobby. The host directs from overhead.', ' data-find="director"') + back(),
      info: ['10 rounds · 1 Director vs 1–4 survivors'], blurb: view.directorText };
  }
  if (mode.id !== 'multiplayer' && mode.id !== 'director' && screen === 'main' || screen === 'private') {
    const mp = mode.id === 'multiplayer';
    // Zombies and Survival can also be played online with friends (co-op playlists, MATCHMAKING.md).
    const coop = !mp && view.coop ? item('coop', 'Play co-op', view.coop.description, ' data-find="' + escapeHTML(view.coop.id) + '"') : '';
    const local = !mp && view.localPlay ? item('local', 'Local play', 'Split-screen co-op for 2–4 players on this PC.', ' data-go="local"') : '';
    const records = mode.id === 'zombies' ? item('records', 'Zombies Records', 'Personal best completed rounds, grouped by map and player count.', ' data-go-overlay="records"') : '';
    const pills=mode.id==='zombies'?item('pills','PiLLS','Dr. Naughty’s PiLL Cabinet. Roll, collect, and draw randomly in a match.',' data-go="pills"'):'';
    const rows = play + coop + local + records + pills + (mp ? option('playlist', 'Game type', 'Choose the game type.', 'playlist-select', view.playlists, playlist.id) : '') + mapRow + classRows + back();
    return { header: mp ? 'PRIVATE MATCH' : mode.title, rows, info: [(mp ? playlist.name : mode.id === 'coop' ? 'Campaign' : 'Solo') + ': ' + view.map.name, ...(mode.id==='zombies' ? ['PiLLS POPPED: '+pillsPoppedText(view.pills?.data?.pills_popped)] : [])], extra: test };
  }
  if (screen === 'servers') {
    const browser = view.browser || { rows: [], filter: 'all', filters: [], page: 0, pages: 1, note: '' };
    const selected = browser.selected;
    const filters = option('server-filter', 'Filter', 'Show all servers, chaos, 24/7, community, or favourites.', 'server-filter', browser.filters.length ? browser.filters : [{ id: 'all', name: 'All servers' }], browser.filter);
    const rows = (browser.rows || []).map(server => item('sv-' + server.id, server.title, server.mode + ' · ' + server.map + ' · ' + server.players + '/' + server.maxPlayers + (server.ping ? ' · ' + server.ping + ' ms' : ''), ' data-server="' + escapeHTML(server.id) + '"')).join('');
    const paging = (browser.pages > 1 ? item('server-prev', 'Previous page', 'Previous servers.', ' data-server-page="-1"' + (browser.page <= 0 ? ' disabled' : '')) + item('server-next', 'Next page', 'Next servers.', ' data-server-page="1"' + (browser.page + 1 >= browser.pages ? ' disabled' : '')) : '');
    const actions = item('server-join', 'Join server', selected ? 'Connect to ' + selected.title + '.' : 'Highlight a server first.', ' data-server-join' + (selected ? '' : ' disabled')) +
      item('server-fav', selected && browser.favourite ? 'Unfavourite' : 'Favourite', 'Keep this server on this device.', ' data-server-fav' + (selected ? '' : ' disabled')) +
      item('server-refresh', 'Refresh', 'Ask the directory again.', ' data-server-refresh');
    return { header: 'SERVERS', rows: filters + (rows || item('server-empty', 'No servers', browser.note || 'None match this filter.', ' disabled')) + paging + actions + back(),
      info: [browser.note || (browser.total ? browser.total + ' servers' : 'Matchmaking stays on Find Match.'), selected ? selected.players + '/' + selected.maxPlayers + ' · ' + (selected.ping ? selected.ping + ' ms' : 'ping —') : ''],
      blurb: 'Find Match is still there. This list is extra.' };
  }
  if (screen === 'find') {
    const rows = view.playlists.map(entry => item('pl-' + entry.id, entry.name, entry.description, ' data-find="' + escapeHTML(entry.id) + '"')).join('') + back();
    return { header: 'FIND MATCH', rows, info: [mm.unavailable ? 'Matchmaking: Offline' : 'Matchmaking: Online'] };
  }
  if (screen === 'searching') {
    return { header: 'FINDING MATCH', rows: item('cancel', 'Cancel', 'Stop searching.', ' data-cancel'),
      info: ['Searching for players<span class="cod-dots" aria-hidden="true"></span>', '<span data-timer="elapsed">' + clockText(mm.elapsed) + '</span>' + (mm.need > 0 ? ' · ' + mm.need + ' more needed' : '')], raw: true };
  }
  if (screen === 'lobby') {
    const timer = mm.phase === 'starting' ? 'Starting…' : mm.countdown !== null ? 'Match begins in <span data-timer="countdown">' + clockText(mm.countdown) + '</span>' : escapeHTML(mm.note || 'Waiting for players');
    return { header: mode.id === 'multiplayer' ? playlist.name.toUpperCase() : mode.title, rows: classRows + item('leave', 'Leave lobby', 'Leave this lobby and go back.', ' data-leave'),
      info: [timer, mm.map ? 'Map: ' + escapeHTML(mm.map.name) : '', mm.test ? 'Test lobby: bots fill the slots' : ''], raw: true };
  }
  const rows = (view.developerHost ? item('dev-host', 'Host a game', 'Choose a deployed map and run it in this browser. No dedicated server slot.', ' data-go="private"') : '') +     item('find', 'Find match', 'Pick a game mode and quickly join a casual match online.', ' data-go="find"') +
    item('servers', 'Server browser', 'Community and official servers. Map, mode, players, ping, and tags.', ' data-go="servers"') +
    item('private', 'Private match', 'Set up your own match: game type, map and class.', ' data-go="private"') +
    (view.localPlay ? item('local', 'Local play', 'Split-screen versus for 2–4 players on this PC.', ' data-go="local"') : '') +
    (view.loadout ? item('create-class', view.classesLocked ? 'Create a class · Level 4' : 'Create a class', 'Edit your custom classes.', ' id="edit-loadout"' + (view.classesLocked ? ' disabled' : '')) : '') +
    item('barracks', 'Barracks', 'Your profile, rank and stats.', ' data-barracks') + back();
  return { header: mode.title, rows, info: [mm.unavailable ? 'Matchmaking: Offline' : 'Matchmaking: Online'] };
}

// Stats (+) and Social (−) open over whatever screen is showing; matchmaking keeps running.
function overlayMarkup(view) {
  const { profile, overlay, social = {} } = view;
  if (overlay === 'leaderboards') return { header: 'VERIFIED ZOMBIES', rows: back('Close'), info: ['Kino der Toten · Dedicated-server records', 'Separate boards for solo, duos, trios and four players.'], extra: verifiedBoards(view.competitive, true), blurb: 'Completed rounds first; fastest completion breaks ties. These are round records, not a skill rating.' };
  if (overlay === 'records') {
    const records = zombieRecordRows(profile.zombieRecords), groups = new Map();
    for (const row of records) {
      const key = row.map + ' · ' + (row.partySize === 1 ? 'Solo' : row.partySize + ' players');
      if (!groups.has(key)) groups.set(key, []);
      if (groups.get(key).length < 5) groups.get(key).push(row);
    }
    const tables = [...groups].map(([title, rows]) => '<section><h2>' + escapeHTML(title) + '</h2><table><thead><tr><th scope="col">Place</th><th scope="col">Player</th><th scope="col">Rounds completed</th><th scope="col">Kills</th></tr></thead><tbody>' +
      rows.map((r, i) => '<tr><td>' + (i + 1) + '</td><td>' + escapeHTML(r.name) + '</td><td>' + r.rounds + '</td><td>' + r.kills + '</td></tr>').join('') + '</tbody></table></section>').join('');
    return { header: 'ZOMBIES RECORDS', rows: item('leaderboards', 'Verified Leaderboards', 'Results recorded by the dedicated server, separate from this device.', ' data-go-overlay="leaderboards"') + back('Close'), info: ['Personal records · This device', 'Highest completed round first. Assisted runs excluded.'],
      extra: '<div class="cod-records" tabindex="0" role="region" aria-label="Personal Zombies records">' + (tables || '<p>Finish an unassisted round to set your first record.</p>') + '</div>',
      blurb: 'Global winners will require verified results; these are your local runs, not a public leaderboard.' };
  }
  if (overlay === 'stats') {
    const cells = [['Shared Rank', profile.level], ['XP', profile.xp + (profile.next ? ' / ' + profile.next : '')], ...playerStatRows(profile)];
    return { header: 'STATS', rows: item('inventory', 'Inventory & Prestige', 'Owned Omerta cosmetics. Prestige at rank ' + MAX_RANK + '.', ' data-inventory') + item('records', 'Zombies Records', 'Your best runs on this device.', ' data-go-overlay="records"') + back('Close', 'Close your stats.'), info: ['Device stats · Detailed tracking starts with this update.'],
      extra: '<dl class="cod-stats" tabindex="0" aria-label="Player statistics">' + cells.map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + escapeHTML(value) + '</dd></div>').join('') + '</dl>' };
  }
  if (overlay === 'clan') {
    const field = '<label class="cod-item cod-option cod-field" data-key="clan-tag" data-desc="Up to 4 letters or numbers. It shows before your name in lobbies."><span>Clan tag:</span><input id="clan-tag" maxlength="4" autocomplete="off" spellcheck="false" value="' + escapeHTML(profile.clan) + '"></label>';
    return { header: profile.clan ? 'CLAN' : 'CREATE A CLAN', rows: field + item('clan-save', 'Save', 'Save your clan tag.', ' data-clan-save') + back(), info: [social.note ?? ''] };
  }
  return socialMenu(view) || socialMenu({ ...view, overlay: 'social' });
}

function partyMarkup(view) {
  const card = socialParty(view);
  if (card) return card;
  const { mm, profile, screen } = view;
  // profile.emblem is markup from emblemSVG. Other emblems come from an
  // opt-in profile and still pass the hide and personal-mute gate.
  const emblem = entry => {
    const yours = !!entry.you;
    const mark = yours ? (trustedEmblem(profile.emblem) || '') : trustedEmblem(view.social?.marks?.[entry.id] || '');
    const show = shouldRenderPlayerEmblem({ id: entry.id, you: yours, name: entry.name, clan: entry.clan, publicId: entry.publicId });
    return '<span class="cod-emblem" aria-hidden="true">' + (show ? mark : '') + '</span>';
  };
  const row = entry => '<li class="' + (entry.you ? 'is-you' : '') + '">' + emblem(entry) + '<span>' + (entry.clan ? '[' + escapeHTML(entry.clan) + '] ' : '') + escapeHTML(entry.name) + '</span>' +
    (entry.you ? '' : muteChipMarkup(entry)) +
    (entry.role === 'director' ? '<em>Director</em>' : entry.host ? '<em>Host</em>' : '') + '<i class="cod-rank" aria-hidden="true"></i><b>' + entry.level + '</b></li>';
  if (screen === 'local' && view.local) {
    const card = s => '<li class="local-slot' + (s.open ? ' is-open' : '') + '"' + (s.color ? ' style="--slot-color:' + escapeHTML(s.color) + '"' : '') + '><b>P' + (s.slot + 1) + '</b><span>' +
      (s.open ? 'Press A / Start to join' : escapeHTML(s.label)) + '</span><small>' + escapeHTML(s.open ? s.name : s.status) + '</small>' +
      (s.open ? '' : '<button type="button" class="local-remove" data-local-remove="' + s.slot + '" aria-label="Remove player ' + (s.slot + 1) + '">×</button>') + '</li>';
    return '<h3>' + view.local.slots.filter(s => !s.open).length + ' of 4 players joined.</h3><ol class="local-slots">' + view.local.slots.map(card).join('') + '</ol>';
  }
  if (screen === 'servers' && view.browser?.selected) {
    const server = view.browser.selected;
    const lines = [['Map', server.map], ['Mode', server.mode], ['Players', server.players + '/' + server.maxPlayers], ['Ping', server.ping ? server.ping + ' ms' : '—'], ['Region', server.region || '—'], ['Tags', server.tags.join(' · ') || 'casual']];
    return '<h3>' + escapeHTML(server.title) + '</h3><div class="cod-server-detail">' + lines.map(([label, value]) => '<div><span>' + escapeHTML(label) + '</span><b>' + escapeHTML(value) + '</b></div>').join('') + '</div>';
  }
  if (screen === 'lobby' && mm.players.length) {
    const you = mm.players.find(entry => entry.you);
    const groups = mm.players.some(entry => entry.team) ? (you?.team === 'b' ? [['b', 'Your team'], ['a', 'Enemy team']] : [['a', 'Your team'], ['b', 'Enemy team']]) : [[null, mm.players.length + ' player(s) in lobby.']];
    return groups.map(([team, label]) => '<h3>' + label + '</h3><ol>' + mm.players.filter(entry => entry.team === team).map(row).join('') + '</ol>').join('');
  }
  return '<h3>1 player(s) in ' + escapeHTML(profile.name) + '’s party.</h3><ol>' + row({ name: profile.name, clan: profile.clan, level: profile.level, you: true }) + '</ol>';
}

const signatures = new WeakMap(), keyed = new WeakSet(), handlers = new WeakMap();
// Up/Down walk the list like a console menu (a D-pad mapped to arrow keys works too);
// the highlighted item's description shows under the list.
function mountKeys(root) {
  if (keyed.has(root)) return; keyed.add(root);
  root.addEventListener('keydown', event => {
    if (event.target.closest?.('.map-picker') && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) {
      const grid = event.target.closest('.map-picker'), cards = [...grid.querySelectorAll('[data-map-choice]')], index = cards.indexOf(event.target);
      if (index < 0) return;
      const columns = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? cards.length-1 : index + ({ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns}[event.key]);
      event.preventDefault(); cards[Math.max(0,Math.min(cards.length-1,next))]?.focus(); return;
    }
    // + and − on a keyboard match the Wiimote's Stats and Social buttons.
    if ((event.key === '+' || event.key === '-') && !event.target.matches('input')) { event.preventDefault(); handlers.get(root)?.[event.key === '+' ? 'stats' : 'social'](); return; }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const items = [...root.querySelectorAll('.cod-list button:not(:disabled),.cod-list select,.cod-list input')];
    const index = items.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    items[(index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length].focus({ preventScroll: true });
  });
  const describe = event => {
    const node = event.target.closest?.('.cod-list [data-desc]'), target = root.querySelector('[data-desc-target]');
    if (node && target) target.textContent = node.dataset.desc;
  };
  root.addEventListener('focusin', describe);
  root.addEventListener('pointerover', describe);
}

export function renderCodMenu(root, view, actions) {
  const { mm } = view;
  const sig = JSON.stringify({ ...view, mm: { ...mm, elapsed: 0, countdown: mm.countdown === null ? null : 0 } });
  if (signatures.get(root) === sig) {
    updateMenuTicker(root.querySelector('.cod-ticker-track'), view.version, view.profile, view.pulse);
    root.querySelectorAll('[data-timer]').forEach(node => { node.textContent = clockText(mm[node.dataset.timer]); });
    return;
  }
  signatures.set(root, sig);
  handlers.set(root, actions);
  mountKeys(root);
  bindMuteClicks(root);
  const focusedKey = root.contains(root.ownerDocument.activeElement) ? root.ownerDocument.activeElement.closest('[data-key]')?.dataset.key : null;
  const { header, rows, info, raw, blurb, extra = '' } = screenMarkup(view);
  const lines = info.filter(Boolean).map(line => '<p>' + (raw ? line : escapeHTML(line)) + '</p>').join('');
  const { profile } = view;
  const ticker = menuTickerTrackMarkup(view.version,profile);
  root.innerHTML = '<div class="cod-menu" data-tone="' + view.mode.tone + '" data-screen="' + (view.overlay ?? view.screen) + '">' +
    '<section class="cod-column">' + cityWordmark('cod-brand') + '<h1 class="cod-header">' + escapeHTML(menuCaps(header)) + '</h1>' +
    (view.catalogError ? '<p class="catalog-notice" role="alert">' + escapeHTML(view.catalogError) + ' <button type="button" data-catalog-retry>Retry map catalog</button></p>' : '') +
    '<nav class="cod-list" aria-label="' + escapeHTML(header) + ' menu">' + rows + '</nav>' +
    '<div class="cod-info" role="status">' + lines + '</div>' +
    '<p class="cod-desc" data-desc-target>' + escapeHTML(blurb ?? '') + '</p>' + extra + '</section>' +
    '<aside class="cod-party" aria-label="Party">' + partyMarkup(view) + (!view.overlay && ['private','local'].includes(view.screen) || !view.overlay && view.screen === 'main' && ['zombies','survival'].includes(view.mode.id) ? '<figure class="selected-map-preview">' + mapPreviewMarkup(view.map) + '<figcaption>' + escapeHTML(view.map.name) + '</figcaption></figure>' : '') + '</aside>' +
    '<footer class="cod-foot"><div class="cod-ticker" aria-label="Ticker"><div class="cod-ticker-track">' + ticker + '</div></div>' +
    '<nav class="cod-prompts" aria-label="Buttons"><button type="button" data-menu-back data-sfx="back">' + button('B') + 'Back</button>' +
    '<button type="button" data-menu-stats data-pad-plus aria-pressed="' + (view.overlay === 'stats') + '">' + button('+') + 'STATS</button>' +
    '<button type="button" data-menu-social data-pad-minus aria-pressed="' + (view.overlay === 'social' || view.overlay === 'clan' || String(view.overlay || '').startsWith('social-')) + '">' + button('−') + 'SOCiAL</button></nav></footer></div>';
  const on = (selector, event, fn) => root.querySelectorAll(selector).forEach(node => node.addEventListener(event, fn));
  updateMenuTicker(root.querySelector('.cod-ticker-track'), view.version, profile, view.pulse);
  // The first render often happens before showModal(), when layout width is zero.
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => {
    if (root.isConnected) updateMenuTicker(root.querySelector('.cod-ticker-track'), view.version, profile, view.pulse);
  });
  on('#play-button', 'click', actions.play);
  on('[data-catalog-retry]', 'click', () => actions.retryCatalog?.());
  on('#back-button,[data-menu-back]', 'click', actions.back);
  on('#playlist-select', 'change', event => actions.playlist(event.target.value));
  on('#map-select', 'change', event => actions.map(event.target.value));
  on('[data-map-choice]', 'click', event => actions.map(event.currentTarget.dataset.mapChoice));
  on('[data-pill-roll]','click',()=>actions.pillRoll?.());
  on('[data-pill-refresh]','click',()=>actions.pillRefresh?.());
  on('.map-art img', 'error', event => event.target.remove());
  on('.map-art img', 'load', event => event.target.previousElementSibling?.setAttribute('hidden',''));
  on('#lobby-class', 'change', event => actions.cls(Number(event.target.value)));
  on('#edit-loadout', 'click', actions.editClass);
  on('[data-barracks]', 'click', actions.barracks);
  on('[data-inventory]', 'click', () => actions.inventory?.());
  on('#test-unlimited-points', 'change', event => actions.testToggle(event.target.checked));
  on('[data-go]', 'click', event => actions.go(event.currentTarget.dataset.go));
  on('#server-filter', 'change', event => actions.serverFilter?.(event.target.value));
  on('[data-server]', 'click', event => actions.serverSelect?.(event.currentTarget.dataset.server));
  on('[data-server-page]', 'click', event => actions.serverPage?.(Number(event.currentTarget.dataset.serverPage)));
  on('[data-server-join]', 'click', () => actions.serverJoin?.());
  on('[data-server-fav]', 'click', () => actions.serverFav?.());
  on('[data-server-refresh]', 'click', () => actions.serverRefresh?.());
  on('[data-find]', 'click', event => actions.find(event.currentTarget.dataset.find));
  on('[data-cancel]', 'click', actions.cancel);
  on('[data-leave]', 'click', actions.leave);
  on('[data-signin]', 'click', actions.signIn);
  on('[data-menu-stats]', 'click', actions.stats);
  on('[data-menu-social]', 'click', actions.social);
  on('[data-go-overlay]', 'click', event => actions.overlay(event.currentTarget.dataset.goOverlay));
  on('[data-invite]', 'click', actions.invite);
  on('[data-local-start]', 'click', () => actions.localStart?.());
  on('[data-local-wii]', 'click', () => actions.localWii?.());
  on('[data-local-remove]', 'click', event => actions.localRemove?.(Number(event.currentTarget.dataset.localRemove)));
  on('[data-social-action]', 'click', event => {
    const detail = { ...event.currentTarget.dataset };
    if (detail.socialAction === 'comment') detail.value = root.querySelector('#social-comment')?.value || '';
    if (detail.socialAction === 'send') detail.value = root.querySelector('#social-chat')?.value || '';
    actions.socialAct?.(detail);
  });
  on('[data-social-field]', 'change', event => actions.socialAct?.({ socialAction: 'field', field: event.target.dataset.socialField, value: event.target.value }));
  on('#social-bio', 'input', event => actions.socialAct?.({ socialAction: 'field', field: 'bio', value: event.target.value }));
  on('#social-chat', 'keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    actions.socialAct?.({ socialAction: 'send', value: event.target.value });
  });
  on('[data-clan-save]', 'click', () => actions.saveClan(root.querySelector('#clan-tag')?.value ?? ''));
  on('#clan-tag', 'keydown', event => { if (event.key === 'Enter') { event.preventDefault(); actions.saveClan(event.target.value); } });
  if (focusedKey) focusCodMenu(root, focusedKey);
}

export function focusCodMenu(root, key = null) {
  const target = (key && root.querySelector('[data-key="' + key + '"]')) ?? root.querySelector('.map-card[aria-pressed=true]') ?? root.querySelector('.cod-list button:not(:disabled),.cod-list select,.cod-list input');
  (target?.matches('label') ? target.querySelector('select,input') : target)?.focus({ preventScroll: true });
}
