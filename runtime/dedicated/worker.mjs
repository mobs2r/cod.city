import { parentPort, workerData } from 'node:worker_threads';
import { createDedicatedHost } from './host.mjs';
import { loadDedicatedNativeArena } from './native-arena.mjs';
import { openDedicatedStandings } from './standings.mjs';

// Native loading and 60 Hz gameplay must never block HTTP, chat or sign-in.
// Receipts and the journal stay together in this worker: no JSON receipt is
// ever promoted into an authoritative capability across an IPC boundary.
const standings = workerData.directory ? await openDedicatedStandings(workerData.directory) : null;
let host = null, busy = false;
const connections = new Map();
const send = value => parentPort.postMessage(value);
parentPort.on('message', async message => {
  try {
    if (message.type === 'start') {
      if (busy) throw Error('Dedicated worker is occupied.');
      busy = true; connections.clear();
      host = createDedicatedHost({ standings, serverName: workerData.serverName || '', allowDevelopment: workerData.development,
        loadArena: options => loadDedicatedNativeArena({ ...options, root: workerData.root }) });
      const roster = message.roster.map(({ id, account }) => {
        const connection = { closed: false, send: data => {
          send({ type: 'send', id, data });
        } };
        connections.set(id, connection); return { connection, account };
      });
      // View policy is the worker's own configuration. A start message cannot
      // nominate it; that would let a client turn third person on for the match.
      await host.start({ mode: message.mode, mapId: message.mapId, roster, view: workerData.view ?? null });
    } else if (message.type === 'message') host?.message(connections.get(message.id), message.data);
    else if (message.type === 'disconnect') {
      const c = connections.get(message.id); if (c) { c.closed = true; host?.disconnect(c); }
    } else if (message.type === 'standings') {
      if (!standings) throw Error('Persistent standings are not configured.');
      const q = message.query;
      const rows = q.mode === 'zombies' ? standings.zombies(q.mapId, q.partySize, q.limit) : standings.ranked(q.mode, q.limit);
      send({ type: 'reply', request: message.request, rows });
    } else if (message.type === 'close') {
      clearInterval(timer); await host?.dispose(); await standings?.close(); parentPort.close();
    }
  } catch (error) {
    if (message.type === 'standings') send({ type: 'reply', request: message.request, error: error.message });
    else { await host?.dispose(); busy = false; send({ type: 'failed', reason: 'Dedicated simulation could not start or continue.' }); }
  }
});
let finishing = false;
const timer = setInterval(() => {
  if (!host || finishing) return;
  const completion = host.pump();
  if (completion) {
    finishing = true;
    Promise.resolve(completion).then(report => {
      host = null; busy = false; finishing = false;
      if (report && typeof report === 'object') send({ type: 'sim-report', report });
      send({ type: 'finished' });
    }, () => { host = null; busy = false; finishing = false; send({ type: 'failed', reason: 'Dedicated simulation failed.' }); });
  }
}, 1000 / 60);
send({ type: 'online' });
