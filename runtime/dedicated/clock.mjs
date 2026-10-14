import { performance } from 'node:perf_hooks';
import { DEDICATED_HZ } from './match.mjs';

// Server monotonic time only. A client timestamp or burst of input messages
// never advances a simulation. Severe stalls abort instead of fast-forwarding
// weapons/AI or awarding a record for a paused match.
export function createDedicatedClock(match, { now = () => performance.now(), maxCatchupTicks = 12 } = {}) {
  if (!Number.isInteger(maxCatchupTicks) || maxCatchupTicks < 1 || maxCatchupTicks > 60) throw new Error('Invalid dedicated catch-up budget.');
  let previous = now(), remainder = 0, stopped = false;
  return {
    pump() {
      if (stopped) return 0;
      const current = now(), elapsed = current - previous; previous = current;
      if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > maxCatchupTicks * 1000 / DEDICATED_HZ) { stopped = true; match.abort('server_clock_stall'); return 0; }
      remainder += elapsed * DEDICATED_HZ / 1000;
      const steps = Math.floor(remainder + 1e-9); remainder -= steps;
      for (let i = 0; i < steps; i++) match.step();
      return steps;
    },
    stop() { stopped = true; },
  };
}
