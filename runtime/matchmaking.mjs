// Matchmaking + lobby + in-match relay for /api/matchmaking (see MATCHMAKING.md).
// Protocol fields follow the web thread's menu contract exactly; additions are
// optional fields only (role, matchId, relay, playlist.teams echo).
// The relay forwards small validated JSON between members of one match; it
// never carries or serves asset data.
import { randomUUID } from 'node:crypto';
import { chatText, ownedTokens, relayNameStyle, sameChatTeam } from '../web/game/chat-protocol.mjs';
import { validPresentationChunk } from '../web/game/match-presentation.mjs';
import { directorCommand, directorActionResult, directorVoiceSignal } from '../web/game/director-protocol.mjs';
import { voiceSignal } from '../web/game/voice-protocol.mjs';
import { validDirectorSnapshotPart } from '../web/game/director-snapshot.mjs';
import { streakSnapshot, streakHitMessage } from '../web/game/streak-protocol.mjs';
import { relayPlayerColor } from '../web/game/player-color.mjs';
import { acceptCrosshairCode } from '../web/game/crosshair-style.mjs';
import { acceptPlayerLook } from '../web/game/look-sync.mjs';
import { createCasualChaos } from './casual-chaos.mjs';
import { acceptClientView, thirdPersonAllowed } from '../web/game/third-person.mjs';

export const PLAYLISTS = Object.freeze({
  tdm: { id: 'tdm', name: 'Team Deathmatch', teams: true, min: 2, max: 10 },
  ffa: { id: 'ffa', name: 'Free-for-All', teams: false, min: 2, max: 10 },
  director: { id: 'director', name: 'DiRECTOR', teams: false, min: 2, max: 5, director: true },
  // Co-op (host-authoritative AI): Kino der Toten for 2-4, Survival for 2. No bot fill.
  zombies: { id: 'zombies', name: 'Zombies Co-op', teams: false, min: 2, max: 4, coop: 'zombies', map: { id: 'zombie_theater', name: 'Kino der Toten' } },
  survival_coop: { id: 'survival_coop', name: 'Survival Co-op', teams: false, min: 2, max: 2, coop: 'survival' },
});
const LOBBY_COUNTDOWN = 15, TEST_FILL_AFTER = 6, RELAY_KINDS = new Set(['state', 'shot', 'hit', 'damage', 'kill', 'respawn', 'chat', 'map_prop', 'color', 'director_place', 'director_cancel', 'director_result', 'director_budget', 'director_action', 'sector_action', 'director_action_result', 'director_voice', 'voice', 'coop', 'zsnap', 'zhit', 'zresult', 'points', 'mpbots', 'mpbot_event', 'mpbot_hit', 'mpstreak', 'mpstreak_hit', 'gun']);
// Co-op channel (co-op playlists only): the host relays AI snapshots (zsnap) and
// awarded points; clients send their shots on actors to the host (zhit);
// coop carries world events (doors, box, revives, downs) to everyone.
// Multiplayer bots (mp-bot-match.mjs): the host runs them and relays snapshots and match
// events; members send their shots on bots to the host.
export const MP_BOT_KINDS = Object.freeze({ mpbots: { from: 'host', to: 'all' }, mpbot_event: { from: 'host', to: 'all' }, mpbot_hit: { from: 'any', to: 'host' } });
export const COOP_KINDS = Object.freeze({ zsnap: { from: 'host', to: 'all' }, points: { from: 'host', to: 'all' }, zresult: { from: 'host', to: 'all' }, zhit: { from: 'any', to: 'host' }, coop: { from: 'any', to: 'all' } });

// DiRECTOR placement channel (host-authoritative, MATCHMAKING.md): the
// director requests, the host (which runs the AI module) decides and spawns.
// sender role and routing per kind; fields are validated strictly here.
export const DIRECTOR_KINDS = Object.freeze({
  director_place: { from: 'director', to: 'host' },
  director_cancel: { from: 'director', to: 'host' },
  director_result: { from: 'host', to: 'all' },
  director_budget: { from: 'host', to: 'all' },
  director_action: { from: 'director', to: 'host' },
  sector_action: { from: 'player', to: 'host' },
  director_action_result: { from: 'host', to: 'all' },
});
export const DIRECTOR_ENTITIES = Object.freeze(['zombie', 'soldier', 'juggernaut', 'dog', 'chopper', 'trap', 'mysterybox']);
export const DIRECTOR_REASONS = Object.freeze(['budget', 'invalid_position', 'cooldown', 'limit', 'unknown_kind', 'not_ready', 'cancelled', 'invalid']);
const REQ = /^[A-Za-z0-9_-]{1,16}$/, CLASSNAME = /^[a-z0-9_]{1,48}$/;
const coord = v => Number.isFinite(v) && Math.abs(v) <= 65536;
const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
// Returns the normalized payload, or null when the message is malformed.
export function validateDirectorMessage(kind, d) {
  if (!d || typeof d !== 'object') return null;
  if (kind === 'director_action') return directorCommand(d);
  if (kind === 'sector_action') return directorCommand(d, true);
  if (kind === 'director_action_result') return directorActionResult(d);
  if (kind === 'director_place') {
    if (!REQ.test(d.req ?? '') || !DIRECTOR_ENTITIES.includes(d.kind) || !CLASSNAME.test(d.classname ?? '') || !Array.isArray(d.origin) || d.origin.length !== 3 || !d.origin.every(coord) || !Number.isFinite(d.yaw) || !int(d.cost, 100000)) return null;
    return { req: d.req, kind: d.kind, classname: d.classname, origin: d.origin.slice(), yaw: ((d.yaw % 360) + 360) % 360, cost: d.cost };
  }
  if (kind === 'director_cancel') return REQ.test(d.req ?? '') ? { req: d.req } : null;
  if (kind === 'director_result') {
    if (!REQ.test(d.req ?? '') || typeof d.ok !== 'boolean') return null;
    if (d.ok && !(Number.isInteger(d.handle) && d.handle >= 1)) return null;
    if (!d.ok && !DIRECTOR_REASONS.includes(d.reason)) return null;
    const out = { req: d.req, ok: d.ok, ...(d.ok ? { handle: d.handle } : { reason: d.reason }) };
    if (int(d.cost, 100000)) out.cost = d.cost;
    if (d.budget && int(d.budget.points, 10000000)) out.budget = { points: d.budget.points };
    return out;
  }
  if (kind === 'director_budget') {
    if (!int(d.points, 10000000) || !(Number.isFinite(d.income) && d.income >= 0 && d.income <= 100000) || !int(d.max, 10000000)) return null;
    return { points: d.points, income: d.income, max: d.max };
  }
  return null;
}
const BOT_NAMES = ['Woods', 'Mason', 'Hudson', 'Reznov', 'Bowman', 'Weaver', 'Kravchenko', 'Steiner', 'Dragovich'];
const clean = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max) : '';

export function createMatchmaking({ readyMaps = () => [], testFill = () => false, chatEmotes = async () => [], now = () => Date.now(), random = Math.random, targetRank = null, maxPlayers = null, immune = () => false, publicQueue = false } = {}) {
  const clients = new Map(), lobbies = new Map();
  const chaos = createCasualChaos({ now, random, readyMaps, immune, maxPlayers });
  let rotation = 0;
  const pickMap = (p = null) => {
    const locked = !p?.coop && !p?.director ? chaos.lockedMap() : null;
    if (locked) return locked;
    if (p?.map) return { ...p.map };
    const maps = readyMaps(p);
    if (!maps.length) return null;
    const m = maps[rotation++ % maps.length];
    return { id: m.id, name: m.name };
  };

  function allowsThirdPerson(client, lobby) {
    return thirdPersonAllowed({
      ranked: !!(client?.rankedRequest || lobby?.ranked),
      publicMatch: publicQueue === true,
      enabled: chaos.rules.thirdPerson,
    });
  }
  function stateFor(client) {
    const lobby = client.lobbyId ? lobbies.get(client.lobbyId) : null, playlist = PLAYLISTS[client.playlist?.id] ?? null;
    const room = playlist ? chaos.cap(playlist) : 0;
    const base = { phase: client.phase, playlist: client.playlist ?? null, players: [], need: playlist?.min ?? 0, max: lobby?.max || room, elapsed: 0, countdown: null, map: null, note: client.note ?? '', test: false, thirdPersonAllowed: allowsThirdPerson(client, lobby) };
    if (client.phase === 'searching') return chaos.decorate(client, null, { ...base, elapsed: Math.floor((now() - client.searchStart) / 1000), players: [publicPlayer(client, client)], need: Math.max(0, base.need - 1) });
    if (!lobby) return base;
    return chaos.decorate(client, lobby, { ...base, players: lobby.members.map(m => publicPlayer(m, client)), need: Math.max(0, playlist.min - lobby.members.length), max: lobby.max || room,
      countdown: lobby.countdownEnd ? Math.max(0, Math.ceil((lobby.countdownEnd - now()) / 1000)) : null, map: lobby.map, note: lobby.note, test: lobby.test,
      matchId: lobby.matchId ?? undefined });
  }
  const publicPlayer = (m, viewer) => {
    const row = { id: m.id, name: m.profile.name, clan: m.profile.clan, level: m.profile.level, team: m.team, you: m.id === viewer.id, host: m.host, role: m.role };
    if (!m.bot && Number.isInteger(m.pc)) row.pc = m.pc;
    if (!m.bot && m.crosshair) row.crosshair = m.crosshair;
    if (!m.bot && m.st != null) row.st = m.st;
    if (!m.bot && m.hd && m.hd !== 'outfit') row.hd = m.hd;
    return row;
  };
  function shareCrosshair(client, code) {
    const accepted = acceptCrosshairCode(code);
    if (!accepted || client.crosshair === accepted) return;
    client.crosshair = accepted;
    client.crosshairOnSnapshot = '';
    const lobby = client.lobbyId ? lobbies.get(client.lobbyId) : null;
    if (!lobby) { push(client); return; }
    broadcast(lobby);
    if (!lobby.matchId) return;
    for (const member of lobby.members) {
      if (member === client || member.bot || member.conn.closed) continue;
      member.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: 'player_info', data: { crosshair: accepted }, t: now() });
    }
  }
  function relayLook(client, look) {
    const lobby = client.lobbyId ? lobbies.get(client.lobbyId) : null;
    client.st = look.st;
    client.hd = look.hd;
    client.lookKey = `${look.st ?? ''}|${look.hd}`;
    client.lookAt = now();
    client.lookPending = null;
    if (lobby?.matchId) {
      const data = { st: look.st, hd: look.hd };
      for (const member of lobby.members) if (member !== client && !member.bot && !member.conn.closed) member.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: 'player_info', data, t: now() });
    }
    if (lobby) broadcast(lobby); else push(client);
  }
  function shareLook(client, message) {
    if (client.bot) return;
    const look = acceptPlayerLook(message);
    if (!look) return;
    const key = `${look.st ?? ''}|${look.hd}`;
    if (client.lookKey === key && !client.lookPending) return;
    if (now() - (client.lookAt ?? -Infinity) < 40) { client.lookPending = look; return; }
    relayLook(client, look);
  }
  function flushLooks() {
    for (const client of clients.values()) if (client.lookPending && now() - (client.lookAt ?? -Infinity) >= 40) relayLook(client, client.lookPending);
  }
  const push = client => { if (!client.bot && !client.conn.closed) client.conn.send({ type: 'state', ...stateFor(client) }); };
  const broadcast = lobby => lobby.members.forEach(push);

  function assignTeams(lobby) {
    const p = PLAYLISTS[lobby.playlist.id];
    lobby.members.forEach((m, i) => { m.host = i === 0; m.team = p.teams ? (i % 2 ? 'b' : 'a') : null; m.role = p.director ? (i === 0 ? 'director' : 'player') : 'player'; });
  }
  function joinLobby(client, lobby) {
    client.phase = 'lobby'; client.lobbyId = lobby.id; client.note = ''; lobby.members.push(client); assignTeams(lobby); refreshCountdown(lobby); broadcast(lobby);
  }
  function refreshCountdown(lobby) {
    const p = PLAYLISTS[lobby.playlist.id];
    if (lobby.members.length >= p.min) {
      if (!lobby.map) lobby.map = pickMap(p);
      if (!lobby.map) { lobby.countdownEnd = null; lobby.note = 'Waiting for a ready multiplayer map'; return; }
      lobby.note = ''; lobby.countdownEnd ??= now() + LOBBY_COUNTDOWN * 1000;
    } else { lobby.countdownEnd = null; lobby.note = `Need ${p.min - lobby.members.length} more`; }
  }
  function createLobby(playlist, members, test = false) {
    const lobby = { id: randomUUID(), playlist, members: [], countdownEnd: null, map: null, note: '', test, matchId: null, startedAt: null, max: chaos.cap(playlist), region: '', vote: null };
    lobbies.set(lobby.id, lobby);
    for (const m of members) { m.phase = 'lobby'; m.lobbyId = lobby.id; lobby.members.push(m); }
    chaos.prepareLobby(lobby, playlist);
    assignTeams(lobby); refreshCountdown(lobby); broadcast(lobby); return lobby;
  }
  function leave(client) {
    const lobby = client.lobbyId ? lobbies.get(client.lobbyId) : null;
    client.phase = 'idle'; client.lobbyId = null; client.note = '';
    if (lobby) {
      lobby.members = lobby.members.filter(m => m !== client);
      if (lobby.matchId && lobby.playlist.id === 'director' && (client.host || !lobby.members.some(m => m.role === 'player'))) {
        for (const member of lobby.members) { member.phase = 'idle'; member.lobbyId = null; member.note = 'Director match closed: a required player disconnected.'; push(member); }
        lobbies.delete(lobby.id); return;
      }
      if (!lobby.members.some(m => !m.bot)) lobbies.delete(lobby.id);
      else { if (!lobby.matchId || lobby.playlist.id !== 'director') assignTeams(lobby); if (!lobby.matchId) refreshCountdown(lobby); broadcast(lobby); }
    }
  }

  // Bot names never repeat within a lobby; a suffix extends the pool if needed.
  function botNames(count) {
    const pool = [...BOT_NAMES], out = [];
    for (let i = 0; i < count; i++) {
      if (pool.length) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
      else out.push(`${BOT_NAMES[i % BOT_NAMES.length]} ${Math.floor(i / BOT_NAMES.length) + 1}`);
    }
    return out;
  }
  function validProfile(p) { return { name: clean(p?.name, 24) || 'Player', clan: clean(p?.clan, 6), level: Number.isInteger(p?.level) && p.level >= 0 && p.level <= 1000 ? p.level : 1 }; }
  function relay(client, message) {
    const lobby = client.lobbyId ? lobbies.get(client.lobbyId) : null;
    if (lobby?.matchId && message.kind === 'appearance') {
      if (!validPresentationChunk(message.data)) return;
      const {seq,parts,part,chunk}=message.data;
      for(const m of lobby.members) if(m!==client&&!m.bot&&!m.conn.closed) m.conn.send({type:'relay',matchId:lobby.matchId,from:client.id,kind:'appearance',data:{seq,parts,part,chunk},t:now()});
      return;
    }
    if (!lobby?.matchId || !RELAY_KINDS.has(message.kind) || typeof message.data !== 'object' || message.data === null || Array.isArray(message.data)) return;
    if (message.kind === 'map_prop') {
      const { type, id } = message.data;
      const part = message.data?.part;
      if (!(lobby.map?.id === 'mp_nuked' && type === 'mannequin' && /^mannequin:\d{1,2}$/.test(id) && ['head', 'arm_left', 'arm_right'].includes(part) || lobby.map?.id === 'mp_firingrange' && type === 'target' && /^brush:\d{1,3}$/.test(id))) return;
      if (now() - (client.mapPropAt ?? -Infinity) < 45) return;
      client.mapPropAt = now();
      for (const m of lobby.members) if (m !== client && !m.bot && !m.conn.closed) m.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: 'map_prop', data: type === 'mannequin' ? { type, id, part } : { type, id }, t: now() });
      return;
    }
    if (message.kind === 'color') {
      const pc = relayPlayerColor(message.data);
      if (pc == null || pc === client.pc || now() - (client.pcAt ?? -Infinity) < 40) return;
      client.pc = pc; client.pcAt = now();
      for (const m of lobby.members) if (m !== client && !m.bot && !m.conn.closed) m.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: 'color', data: { pc }, t: now() });
      return;
    }
    if (message.kind === 'chat') {
      const text = chatText(message.data.text), channel = message.data.channel;
      if (!text || !['all', 'team'].includes(channel) || now() - (client.chatAt ?? -Infinity) < 700 || client.chatPending) return;
      client.chatAt = now(); client.chatPending = true;
      // Identity, team, and entitlement come from the server, never the payload.
      Promise.resolve().then(() => chatEmotes(client.account ? { ...client.account, verified: true } : null)).catch(() => []).then(library => {
        if (!lobby.members.includes(client) || client.lobbyId !== lobby.id || client.conn.closed) return;
        const data = { channel, text, name: client.profile.name, emotes: ownedTokens(text, library) };
        const nameStyle = relayNameStyle(message.data.nameStyle);
        if (nameStyle) data.nameStyle = nameStyle;
        for (const m of lobby.members) if (!m.bot && !m.conn.closed && (channel === 'all' || sameChatTeam(lobby.playlist.id, client, m))) m.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: 'chat', data, t: now() });
      }).finally(() => { client.chatPending = false; });
      return;
    }
    if (message.kind === 'voice') {
      const data = voiceSignal(message.data);
      if (!data) return;
      const stamps = client.voiceAt ?? (client.voiceAt = []);
      while (stamps.length && now() - stamps[0] > 1000) stamps.shift();
      if (stamps.length >= 160) return;
      stamps.push(now());
      const target = lobby.members.find(member => member.id === data.to && member !== client && !member.bot);
      if (!target || target.conn.closed) return;
      target.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: 'voice', data, t: now() });
      return;
    }
    if (message.kind === 'director_voice') {
      if (lobby.playlist.id !== 'director') return;
      const data = directorVoiceSignal(message.data), target = data && lobby.members.find(m => m.id === data.to);
      if (!target || target === client || (client.role !== 'director' && target.role !== 'director') || (data.type === 'offer' && client.role !== 'director') || (['answer', 'ready'].includes(data.type) && target.role !== 'director')) return;
      if (!target.bot && !target.conn.closed) target.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: message.kind, data, t: now() });
      return;
    }
    const coop = COOP_KINDS[message.kind];
    if (coop) {
      if ((!PLAYLISTS[lobby.playlist.id]?.coop && lobby.playlist.id !== 'director') || (coop.from === 'host' && !client.host)) return;
      // Director world events are host-only. Survivors cannot spoof damage,
      // sector power, rewards or phase transitions through the generic channel.
      if (lobby.playlist.id === 'director' && ((message.kind === 'coop' && !client.host) || (message.kind === 'zhit' && client.role !== 'player'))) return;
      const chunked = lobby.playlist.id === 'director' && message.kind === 'zsnap';
      if (chunked && !validDirectorSnapshotPart(message.data)) return;
      const data = chunked ? { seq: message.data.seq, part: message.data.part, parts: message.data.parts, chunk: message.data.chunk } : JSON.parse(JSON.stringify(message.data, (k, v) => typeof v === 'number' ? (Number.isFinite(v) ? v : 0) : typeof v === 'string' ? v.slice(0, 64) : v));
      const targets = coop.to === 'host' ? lobby.members.filter(m => m.host && m !== client) : lobby.members.filter(m => m !== client);
      for (const m of targets) if (!m.bot && !m.conn.closed) m.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: message.kind, data, t: now() });
      return;
    }
    const bots = MP_BOT_KINDS[message.kind];
    if (message.kind === 'mpstreak' || message.kind === 'mpstreak_hit') {
      if (PLAYLISTS[lobby.playlist.id]?.coop || lobby.playlist.id === 'director') return;
      const snapshot = message.kind === 'mpstreak';
      const data = snapshot ? streakSnapshot(message.data, owner => owner === client.id || (client.host && /^bot\d{1,3}$/.test(owner))) : streakHitMessage(message.data);
      if (!data) return;
      const field = snapshot ? 'streakAt' : 'streakHitAt';
      if (now() - (client[field] ?? -Infinity) < (snapshot ? 70 : 40)) return;
      client[field] = now();
      const targets = snapshot ? lobby.members.filter(m => m !== client) : lobby.members.filter(m => m !== client && (/^bot\d{1,3}$/.test(data.owner) ? m.host : m.id === data.owner));
      for (const m of targets) if (!m.bot && !m.conn.closed) m.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: message.kind, data, t: now() });
      return;
    }
    if (bots) {
      if (PLAYLISTS[lobby.playlist.id]?.coop || lobby.playlist.id === 'director' || (bots.from === 'host' && !client.host)) return;
      const data = JSON.parse(JSON.stringify(message.data, (k, v) => typeof v === 'number' ? (Number.isFinite(v) ? v : 0) : typeof v === 'string' ? v.slice(0, 64) : v));
      const targets = bots.to === 'host' ? lobby.members.filter(m => m.host && m !== client) : lobby.members.filter(m => m !== client);
      for (const m of targets) if (!m.bot && !m.conn.closed) m.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: message.kind, data, t: now() });
      return;
    }
    const director = DIRECTOR_KINDS[message.kind];
    if (director) {
      // DiRECTOR only, sender role enforced, strict fields, routed by role.
      if (lobby.playlist.id !== 'director') return;
      if (director.from === 'director' ? client.role !== 'director' : director.from === 'player' ? client.role !== 'player' : !client.host) return;
      const data = validateDirectorMessage(message.kind, message.data);
      if (!data) {
        // A malformed request is answered to the director so its UI can recover.
        if (message.kind === 'director_place' && REQ.test(message.data.req ?? '')) client.conn.send({ type: 'relay', matchId: lobby.matchId, from: 'server', kind: 'director_result', data: { req: message.data.req, ok: false, reason: 'invalid' }, t: now() });
        return;
      }
      const targets = director.to === 'host' ? lobby.members.filter(m => m.host) : lobby.members.filter(m => m !== client);
      for (const m of targets) if (!m.bot && !m.conn.closed) m.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: message.kind, data, t: now() });
      return;
    }
    const rawCrosshair = message.kind === 'state' && typeof message.data?.crosshair === 'string' ? message.data.crosshair : '';
    let data = JSON.parse(JSON.stringify(message.data, (k, v) => k === 'crosshair' && message.kind === 'state' ? undefined : typeof v === 'number' ? (Number.isFinite(v) ? v : 0) : typeof v === 'string' ? v.slice(0, 64) : v));
    if (message.kind === 'state' && data && Object.prototype.hasOwnProperty.call(data, 'pc')) {
      const pc = relayPlayerColor({ pc: data.pc });
      if (pc == null || pc === client.pc || now() - (client.pcAt ?? -Infinity) < 40) delete data.pc;
      else { client.pc = pc; client.pcAt = now(); data.pc = pc; }
    }
    if (message.kind === 'state' && data) {
      const sent = acceptCrosshairCode(rawCrosshair);
      if (sent && sent !== client.crosshair) { client.crosshair = sent; client.crosshairOnSnapshot = ''; }
      if (client.crosshair && client.crosshair !== client.crosshairOnSnapshot) {
        data.crosshair = client.crosshair;
        client.crosshairOnSnapshot = client.crosshair;
      }
    }
    // A camera claim is not a view origin. Third person never adds entities,
    // and a client cannot turn the mode on by itself.
    if (data && typeof data === 'object') data = acceptClientView(data, { allowed: false }).data;
    // Kill frames are client reports. They are relayed to other players and
    // are not counted toward account XP.
    for (const m of lobby.members) if (m !== client && !m.bot && !m.conn.closed) m.conn.send({ type: 'relay', matchId: lobby.matchId, from: client.id, kind: message.kind, data, t: now() });
  }

  const BAN_MS = 15 * 60 * 1000;
  const bans = new Map();
  function banned(linkId) {
    const until = bans.get(linkId);
    if (!until) return false;
    if (until <= now()) { bans.delete(linkId); return false; }
    return true;
  }
  function listPlayers() {
    return [...clients.values()].filter(client => !client.bot).map(client => ({
      id: client.id, name: client.profile.name, phase: client.phase,
      matchId: (client.lobbyId && lobbies.get(client.lobbyId)?.matchId) || null,
    }));
  }
  function settleChaos() {
    chaos.tick(lobbies.values(), {
      drop: (target, notice) => drop(target, notice),
      applyMap: (lobby, map) => {
        lobby.map = { id: map.id, name: map.name };
        lobby.matchId = null;
        lobby.startedAt = null;
        lobby.countdownEnd = now() + 8000;
        lobby.note = `Next map: ${map.name}`;
        for (const member of lobby.members) if (!member.bot) member.phase = 'lobby';
      },
    });
  }
  function drop(client, notice) {
    if (!client) return;
    if (notice && !client.bot && !client.conn.closed) client.conn.send({ type: 'announce', text: notice });
    leave(client);
    clients.delete(client.conn);
    if (!client.bot && !client.conn.closed) client.conn.close(4000);
  }
  function findPlayer(query) {
    const text = String(query ?? '').trim();
    const lower = text.toLowerCase();
    const matches = [...clients.values()].filter(client => !client.bot && client.account?.linkId && (client.id === text || client.account.linkId.toLowerCase() === lower || client.profile.name.toLowerCase() === lower));
    if (!matches.length) return { error: 'That player is not on this server.' };
    const accounts = new Set(matches.map(client => client.account.linkId.toLowerCase()));
    if (accounts.size > 1) return { error: 'That name is not unique. Use the id from players.' };
    const linkId = matches[0].account.linkId.toLowerCase();
    const sockets = [...clients.values()].filter(client => !client.bot && client.account?.linkId && client.account.linkId.toLowerCase() === linkId);
    return { client: sockets[0], clients: sockets };
  }
  // Live effect only. The web process checks the role, then calls apply.
  // Ban drops the connection and refuses that account on this process for
  // 15 minutes. It is not stored past a restart. persisted stays false so a
  // replacement module can record a real ban.
  const commands = {
    players: listPlayers,
    async apply(command = {}) {
      const action = command.action;
      if (action === 'players') return { ok: true, players: listPlayers() };
      if (action === 'announce') {
        const text = String(command.text ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200);
        if (!text) return { ok: false, error: 'Announcement is empty.' };
        for (const client of clients.values()) if (!client.bot && !client.conn.closed) client.conn.send({ type: 'announce', text });
        return { ok: true, text };
      }
      if (action === 'end') {
        const actor = [...clients.values()].find(client => client.account?.linkId && client.account.linkId === command.actor?.linkId);
        const lobby = actor?.lobbyId ? lobbies.get(actor.lobbyId) : null;
        if (!lobby) return { ok: false, error: 'Join a match on this server before ending it.' };
        const members = [...lobby.members];
        for (const member of members) if (!member.bot && !member.conn.closed) member.conn.send({ type: 'announce', text: 'An admin ended this match.' });
        for (const member of members) drop(member);
        return { ok: true, text: 'Match ended.', matchId: lobby.matchId || null };
      }
      if (action === 'resolve') {
        const found = findPlayer(command.target);
        if (found.error) return { ok: false, error: found.error };
        const account = found.client.account || {};
        return { ok: true, action: 'resolve', linkId: account.linkId, steamId: account.steamId || account.steamid64 || '', name: found.client.profile.name };
      }
      if (action === 'unban') {
        const id = String(command.target || '');
        if (id) bans.delete(id);
        return { ok: true, action: 'unban', linkId: id };
      }
      if (action === 'kick' || action === 'ban') {
        const found = findPlayer(command.target);
        if (found.error) return { ok: false, error: found.error };
        const targets = found.clients?.length ? found.clients : [found.client];
        const { name } = targets[0].profile;
        const linkId = targets[0].account.linkId;
        if (typeof targetRank === 'function' && command.checkTargetRank !== false) {
          let verdict = null;
          try {
            verdict = await targetRank({ linkId, name, steamId: targets[0].account?.steamId || targets[0].account?.steamid64 || '', actor: command.actor || null, action });
          } catch {
            return { ok: false, error: 'That account could not be checked. The action was refused.' };
          }
          if (!verdict?.ok) return { ok: false, error: verdict?.error || 'That rank is equal or higher.' };
        }
        const notice = action === 'ban' ? 'You are banned from this server.' : 'You were kicked from this server.';
        for (const client of targets) drop(client, notice);
        if (action === 'ban') {
          bans.set(linkId, now() + BAN_MS);
          return { ok: true, action: 'ban', name, linkId, persisted: false, ttlMs: BAN_MS, text: `Banned ${name} for 15 minutes.` };
        }
        return { ok: true, name, linkId, text: `Kicked ${name}.` };
      }
      return { ok: false, error: 'Unknown admin action.' };
    },
  };

  return {
    connect(conn, { local = false, account = null } = {}) {
      const steam = String(account?.steamId || account?.steamid64 || '');
      const verifiedAccount = account?.verified === true && /^[0-9a-f-]{36}$/i.test(account.linkId || '') ? {
        linkId: account.linkId,
        name: clean(account.name, 24) || 'Omerta player',
        steamId: /^7656119[0-9]{10}$/.test(steam) ? steam : '',
      } : null;
      if (verifiedAccount && banned(verifiedAccount.linkId)) {
        try { conn.send({ type: 'announce', text: 'You are banned from this server.' }); } catch { /* already closed */ }
        conn.close(4000);
        return null;
      }
      const client = { id: randomUUID(), conn, phase: 'idle', playlist: null, profile: validProfile(account ? { name: account.name, level: account.level } : {}), lobbyId: null, searchStart: 0, team: null, host: false, role: 'player', note: '', local, account: verifiedAccount };
      clients.set(conn, client); push(client); return client;
    },
    message(conn, message) {
      const client = clients.get(conn); if (!client) return;
      if (message.type === 'search') {
        // Casual fill only. A ranked flag or ranked_ playlist id is the same
        // queue. Region is a soft preference; population fills the rest.
        // Level is stored for the lobby list and is never a match key.
        if (client.phase !== 'idle') return;
        client.rankedRequest = message.ranked === true || message.playlist?.ranked === true || /^ranked(?:_|$)/.test(String(message.playlist?.id ?? ''));
        const p = PLAYLISTS[chaos.normalizePlaylistId(message)]; if (!p) return;
        client.playlist = { id: p.id, teams: p.teams };
        client.region = chaos.regionOf(message);
        client.profile = validProfile(client.account ? { ...message.profile, name: client.account.name } : message.profile);
        const open = chaos.pickLobby([...lobbies.values()], p, client);
        if (open) return joinLobby(client, open);
        // Earliest searcher first: they host (and direct, in DiRECTOR).
        const waiting = [...clients.values()].filter(c => c !== client && c.phase === 'searching' && c.playlist?.id === p.id).sort((x, y) => x.searchStart - y.searchStart);
        if (waiting.length + 1 >= p.min) return void createLobby(client.playlist, [...waiting.slice(0, chaos.cap(p) - 1), client]);
        client.phase = 'searching'; client.searchStart = now(); client.note = ''; push(client);
      } else if (message.type === 'cancel') { if (client.phase === 'searching') { client.phase = 'idle'; push(client); } }
      else if (message.type === 'leave') { leave(client); push(client); }
      else if (message.type === 'player_info') {
        const keys = Object.keys(message).filter(key => key !== 'type');
        if (keys.length && keys.every(key => key === 'st' || key === 'hd')) shareLook(client, message);
        else if (keys.length === 1 && keys[0] === 'crosshair') shareCrosshair(client, message.crosshair);
      }
      else if (message.type === 'vote' || message.type === 'rtd') {
        const lobby = client.lobbyId ? lobbies.get(client.lobbyId) : null;
        chaos.handle(client, lobby, message);
        settleChaos();
        if (lobby && lobbies.has(lobby.id)) broadcast(lobby); else push(client);
      }
      else if (message.type === 'relay') relay(client, message);
      // players, kick, ban, end, and announce are not socket messages. A client
      // frame cannot apply them; the signed web request is the only path.
    },
    disconnect(conn) { const client = clients.get(conn); if (!client) return; leave(client); clients.delete(conn); },
    // Once per second: search timers, local test fill, lobby countdowns.
    tick() {
      flushLooks();
      for (const c of clients.values()) {
        if (c.phase !== 'searching') continue;
        if (c.local && !PLAYLISTS[c.playlist.id]?.coop && !PLAYLISTS[c.playlist.id]?.director && testFill(c) && now() - c.searchStart >= TEST_FILL_AFTER * 1000) {
          const p = PLAYLISTS[c.playlist.id], names = botNames(p.min - 1 + Math.min(3, p.max - p.min));
          const bots = names.map(name => ({ id: randomUUID(), bot: true, profile: { name, clan: 'BOT', level: 1 + Math.floor(random() * 50) }, conn: { closed: true }, phase: 'lobby' }));
          createLobby(c.playlist, [c, ...bots], true);
        } else push(c);
      }
      settleChaos();
      for (const lobby of lobbies.values()) {
        if (lobby.countdownEnd && !lobby.matchId && now() >= lobby.countdownEnd) { lobby.matchId = randomUUID(); lobby.startedAt = now(); lobby.members.forEach(m => { m.phase = 'starting'; }); }
        broadcast(lobby);
      }
    },
    // This process relays client frames. It does not simulate kills, rounds,
    // or objectives, and bot lobbies are filled here. None of that is account
    // XP. The arguments are ignored so a browser result cannot award any.
    verifiedResult() {
      return null;
    },
    get stats() { return { clients: clients.size, lobbies: lobbies.size }; },
    banned,
    botNames,
    findAccount(query) {
      const found = findPlayer(query);
      if (found.error) return found;
      const account = found.client.account || {};
      return { linkId: account.linkId || '', steamId: account.steamId || account.steamid64 || '', name: found.client.profile.name };
    },
    unban(linkId) { return bans.delete(linkId); },
    chaos,
    commands,
  };
}
