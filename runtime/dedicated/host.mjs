import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createDedicatedMatch, readDedicatedReceipt } from './match.mjs';
import { matchReportFromDedicatedResult } from './account-award.mjs';
import { createDedicatedClock } from './clock.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Dedicated transport boundary, for an authenticated lobby supplied by the
// server. A browser cannot start a match, pick its identity, choose teams or
// submit results. Call pump() from the dedicated process's timer, not from an
// incoming message. The dedicated worker uses it independently of legacy relays.
export function createDedicatedHost({ loadArena, standings, serverName = '', now = () => performance.now(), allowDevelopment = false }) {
  let match = null, mounted = null, clock = null, loading = false, closed = false, closing = null, started = false;
  let deadline = 0, lastSnapshot = -1;
  const members = new Map(), ready = new Set();
  function send(value) {
    for (const connection of members.keys()) {
      try { if (!connection.closed) connection.send(value); else match?.abort('player_disconnected'); }
      catch { match?.abort('transport_error'); }
    }
  }
  async function finalize() {
    const state = match.snapshot(), receipt = match.receipt();
    let recorded = false, reason = state.reason, report = null;
    if (receipt && state.eligible) {
      try { recorded = (await standings.settle(receipt)).accepted; }
      catch { reason = 'standings_unavailable'; }
      // The receipt never leaves this process. The report omits xp; Omerta
      // computes it. Development coverage is not eligible, so it is not sent.
      try { report = matchReportFromDedicatedResult(readDedicatedReceipt(receipt), { server: serverName }); }
      catch { report = null; }
    } else if (receipt) reason = 'development_coverage';
    send({ type: 'dedicated_end', matchId: match.id, recorded, reason, snapshot: state });
    clock?.stop(); match.dispose(); mounted.arena.dispose(); closed = true;
    return report;
  }
  return {
    async start({ mode, mapId, roster, thirdPerson = false }) {
      if (loading || match || closed) throw new Error('Dedicated host is already used.');
      if (!Array.isArray(roster) || roster.length < (mode === 'zombies' ? 1 : 2) || roster.length > (mode === 'zombies' ? 4 : 10)
        || new Set(roster.map(p => p.account?.linkId?.toLowerCase())).size !== roster.length
        || new Set(roster.map(p => p.connection)).size !== roster.length
        || roster.some(p => p.account?.verified !== true || !UUID.test(p.account.linkId) || !p.connection?.send || p.connection.closed)) throw new Error('A unique, verified, connected roster is required.');
      if (!standings && !allowDevelopment) throw new Error('Persistent dedicated standings are required.');
      loading = true;
      const players = roster.map(({ connection, account }, index) => {
        const player = { id: randomUUID(), accountId: account.linkId.toLowerCase(), name: account.name, team: index % 2 };
        members.set(connection, player.id); return player;
      });
      try {
        mounted = await loadArena({ mode, mapId });
        if (closed || [...members.keys()].some(c => c.closed)) throw new Error('Dedicated loading was cancelled.');
        if (!allowDevelopment && mounted.arena.competitiveReady !== true) throw new Error('Dedicated map coverage is incomplete; ranked remains locked.');
        const allowThird = allowDevelopment === true && thirdPerson === true;
        match = await createDedicatedMatch({ ...mounted, mode, mapId, players, thirdPerson: allowThird });
        if (closed) throw new Error('Dedicated loading was cancelled.');
        deadline = now() + 120000;
        for (const [connection, playerId] of members) connection.send({ type: 'dedicated_ready', matchId: match.id, you: playerId, snapshot: match.clientSnapshot(playerId) });
        return match.id;
      } catch (error) { match?.dispose(); mounted?.arena.dispose(); closed = true; throw error; }
      finally { loading = false; }
    },
    message(connection, message) {
      if (closed || closing || !match || !members.has(connection) || connection.closed || !message || message.matchId !== match.id) return false;
      if (message.type === 'ready' && Object.keys(message).every(k => ['type', 'matchId', 'color'].includes(k))) {
        if (message.color !== undefined && !match.setColor(members.get(connection), message.color)) return false;
        ready.add(connection);
        if (!started && ready.size === members.size) { started = true; clock = createDedicatedClock(match, { now }); send({ type: 'dedicated_start', matchId: match.id }); }
        return true;
      }
      if (message.type === 'color' && Object.keys(message).every(k => ['type', 'matchId', 'color'].includes(k))) return match.setColor(members.get(connection), message.color);
      if (message.type === 'crosshair' && Object.keys(message).every(k => ['type', 'matchId', 'crosshair'].includes(k))) return match.setCrosshair(members.get(connection), message.crosshair);
      if (message.type !== 'input' || !started || Object.keys(message).some(k => !['type', 'matchId', 'input'].includes(k))) return false;
      return match.input(members.get(connection), message.input);
    },
    disconnect(connection) { if (members.has(connection)) { if (match) match.disconnect(members.get(connection)); else closed = true; } },
    pump() {
      if (closed || closing || !match) return closing;
      if ([...members.keys()].some(c => c.closed)) match.abort('player_disconnected');
      if (!started && now() > deadline) match.abort('loading_timeout');
      if (started) { try { clock.pump(); } catch { match.abort('simulation_error'); } }
      const state = match.snapshot();
      if (state.tick >= lastSnapshot + 3) {
        const events = match.takeEvents();
        for (const [connection, playerId] of members) {
          if (connection.closed) { match.abort('player_disconnected'); continue; }
          const snapshot = match.clientSnapshot(playerId);
          try { connection.send({ type: 'dedicated_snapshot', snapshot, events: match.visibleEvents(playerId, events, snapshot) }); }
          catch { match.abort('transport_error'); }
        }
        lastSnapshot = state.tick;
      }
      if (state.phase !== 'active') closing = finalize();
      return closing;
    },
    async dispose() {
      if (closing) return closing;
      closed = true; clock?.stop(); match?.dispose(); mounted?.arena.dispose();
    },
  };
}
