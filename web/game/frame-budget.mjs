// Presentation scaling only: physics, input and networking keep their fixed step.
export function createFrameBudget({ maxRatio = 1.5, minRatio = .75, targetMs = 1000 / 60 } = {}) {
  const high = Math.max(.5, Math.min(2, Number.isFinite(maxRatio) ? maxRatio : 1));
  const low = Math.min(high, Math.max(.5, Number.isFinite(minRatio) ? minRatio : .75));
  let ratio = high, average = targetMs, warmup = 90, slow = 0, stable = 0, frames = 0;
  const snapshot = { targetFps: 60, averageMs: average, estimatedFps: 1000 / average, pixelRatio: ratio, minRatio: low, maxRatio: high, frames };
  return {
    sample(ms) {
      // Hidden tabs, loading stalls and clock resets must not tank resolution.
      if (!Number.isFinite(ms) || ms <= 0 || ms > 250) { slow = stable = 0; return null; }
      average += (ms - average) * .045; frames++;
      if (warmup-- > 0) return null;
      slow = average > targetMs * 1.16 ? slow + 1 : 0;
      stable = average < targetMs * 1.035 ? stable + ms : 0;
      let next = ratio;
      if (slow >= 45) next = Math.max(low, ratio - .125);
      else if (stable >= 10000) next = Math.min(high, ratio + .125);
      if (next === ratio) return null;
      ratio = next; slow = stable = 0;
      return ratio;
    },
    get state() {
      snapshot.averageMs = average; snapshot.estimatedFps = 1000 / average; snapshot.pixelRatio = ratio; snapshot.frames = frames;
      return snapshot;
    },
  };
}
