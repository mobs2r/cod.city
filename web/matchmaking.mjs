// Matchmaking client for the multiplayer menus.
// The menu only ever sees `state` snapshots; a transport turns intents into them.
// Until the game server exposes its WebSocket lobby, `stubTransport` fills a
// clearly labelled test lobby with bots so the screens can be built and tested.
//
// state: { phase: 'idle'|'searching'|'lobby'|'starting', playlist, players, need, max,
//          elapsed, countdown, map, note, test }
//   players: [{ id, name, clan, level, team: 'a'|'b'|null, you, host, role? }], matchId? once starting
// intents: search({ playlist, profile }), cancel(), leave(), hold(note)

import { noteRemoteCrosshair } from './game/crosshair-sync.mjs';

export const IDLE = Object.freeze({ phase: 'idle', playlist: null, players: [], need: 0, max: 0, elapsed: 0, countdown: null, map: null, note: '', test: false, thirdPersonAllowed: false });

export function createMatchmaking({ transport = autoTransport() } = {}) {
  let state = IDLE;
  const listeners = new Set(), relays = new Set(), dedicated = new Set(), recorded = new Set(), announced = new Set();
  const emit = next => { state = Object.freeze({ ...IDLE, ...next }); listeners.forEach(fn => fn(state)); };
  const connect = current => current.connect(emit, message => {
    if (message?.kind === 'player_info' || message?.kind === 'state') noteRemoteCrosshair(message.from, message.data?.crosshair);
    relays.forEach(fn => fn(message));
  }, message => dedicated.forEach(fn => fn(message)), message => recorded.forEach(fn => fn(message)), message => announced.forEach(fn => fn(message)));
  connect(transport);
  return {
    get state() { return state; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // In-match relay (MATCHMAKING.md): the game sends and receives its own messages here.
    onRelay(fn) { relays.add(fn); return () => relays.delete(fn); },
    onDedicated(fn) { dedicated.add(fn); return () => dedicated.delete(fn); },
    onRecorded(fn) { recorded.add(fn); return () => recorded.delete(fn); },
    onAnnounce(fn) { announced.add(fn); return () => announced.delete(fn); },
    dedicated: message => transport.send(message),
    search: request => transport.send({ type: 'search', ...request }),
    cancel: () => transport.send({ type: 'cancel' }),
    leave: () => transport.send({ type: 'leave' }),
    hold: note => transport.send({ type: 'hold', note }),
    relay: (kind, data) => transport.send({ type: 'relay', kind, data }),
    send: message => transport.send(message),
    setTransport(next) { if (!next || next === transport) return; transport.close(); transport = next; connect(transport); emit(IDLE); },
    dispose: () => transport.close(),
  };
}

const BOT_NAMES = ['Bot Alpha', 'Bot Bravo', 'Bot Charlie', 'Bot Delta', 'Bot Echo', 'Bot Foxtrot', 'Bot Golf', 'Bot Hotel', 'Bot India', 'Bot Juliet', 'Bot Kilo'];

const STUB_MAPS = [{ id: 'mp_nuked', name: 'Nuketown' }, { id: 'mp_firingrange', name: 'Firing Range' }, { id: 'mp_mountain', name: 'Summit' }, { id: 'mp_array', name: 'Array' }, { id: 'mp_cosmodrome', name: 'Launch' }];

// Local stand-in: bots "join" one at a time, then a lobby counts down on the next map in the rotation.
export function stubTransport({ maps = STUB_MAPS, setTimer = globalThis.setInterval, clearTimer = globalThis.clearInterval, joinEvery = 2, lobbySeconds = 15 } = {}) {
  let emit = () => {}, timer = null, current = null, rotation = 0;
  const stop = () => { if (timer !== null) clearTimer(timer); timer = null; };
  // `need` follows the server: players still needed to start.
  const publish = () => { const { min, teams, ...state } = current; emit({ ...state, need: Math.max(0, min - current.players.length), players: current.players.map(player => ({ ...player })) }); };
  function tick() {
    current.elapsed += 1;
    if (current.phase === 'searching') {
      if (current.elapsed % joinEvery === 0 && current.players.length < current.min) {
        const index = current.players.length - 1;
        current.players.push({ id: 'bot-' + index, name: BOT_NAMES[index % BOT_NAMES.length], clan: '', level: 1 + (index * 7) % 50, team: null, you: false, host: false });
      }
      if (current.players.length >= current.min) {
        current.phase = 'lobby'; current.countdown = lobbySeconds;
        current.players.forEach((player, index) => { player.team = current.teams ? (index % 2 ? 'b' : 'a') : null; player.role = current.playlist?.id === 'director' && player.host ? 'director' : 'player'; });
      }
    } else if (current.phase === 'lobby' && current.countdown !== null) {
      current.countdown = Math.max(0, current.countdown - 1);
      if (current.countdown === 0) { current.phase = 'starting'; stop(); }
    }
    publish();
  }
  return {
    connect(fn) { emit = fn; },
    send(message) {
      if (message.type === 'search') {
        stop();
        if (message.dedicated === true) {
          current = null; emit({ ...IDLE, unavailable: true, note: 'Dedicated verification is unavailable. This request cannot use a local test lobby.' }); return;
        }
        const rawId = String(message.playlist?.id ?? '');
        const id = rawId.startsWith('ranked_') ? rawId.slice(7) : (rawId === 'ranked' || message.ranked === true && !rawId ? 'tdm' : rawId);
        const playlist = message.playlist ? { ...message.playlist, id: id || 'tdm', ranked: undefined } : { id: 'tdm', teams: true };
        const { profile = {} } = message;
        const max = playlist?.id === 'director' ? 5 : 10;
        current = { phase: 'searching', playlist: playlist ? { id: playlist.id, teams: playlist.teams !== false } : null, teams: playlist?.teams !== false, min: Math.min(6, max), max, elapsed: 0, countdown: null,
          map: maps.length ? maps[rotation++ % maps.length] : null, note: '', test: true, thirdPersonAllowed: false,
          players: [{ id: 'you', name: profile.name ?? 'Player', clan: profile.clan ?? '', level: profile.level ?? 1, team: null, you: true, host: true }] };
        publish();
        timer = setTimer(tick, 1000);
      } else if (message.type === 'cancel' || message.type === 'leave') {
        stop(); current = null; emit(IDLE);
      } else if (message.type === 'hold' && current) {
        stop(); current.phase = 'lobby'; current.countdown = null; current.note = message.note ?? ''; publish();
      }
    },
    close() { stop(); },
  };
}

// Game server lobby (MATCHMAKING.md): JSON over a WebSocket at /api/matchmaking.
// `hold` is local only: it parks the lobby with a note when this build can't launch.
export function socketTransport({ url, WebSocketImpl = globalThis.WebSocket, onUnavailable = null, authenticate = null } = {}) {
  let emit = () => {}, relay = () => {}, dedicated = () => {}, recorded = () => {}, announce = () => {}, socket = null, last = IDLE, opened = false;
  const queue = [];
  function open() {
    socket = new WebSocketImpl(url);
    socket.addEventListener('open', async () => { try { if (authenticate) { const ticket = await authenticate(); if (!ticket || socket.readyState !== 1) throw Error('Match authentication is unavailable.'); socket.send(JSON.stringify({ type: 'authenticate', ticket })); } opened = true; queue.splice(0).forEach(message => socket.send(JSON.stringify(message))); } catch { socket.close(); } });
    socket.addEventListener('message', event => {
      let message; try { message = JSON.parse(event.data); } catch { return; }
      if (message?.type === 'state') { const { type, ...state } = message; last = state; emit(state); }
      else if (message?.type === 'relay') relay(message);
      else if (message?.type === 'recorded') recorded(message);
      else if (message?.type === 'announce' && typeof message.text === 'string') announce(message);
      else if (['dedicated_ready', 'dedicated_start', 'dedicated_snapshot', 'dedicated_end', 'dedicated_status', 'dedicated_disconnected'].includes(message?.type)) dedicated(message);
    });
    socket.addEventListener('close', () => {
      dedicated({ type: 'dedicated_disconnected' });
      if (!opened && onUnavailable) { socket = null; onUnavailable(queue.splice(0)); return; }
      if (last.phase !== 'idle') { last = { ...last, phase: 'lobby', countdown: null, note: 'Lost connection to the lobby server.' }; emit(last); }
      socket = null; opened = false;
    });
  }
  return {
    connect(fn, onRelay = () => {}, onDedicated = () => {}, onRecorded = () => {}, onAnnounce = () => {}) { emit = fn; relay = onRelay; dedicated = onDedicated; recorded = onRecorded; announce = onAnnounce; },
    send(message) {
      if (message.type === 'hold') { last = { ...last, phase: 'lobby', countdown: null, note: message.note ?? '' }; emit(last); return; }
      if (!socket) open();
      if (opened && socket.readyState === 1) socket.send(JSON.stringify(message)); else queue.push(message);
    },
    close() { socket?.close(); },
  };
}

// Uses the server lobby at /api/matchmaking (MATCHMAKING.md). If it can't be reached, a
// loopback dev build falls back to the labelled bot stub; anywhere else the menu says
// matchmaking is offline.
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]', '::1'];
export function autoTransport({ location: loc = globalThis.location, WebSocketImpl = globalThis.WebSocket, matchServerUrl = null, ticket = null } = {}) {
  if (!loc || typeof WebSocketImpl !== 'function') return stubTransport();
  let emit = () => {}, relay = () => {}, dedicated = () => {}, recorded = () => {}, announce = () => {}, active;
  const fallback = pending => {
    const local = LOOPBACK.includes(loc.hostname);
    active = local ? stubTransport() : socketTransport({ url, WebSocketImpl, authenticate: ticket, onUnavailable: () => emit({ phase: 'idle', unavailable: true, note: 'The matchmaking server isn\u2019t answering. Try again later.' }) });
    active.connect(emit, relay, dedicated, recorded, announce);
    if (local) pending.forEach(message => active.send(message));
    else if (pending.some(message => message.type === 'search')) emit({ phase: 'idle', unavailable: true, note: 'The matchmaking server isn\u2019t answering. Try again later.' });
  };
  const remote = typeof matchServerUrl === 'string' && /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(matchServerUrl);
  const url = remote ? matchServerUrl.replace(/^https:/i, 'wss:') + '/api/matchmaking' : (loc.protocol === 'https:' ? 'wss://' : 'ws://') + loc.host + '/api/matchmaking';
  active = socketTransport({ url, WebSocketImpl, authenticate: remote ? ticket : null, onUnavailable: fallback });
  return {
    connect(fn, onRelay = () => {}, onDedicated = () => {}, onRecorded = () => {}, onAnnounce = () => {}) { emit = fn; relay = onRelay; dedicated = onDedicated; recorded = onRecorded; announce = onAnnounce; active.connect(fn, onRelay, onDedicated, onRecorded, onAnnounce); },
    send: message => active.send(message),
    close: () => active.close(),
  };
}
