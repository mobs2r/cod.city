// Read-only local integration smoke. Does not launch a public listener, serve
// retail assets or submit scores. Private extracted assets must already exist.
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { loadDedicatedNativeArena } from '../runtime/dedicated/native-arena.mjs';
import { createDedicatedMatch } from '../runtime/dedicated/match.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
for (const [mode, mapId] of [['tdm', 'mp_nuked'], ['zombies', 'zombie_theater']]) {
  const start = performance.now();
  const mounted = await loadDedicatedNativeArena({ root, mode, mapId });
  let match;
  try {
    const players = [{ id: 'smoke1', accountId: 'local-smoke1', name: 'Local test', team: 0 }, ...(mode === 'tdm' ? [{ id: 'smoke2', accountId: 'local-smoke2', name: 'Local test 2', team: 1 }] : [])];
    match = await createDedicatedMatch({ ...mounted, mode, mapId, players });
    const loaded = performance.now(), spawn = match.snapshot().players[0].position;
    for (let tick = 0; tick < 1200 && match.snapshot().phase === 'active'; tick++) {
      match.input('smoke1', { seq: tick, moveY: tick < 120 ? .5 : 0, fire: tick >= 180 && tick < 300, yaw: 0, pitch: 0 });
      match.step();
    }
    const state = match.snapshot();
    if (!state.players.every(p => p.position.every(Number.isFinite)) || state.phase === 'aborted' || state.eligible || state.players[0].weapon.shots < 1) throw new Error('Dedicated native smoke failed.');
    if (mode === 'zombies' && !(state.zombies.round >= 1 && state.zombies.actors.length > 0)) throw new Error('Dedicated Zombies did not spawn enemies.');
    for (const p of state.players) {
      const trace = mounted.arena.trace({ start: p.position, end: p.position, mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 });
      if (trace.startSolid || trace.allSolid) throw new Error('Dedicated player ended inside native collision.');
    }
    console.log(JSON.stringify({ mode, mapId, loadMs: Math.round(loaded - start), simulationMs: Math.round(performance.now() - loaded), tick: state.tick,
      phase: state.phase, spawn, position: state.players[0].position, shots: state.players[0].weapon.shots,
      round: state.zombies?.round ?? null, actors: state.zombies?.actors.length ?? 0, competitiveReady: state.eligible }));
  } finally { match?.dispose(); mounted.arena.dispose(); }
}
