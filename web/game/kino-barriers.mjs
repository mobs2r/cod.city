// Kino windows following maps/_zombiemode_blockers.gsc (Wii revision):
// blocker_init (22 exterior_goal windows, six board chunks each, all start
// "repaired"), blocker_think / blocker_trigger_think (a trigger_radius at
// groundpos(trigger_location)+4 appears while any board is destroyed; holding
// use rebuilds one random destroyed board per iteration, waits 1 s, then pays
// the window cost (10) while player.rebuild_barrier_reward stays under
// rebuild_barrier_cap_per_round = min(50 * round, 500); use_button_held
// means use held longer than g_useholdtime = 250 ms, the Wii default
// registered at 0x8096C7C8), replace_chunk (the
// board's -9/+18 degree yaw wiggles and moves back to its original origin and
// angles, no Speed Cola) and remove_chunk for boards (fake_physicslaunch away
// from the goal node at 200-300 units/s, pitch spin, then hidden).
// Nothing tears boards yet (no zombies): `tear` is driven by the loopback
// test hook. Sounds, FX, earthquakes and the zombie clip are not reproduced.
import { anglesToAxis } from './kino-renderer.mjs';

export const BOARD_REPAIR_SECONDS = 1.1; // replace_chunk board path without a perk
export const BOARD_REPAIR_SECONDS_SPEED_COLA = .3; // specialty_fastreload path
export const CARPENTER_CHUNK_SECONDS = .1; // wait_network_frame() (.05 server frame) + wait(.05)
const GRAVITY = 800; // bg_gravity
export const PLAYER_HULL = Object.freeze({ radius: 15, height: 70 }); // standing player mins/maxs (kino-adapter PLAYER_MINS/MAXS)

export const rebuildCap = round => Math.min(50 * round, 500);

// replace_chunk(board) without a perk: yaw -9 (.1), +18 (.1), move to the
// original height (.15) while rotating to the original angles (.3), wait .2,
// yaw -9 (.1), +18 (.1), original angles (.1) then MoveTo(og_origin, .1).
// With Speed Cola: RotateTo(og_angles, .15), wait .1, MoveTo(og_origin, .05).
function repairPose(chunk, t, fast = false) {
  const from = chunk.tornOrigin, fromAngles = chunk.tornAngles, og = chunk.origin, ogA = chunk.angles;
  const onlyZ = [from[0], from[1], og[2]], lerp = (a, b, f) => a.map((n, i) => n + (b[i] - n) * Math.min(1, Math.max(0, f)));
  if (fast) return t < .25 ? { origin: from, angles: lerp(fromAngles, ogA, t / .15) } : { origin: lerp(from, og, (t - .25) / .05), angles: ogA };
  const yaw = (a, d) => [a[0], a[1] + d, a[2]];
  if (t < .1) return { origin: from, angles: lerp(fromAngles, yaw(fromAngles, -9), t / .1) };
  if (t < .2) return { origin: from, angles: lerp(yaw(fromAngles, -9), yaw(fromAngles, 9), (t - .1) / .1) };
  if (t < .5) return { origin: lerp(from, onlyZ, (t - .2) / .15), angles: lerp(yaw(fromAngles, 9), ogA, (t - .2) / .3) };
  if (t < .7) return { origin: onlyZ, angles: ogA };
  if (t < .8) return { origin: onlyZ, angles: lerp(ogA, yaw(ogA, -9), (t - .7) / .1) };
  if (t < .9) return { origin: onlyZ, angles: lerp(yaw(ogA, -9), yaw(ogA, 9), (t - .8) / .1) };
  if (t < 1) return { origin: onlyZ, angles: lerp(yaw(ogA, 9), ogA, (t - .9) / .1) };
  return { origin: lerp(onlyZ, og, (t - 1) / .1), angles: ogA };
}

export function createBarriers({ windows, trace = null, random = Math.random, round = () => 1 }) {
  const list = windows.map((w, index) => {
    // trigger_pos = groundpos(trigger_location.origin) + (0,0,4)
    let ground = w.trigger.origin;
    if (trace) { const t = trace({ start: w.trigger.origin, end: [w.trigger.origin[0], w.trigger.origin[1], w.trigger.origin[2] - 1000], mask: 1 }); ground = w.trigger.origin.map((n, i) => i === 2 ? n - 1000 * t.fraction : n); }
    return { ...w, index, triggerPos: [ground[0], ground[1], ground[2] + 4],
      chunks: w.chunks.map(c => ({ ...c, state: 'repaired', pose: { origin: c.origin, angles: c.angles }, tornOrigin: c.origin, tornAngles: c.angles, anim: null })) };
  });
  let rebuildReward = 0, active = null; // per-player reward this round; current rebuild session
  const rewards = new Map();
  let carpenter = null; // start_carpenter() progress

  // trigger_radius touch: the player's bounds (PLAYER_HULL around the feet
  // origin) against the cylinder [trigger_pos.z, +height]. The cylinder starts
  // 4 units above the ground, so a feet-point test never touched it.
  const touching = (w, p) => {
    const t = w.triggerPos, dx = Math.max(0, Math.abs(p[0] - t[0]) - PLAYER_HULL.radius), dy = Math.max(0, Math.abs(p[1] - t[1]) - PLAYER_HULL.radius);
    return Math.hypot(dx, dy) <= w.trigger.radius && p[2] + PLAYER_HULL.height >= t[2] && p[2] <= t[2] + w.trigger.height;
  };
  const destroyed = w => w.chunks.filter(c => c.state === 'destroyed');
  const allIntact = w => w.chunks.every(c => c.state === 'repaired');

  function tear(index, count = 1) {
    const w = list[index]; if (!w) return 0;
    let torn = 0;
    for (const c of w.chunks.filter(x => x.state === 'repaired')) {
      if (torn >= count) break;
      launch(w, c); torn++;
    }
    return torn;
  }
  function launch(w, c) {
    // remove_chunk: launch away along goal angles + 180, landing traced down.
    const a = anglesToAxis([0, w.angles[1] + 180, 0]).forward, dist = 100 + Math.floor(random() * 100);
    let dest = c.origin.map((n, i) => n + a[i] * dist);
    if (trace) { const t = trace({ start: [dest[0], dest[1], dest[2] + 16], end: [dest[0], dest[1], dest[2] - 200], mask: 1 }); dest = [dest[0], dest[1], dest[2] + 16 - 216 * t.fraction]; }
    else dest = [dest[0], dest[1], dest[2] - 200];
    const power = 200 + Math.floor(random() * 100), time = Math.hypot(...dest.map((n, i) => n - c.origin[i])) / power;
    c.state = 'mid_tear'; c.anim = { kind: 'tear', t: 0, time, from: c.origin, dest, spin: random() * 100 > 40 ? 'half' : 'quarter' };
  }

  function step(dt, ctx) {
    for (const w of list) for (const c of w.chunks) {
      if (!c.anim) continue;
      c.anim.t += dt; const a = c.anim;
      if (a.kind === 'tear') {
        // MoveGravity(velocity, time): ballistic path that lands on dest.
        const f = Math.min(a.t, a.time), v = a.dest.map((n, i) => (n - a.from[i]) / a.time);
        v[2] = (a.dest[2] - a.from[2] + .5 * GRAVITY * a.time * a.time) / a.time;
        const origin = [a.from[0] + v[0] * f, a.from[1] + v[1] * f, a.from[2] + v[2] * f - .5 * GRAVITY * f * f];
        const pitch = a.spin === 'half' ? 180 * Math.min(1, a.t / (a.time * .5)) : 90 * Math.min(1, a.t / a.time);
        c.pose = { origin, angles: [c.angles[0] + pitch, c.angles[1], c.angles[2]] };
        if (a.t >= a.time + .1) { c.state = 'destroyed'; c.tornOrigin = a.dest; c.tornAngles = c.pose.angles; c.anim = null; }
      } else if (a.kind === 'repair') {
        c.pose = repairPose(c, a.t, a.fast);
        if (a.t >= (a.fast ? BOARD_REPAIR_SECONDS_SPEED_COLA : BOARD_REPAIR_SECONDS)) { c.state = 'repaired'; c.pose = { origin: c.origin, angles: c.angles }; c.anim = null; }
      }
    }
    // start_carpenter(): get_closest_window_repair() from the powerup origin,
    // then one get_random_destroyed_chunk() per wait_network_frame() + wait(.05)
    // until all_chunks_intact; then the next closest window.
    if (carpenter) {
      carpenter.timer -= dt;
      while (carpenter && carpenter.timer <= 0) {
        carpenter.timer += CARPENTER_CHUNK_SECONDS;
        const o = carpenter.origin, remaining = carpenter.windows.filter(w => destroyed(w).length);
        if (!remaining.length) { carpenter.onDone?.(carpenter.repaired); carpenter = null; break; }
        const w = carpenter.current && destroyed(carpenter.current).length ? carpenter.current : remaining.reduce((a, b) => Math.hypot(...b.origin.map((n, i) => n - o[i])) < Math.hypot(...a.origin.map((n, i) => n - o[i])) ? b : a);
        carpenter.current = w;
        const pool = destroyed(w), c = pool[Math.floor(random() * pool.length)];
        c.state = 'mid_repair'; c.anim = { kind: 'repair', t: 0, fast: false }; carpenter.repaired++;
      }
    }
    // blocker_trigger_think rebuild loop for the player inside a trigger.
    const p = ctx?.player?.position;
    if (active) {
      // Once a board is started the 1 s wait and the reward always complete;
      // touching + use_button_held are checked at the top of the next pass.
      const w = active.window;
      active.wait -= dt;
      if (active.wait <= 0) {
        const owner = ctx.player?.id ?? 'local';
        rebuildReward = (rewards.get(owner) ?? 0) + w.cost; rewards.set(owner, rebuildReward);
        if (rebuildReward < rebuildCap(round())) { ctx.economy.add(w.cost); active.paid += w.cost; }
        active.boards++;
        if (allIntact(w) || !destroyed(w).length || !p || !touching(w, p) || !ctx.holdingUse) active = null; else startBoard(w);
      }
    } else if (p && ctx.holdingUse) {
      const w = list.find(x => destroyed(x).length && touching(x, p));
      if (w) { active = { window: w, boards: 0, paid: 0, wait: 0, fast: !!ctx.speedCola }; startBoard(w); }
    }
  }
  function startBoard(w) {
    const pool = destroyed(w), c = pool[Math.floor(random() * pool.length)];
    c.state = 'mid_repair'; c.anim = { kind: 'repair', t: 0, fast: active.fast };
    active.wait = 1; // `if (!self script_delay()) wait(1)`
  }

  return {
    windows: list, tear, step,
    // Co-op: apply a board change another player's game made (no points).
    tearChunk(wi, ci) { const w = list[wi], c = w?.chunks[ci]; if (!c || c.state !== 'repaired') return false; launch(w, c); return true; },
    repairChunk(wi, ci, fast = false) { const c = list[wi]?.chunks[ci]; if (!c || c.state !== 'destroyed') return false; c.state = 'mid_repair'; c.anim = { kind: 'repair', t: 0, fast: !!fast }; return true; },
    resetRound() { rebuildReward = 0; rewards.clear(); },
    // Carpenter powerup. Returns the boards it will rebuild; the 200-point
    // carpenter_powerup award belongs to the powerup script (AI module).
    repairAll({ origin = null, onDone } = {}) {
      const total = list.reduce((n, w) => n + destroyed(w).length, 0);
      const center = origin ?? list[0]?.origin ?? [0, 0, 0];
      carpenter = { origin: center, windows: list, current: null, timer: 0, repaired: 0, onDone };
      return total;
    },
    get repairing() { return !!carpenter; },
    hint(player) {
      const p = player?.position; if (!p) return '';
      const w = list.find(x => destroyed(x).length && touching(x, p));
      return w ? 'Hold E to Rebuild Barrier' : '';
    },
    get state() { return { rebuildReward, cap: rebuildCap(round()), rebuilding: active ? { window: active.window.name, boards: active.boards, paid: active.paid } : null, destroyed: list.reduce((n, w) => n + destroyed(w).length, 0) }; },
  };
}
