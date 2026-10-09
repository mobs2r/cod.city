// Powerups from maps/_zombiemode_powerups.gsc (Wii) with Kino's include list
// (zombie_theater.gsc include_powerups + add_powerups_after_round_1: nuke and
// fire_sale join the cycle once round_number > 1).
//  watch_for_drop: drop armed when total score > start + increment, the
//    increment then grows by 1.14x; powerup_drop on a player kill: at most
//    zombie_powerup_drop_max_per_round, 3% (randomint(100) <= 2) drop anyway;
//    spawned at the death point + 40, only inside the playable area.
//  get_valid_powerup: shuffled cycle; carpenter needs >= 5 fully torn windows,
//    fire_sale needs the box to have moved and no fire sale running.
//  powerup_timeout: 15 s, then 40 blink toggles (0.5 / 0.25 / 0.1 s).
//  powerup_grab: a player within 64.
//  insta_kill / double_points 30 s, nuke kills every zombie over
//    0.1-0.7 s steps (no kill points) then +400, carpenter +200 after the
//    boards are back, full_ammo and fire_sale are game-side effects.
export const POWERUP_MODELS = Object.freeze({ nuke: 'zombie_bomb', insta_kill: 'zombie_skull', double_points: 'zombie_x2_icon', full_ammo: 'zombie_ammocan', carpenter: 'zombie_carpenter', fire_sale: 'zombie_firesale' });
const TIMEOUT = 15, BLINKS = Array.from({ length: 40 }, (_, i) => i < 15 ? .5 : i < 25 ? .25 : .1);
const LIFETIME = TIMEOUT + BLINKS.reduce((a, b) => a + b, 0);

export function createPowerups({ include = Object.keys(POWERUP_MODELS), vars = {}, random = Math.random, startScore = 500, players = 1 } = {}) {
  const shuffle = list => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  let lateAdded = false, cycle = shuffle(include.filter(p => p !== 'nuke' && p !== 'fire_sale')), index = 0;
  let increment = vars.zombie_powerup_drop_increment ?? 2000, scoreToDrop = players * startScore + increment, dropItem = false, dropCount = 0;
  const maxPerRound = vars.zombie_powerup_drop_max_per_round ?? 4;
  const active = [], timers = { insta_kill: 0, double_points: 0, fire_sale: 0 };
  let nextId = 1;
  const next = () => { const p = cycle[index++]; if (index >= cycle.length) { index = 0; cycle = shuffle(cycle); } return p; };
  function valid({ tornWindows = 0, boxMoves = 0, fireSaleActive = false } = {}) {
    for (let guard = 0; guard < cycle.length * 3; guard++) {
      const p = next();
      if (p === 'carpenter' && tornWindows < 5) continue;
      if (p === 'fire_sale' && (fireSaleActive || timers.fire_sale > 0 || boxMoves < 1)) continue;
      return p;
    }
    return null;
  }
  return {
    get active() { return active; }, timers,
    get state() { return { scoreToDrop, dropItem, dropCount, active: active.map(p => ({ id: p.id, name: p.name, origin: p.origin, visible: p.visible })), timers: { ...timers } }; },
    roundStart(round) { dropCount = 0; if (round > 1 && !lateAdded) { lateAdded = true; for (const p of ['nuke', 'fire_sale']) if (include.includes(p)) cycle.push(p); cycle = shuffle(cycle); index = 0; } },
    // watch_for_drop (every 0.5 s in the original).
    trackScore(total) { if (total > scoreToDrop) { increment *= 1.14; scoreToDrop = total + increment; dropItem = true; } },
    // powerup_drop(drop_point); inside(point) is the playable-area test.
    drop(point, { inside = () => true, ...ctx } = {}) {
      if (dropCount >= maxPerRound) return null;
      if (Math.floor(random() * 100) > 2 && !dropItem) return null;
      const origin = [point[0], point[1], point[2] + 40];
      if (!inside(origin)) return null;
      const name = valid(ctx); if (!name) return null;
      dropCount++; dropItem = false;
      const p = { id: nextId++, name, model: POWERUP_MODELS[name], origin, age: 0, visible: true, yaw: 0 };
      active.push(p); return p;
    },
    // specific_powerup_drop(name, spot): outside the per-round count and the cycle.
    spawnSpecific(name, point) {
      if (!POWERUP_MODELS[name]) return null;
      const p = { id: nextId++, name, model: POWERUP_MODELS[name], origin: [point[0], point[1], point[2] + 40], age: 0, visible: true, yaw: 0 };
      active.push(p); return p;
    },
    // Ages drops (timeout/blink), returns the grabbed one if the player is within 64.
    step(dt, playerPos) {
      for (const k of Object.keys(timers)) if (timers[k] > 0) timers[k] = Math.max(0, timers[k] - dt);
      let grabbed = null;
      for (let i = active.length - 1; i >= 0; i--) {
        const p = active[i]; p.age += dt; p.yaw = (p.yaw + dt * 90) % 360;
        if (p.age >= LIFETIME) { active.splice(i, 1); continue; }
        if (p.age > TIMEOUT) { let t = p.age - TIMEOUT, k = 0; while (k < BLINKS.length && t >= BLINKS[k]) { t -= BLINKS[k]; k++; } p.visible = k % 2 === 0; }
        if (!grabbed && playerPos && Math.hypot(p.origin[0] - playerPos[0], p.origin[1] - playerPos[1], p.origin[2] - playerPos[2]) < 64) { grabbed = p; active.splice(i, 1); }
      }
      if (grabbed?.name === 'insta_kill') timers.insta_kill = vars.zombie_powerup_insta_kill_time ?? 30;
      if (grabbed?.name === 'double_points') timers.double_points = vars.zombie_powerup_point_doubler_time ?? 30;
      if (grabbed?.name === 'fire_sale') timers.fire_sale = vars.zombie_powerup_fire_sale_time ?? 30;
      return grabbed;
    },
    get instaKill() { return timers.insta_kill > 0; }, get pointScalar() { return timers.double_points > 0 ? 2 : 1; },
  };
}
