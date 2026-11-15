import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { chatText, ownedTokens, relayNameStyle } from '../../web/game/chat-protocol.mjs';
import { acceptCrosshairCode } from '../../web/game/crosshair-style.mjs';
import { acceptPlayerLook } from '../../web/game/look-sync.mjs';
import { voiceSignal } from '../../web/game/voice-protocol.mjs';
import { serverViewConfig } from '../../web/game/third-person-policy.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES = { zombies: { mapId: 'zombie_theater', min: 1, max: 4 }, tdm: { mapId: 'mp_nuked', min: 2, max: 10 }, ffa: { mapId: 'mp_nuked', min: 2, max: 10 } };
export function createDedicatedService({ root, directory = null, development = false, serverName = '', view = null, chatEmotes = async () => [], onAccountAward = null, now = Date.now, workerFactory = options => new Worker(new URL('./worker.mjs', import.meta.url), options) }) {
  const members = new Map(), pending = new Map();
  function relayCrosshair(from) {
    if (!from?.crosshair || !from.playerId || !from.matchId) return;
    for (const [c, p] of members) {
      if (c.closed || p === from || !active.has(p.id) || p.matchId !== from.matchId) continue;
      c.send({ type: 'relay', matchId: from.matchId, from: from.playerId, kind: 'player_info', data: { crosshair: from.crosshair }, t: now() });
    }
  }
  function sendKnownCrosshairs(connection, to) {
    if (!to?.matchId || connection.closed) return;
    for (const [, p] of members) {
      if (p === to || !p.crosshair || !p.playerId || p.matchId !== to.matchId) continue;
      connection.send({ type: 'relay', matchId: to.matchId, from: p.playerId, kind: 'player_info', data: { crosshair: p.crosshair }, t: now() });
    }
  }
  let worker = null, online = false, busy = false, closed = false, active = new Set();
  const status = () => ({ authority: 'dedicated', available: online && development, ranked: false, persistent: !!directory,
    reason: 'Competitive coverage and browser acceptance are not yet certified.', development });
  const notice = (c, note) => { if (!c.closed) c.send({ type: 'dedicated_status', ...status(), note }); };
  function fail(reason) {
    online = false; busy = false;
    for (const [c] of members) { if (!c.closed) c.send({ type: 'dedicated_disconnected' }); notice(c, reason); }
    for (const job of pending.values()) { clearTimeout(job.timer); job.reject(Error(reason)); } pending.clear();
    active.clear();
  }
  function boot() {
    if (worker || closed) return;
    worker = workerFactory({ workerData: { root, directory, development, serverName, view: serverViewConfig(view) } });
    worker.on('message', m => {
      if (m.type === 'online') { online = true; for (const [c] of members) notice(c, 'Dedicated test server ready.'); }
      if (m.type === 'send') {
        const found = [...members].find(([, p]) => p.id === m.id);
        if (found && m.data.type === 'dedicated_ready') {
          found[1].playerId = m.data.you; found[1].matchId = m.data.matchId; found[1].team = m.data.snapshot.players.find(p => p.id === m.data.you)?.team;
          relayCrosshair(found[1]); sendKnownCrosshairs(found[0], found[1]);
          if (found[1].crosshair) worker.postMessage({ type: 'message', id: found[1].id, data: { type: 'crosshair', matchId: found[1].matchId, crosshair: found[1].crosshair } });
        }
        if (found && !found[0].closed) found[0].send(m.data);
        if (found && m.data.type === 'dedicated_ready') {
          const [conn, member] = found;
          for (const [, other] of members) {
            if (other === member || other.matchId !== member.matchId || other.playerId == null) continue;
            if (other.st == null && (!other.hd || other.hd === 'outfit')) continue;
            if (!conn.closed) conn.send({ type: 'relay', matchId: member.matchId, from: other.playerId, kind: 'player_info', data: { st: other.st ?? null, hd: other.hd ?? 'outfit' }, t: now() });
          }
          if (member.playerId != null && (member.st != null || (member.hd && member.hd !== 'outfit'))) {
            for (const [otherConn, other] of members) {
              if (other === member || other.matchId !== member.matchId || otherConn.closed) continue;
              otherConn.send({ type: 'relay', matchId: member.matchId, from: member.playerId, kind: 'player_info', data: { st: member.st ?? null, hd: member.hd ?? 'outfit' }, t: now() });
            }
          }
        }
      }
      if (m.type === 'reply') { const job = pending.get(m.request); if (job) { clearTimeout(job.timer); pending.delete(m.request); m.error ? job.reject(Error(m.error)) : job.resolve(m.rows); } }
      if (m.type === 'sim-report') Promise.resolve(onAccountAward?.(m.report)).catch(() => {});
      if (m.type === 'finished') {
        busy = false;
        for (const [c, p] of members) if (active.has(p.id)) members.delete(c);
        active.clear();
        for (const [c] of members) notice(c, 'Dedicated server ready. Waiting for another verified player…');
      }
      if (m.type === 'failed') { busy = false; active.clear(); for (const [c] of members) { if (!c.closed) c.send({ type: 'dedicated_disconnected' }); notice(c, m.reason); } members.clear(); }
    });
    worker.on('error', () => fail('Dedicated worker is unavailable.'));
    worker.on('exit', () => fail('Dedicated worker stopped.'));
  }
  function commitLook(member, look) {
    member.st = look.st; member.hd = look.hd; member.lookKey = `${look.st ?? ''}|${look.hd}`; member.lookAt = now(); member.lookPending = null;
    if (!member.matchId || member.playerId == null) return;
    const data = { st: look.st, hd: look.hd };
    for (const [connection, other] of members) if (other !== member && !connection.closed && other.matchId === member.matchId) connection.send({ type: 'relay', matchId: member.matchId, from: member.playerId, kind: 'player_info', data, t: now() });
  }
  // No eager worker on ordinary web deployments with no dedicated volume.
  if (development || directory) boot();
  return {
    get status() { return status(); },
    message(connection, message, account) {
      if (closed) return false;
      // Ranked is not a queue. A ranked flag is ignored so the casual lobby can
      // take the search. Dedicated remains the loopback development test.
      if (message.type === 'search' && (message.ranked === true || message.playlist?.ranked === true || /^ranked(?:_|$)/.test(message.playlist?.id ?? '')) && message.dedicated !== true) return false;
      if (message.type === 'search' && message.dedicated === true) {
        if (!account?.verified || !UUID.test(account.linkId)) { notice(connection, 'Sign in through Omerta Chat for dedicated play.'); return true; }
        if (!development) { notice(connection, 'The dedicated test server is not running.'); return true; }
        if (!online || busy) { notice(connection, busy ? 'Dedicated server is occupied. Try again after this match.' : 'Dedicated server is starting. Try again shortly.'); return true; }
        if (members.size >= 128 && !members.has(connection)) { notice(connection, 'Dedicated queue is full.'); return true; }
        const mode = message.playlist?.id, rules = MODES[mode]; if (!rules) { notice(connection, 'Unsupported dedicated playlist.'); return true; }
        const partySize = mode === 'zombies' ? message.partySize ?? 2 : null;
        if (mode === 'zombies' && (!Number.isInteger(partySize) || partySize < 1 || partySize > 4)) { notice(connection, 'Choose one to four survivors.'); return true; }
        if ([...members].some(([c, p]) => c !== connection && p.account.linkId.toLowerCase() === account.linkId.toLowerCase())) { notice(connection, 'This account is already queued or playing.'); return true; }
        members.set(connection, { id: randomUUID(), mode, partySize, account: { verified: true, linkId: account.linkId, name: account.name } });
        const roster = [...members].filter(([c, p]) => !c.closed && p.mode === mode && p.partySize === partySize).slice(0, partySize ?? rules.max);
        if (roster.length < (partySize ?? rules.min)) { notice(connection, 'Waiting for another verified player…'); return true; }
        busy = true; active = new Set(roster.map(([, p]) => p.id));
        for (const [c] of roster) notice(c, 'Loading the authoritative map…');
        worker.postMessage({ type: 'start', mode, mapId: rules.mapId, roster: roster.map(([, p]) => p) }); return true;
      }
      const member = members.get(connection);
      if (!member) return false;
      if (member.lookPending && now() - (member.lookAt ?? -Infinity) >= 40) commitLook(member, member.lookPending);
      if (message.type === 'player_info') {
        const keys = Object.keys(message).filter(key => key !== 'type');
        if (keys.length && keys.every(key => key === 'st' || key === 'hd')) {
          const look = acceptPlayerLook(message);
          if (!look) return true;
          const key = `${look.st ?? ''}|${look.hd}`;
          if (member.lookKey === key && !member.lookPending) return true;
          if (now() - (member.lookAt ?? -Infinity) < 40) { member.lookPending = look; return true; }
          commitLook(member, look);
          return true;
        }
        if (keys.length === 1 && keys[0] === 'crosshair') {
          const code = acceptCrosshairCode(message.crosshair);
          if (code && member.crosshair !== code) {
            member.crosshair = code;
            relayCrosshair(member);
            if (member.playerId && member.matchId && active.has(member.id)) worker?.postMessage({ type: 'message', id: member.id, data: { type: 'crosshair', matchId: member.matchId, crosshair: code } });
          }
          return true;
        }
        return true;
      }
      if (message.type === 'leave' || message.type === 'cancel') { this.disconnect(connection); return true; }
      if (message.type === 'ready' || message.type === 'input' || message.type === 'color') { if (active.has(member.id)) worker?.postMessage({ type: 'message', id: member.id, data: message }); return true; }
      if (message.type === 'relay' && message.kind === 'voice' && active.has(member.id) && member.matchId && member.playerId) {
        const data = voiceSignal(message.data);
        if (!data) return true;
        const stamps = member.voiceAt ?? (member.voiceAt = []);
        while (stamps.length && now() - stamps[0] > 1000) stamps.shift();
        if (stamps.length >= 160) return true;
        stamps.push(now());
        const target = [...members].find(([, other]) => other !== member && other.playerId === data.to && other.matchId === member.matchId);
        if (target && !target[0].closed) target[0].send({ type: 'relay', matchId: member.matchId, from: member.playerId, kind: 'voice', data, t: now() });
        return true;
      }
      if (message.type === 'relay' && message.kind === 'chat' && active.has(member.id) && member.matchId) {
        const text = chatText(message.data?.text), channel = message.data?.channel;
        if (!text || !['all', 'team'].includes(channel) || member.chatPending || now() - (member.chatAt ?? -Infinity) < 700) return true;
        member.chatPending = true; member.chatAt = now(); const matchId = member.matchId;
        Promise.resolve().then(() => chatEmotes(member.account)).catch(() => []).then(library => {
          if (members.get(connection) !== member || !active.has(member.id) || member.matchId !== matchId) return;
          const data = { text, channel, name: member.account.name, emotes: ownedTokens(text, library) };
          const nameStyle = relayNameStyle(message.data?.nameStyle);
          if (nameStyle) data.nameStyle = nameStyle;
          for (const [c, p] of members) if (!c.closed && active.has(p.id) && p.matchId === matchId && (channel === 'all' || member.mode === 'zombies' || member.id === p.id || member.mode === 'tdm' && member.team === p.team)) c.send({ type: 'relay', matchId, from: member.playerId, kind: 'chat', data, t: now() });
        }).catch(() => {}).finally(() => { member.chatPending = false; });
        return true;
      }
      // Never route client hit/score/position relays into a dedicated match.
      return active.has(member.id);
    },
    disconnect(connection) { const member = members.get(connection); if (!member) return; worker?.postMessage({ type: 'disconnect', id: member.id }); members.delete(connection); active.delete(member.id); },
    standings(query) {
      if (!online || !directory) return Promise.reject(Error('Dedicated standings are unavailable.'));
      if (pending.size >= 64) return Promise.reject(Error('Standings are busy. Try again shortly.'));
      if (!['tdm', 'ffa', 'zombies'].includes(query.mode) || !Number.isInteger(query.limit) || query.limit < 1 || query.limit > 100 || query.mode === 'zombies' && (query.mapId !== 'zombie_theater' || !Number.isInteger(query.partySize) || query.partySize < 1 || query.partySize > 4)) return Promise.reject(Error('Invalid standings query.'));
      const request = randomUUID(); return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(request); reject(Error('Standings request timed out.')); }, 15000);
        pending.set(request, { resolve, reject, timer }); worker.postMessage({ type: 'standings', request, query });
      });
    },
    async close() {
      if (closed) return;
      closed = true; fail('Dedicated service closed.');
      if (!worker) return;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Dedicated worker shutdown timed out.')), 10000);
        worker.once('exit', code => { clearTimeout(timer); code ? reject(Error('Dedicated worker shutdown failed.')) : resolve(); });
        worker.postMessage({ type: 'close' });
      });
    },
  };
}
