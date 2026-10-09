// DiRECTOR command core (transport-agnostic): one director places enemies and
// traps for the other players. A command { what, pos, yaw } is validated
// against the budget, per-kind cooldowns and placement rules, then applied
// through the spawner callbacks the host provides (zombies AI / survival AI).
// DiRECTOR is a new cod.city mode, so costs, budget and cooldowns are DESIGN
// values (no original data); trap damage comes from the Wii weapon data where
// it exists (claymore_zm) and is BORROWED where it does not (bouncing betty).
export const DIRECTOR_RULES = Object.freeze({
  budget: { start: 1000, max: 3000, regen: 25 }, // design: director points, +25/s
  maxAlive: 24, minPlayerDistance: 400, minTrapPlayerDistance: 128, maxTraps: 12, // design
  kinds: {
    zombie: { cost: 100, cooldown: .5, kind: 'zombie' }, quad: { cost: 250, cooldown: 3, kind: 'quad' }, dog: { cost: 300, cooldown: 3, kind: 'dog' },
    easy: { cost: 100, cooldown: 1, kind: 'infantry' }, regular: { cost: 150, cooldown: 1, kind: 'infantry' }, hardened: { cost: 200, cooldown: 1.5, kind: 'infantry' },
    veteran: { cost: 250, cooldown: 2, kind: 'infantry' }, elite: { cost: 350, cooldown: 2, kind: 'infantry' }, martyrdom: { cost: 250, cooldown: 2, kind: 'infantry' },
    chemical: { cost: 250, cooldown: 2, kind: 'infantry' }, claymore_guy: { cost: 250, cooldown: 2, kind: 'infantry', ref: 'claymore' },
    dog_reg: { cost: 200, cooldown: 2, kind: 'infantry' }, dog_splode: { cost: 300, cooldown: 3, kind: 'infantry' },
    jug_regular: { cost: 2000, cooldown: 30, kind: 'infantry' }, jug_riotshield: { cost: 2200, cooldown: 30, kind: 'infantry' }, jug_explosive: { cost: 2400, cooldown: 30, kind: 'infantry' },
    claymore: { cost: 200, cooldown: 2, kind: 'trap' }, betty: { cost: 250, cooldown: 2, kind: 'trap' },
    chopper: { cost: 1800, cooldown: 45, kind: 'infantry' }, // design: the survival attack chopper, one at a time in practice
    mysterybox: { cost: 500, cooldown: 30, kind: 'box' }, // design: moves the one Mystery Box to a walkable spot
  },
  aliases: { infantry: 'regular', soldier: 'regular', juggernaut: 'jug_regular', bouncing_betty: 'betty', mine: 'betty' },
});
export const TRAPS = Object.freeze({
  // claymore_zm WeaponDef (build/kino-weapons.json): explosionRadius 200, inner 200, outer 50.
  // Detection BORROWED from the IW claymore dvars: radius 192, cone dot 0.70, min 20, 0.35 s grace, 0.5 s arming.
  claymore: { radius: 200, inner: 200, outer: 50, detect: 192, dot: .7, minDist: 20, grace: .35, arm: .5, model: 'weapon_claymore_no_legs_zm' },
  // Bouncing betty: not in the BO Wii weapon data; BORROWED (WaW/BO PC): 128 trigger, pops 0.45 s, 256 radius, 250/50.
  betty: { radius: 256, inner: 250, outer: 50, detect: 128, grace: .45, arm: 1, popHeight: 48, model: null },
});

// env: { now(), players() -> [{ id, position }], nav(pos) -> snapped pos | null,
//        spawn(def, pos, yaw) -> id | null (enemies), alive() -> count,
//        damagePlayer(playerId, amount, info), trace(r) (optional), emit(event, data) }
export function createDirectorCore(env, rules = DIRECTOR_RULES) {
  let budget = rules.budget.start, last = env.now();
  const cooldowns = new Map(), traps = [];
  let nextTrap = 1;
  const resolve = what => { const w = String(what ?? '').toLowerCase(); return rules.aliases[w] ?? w; };
  function regen() { const now = env.now(); budget = Math.min(rules.budget.max, budget + (now - last) * rules.budget.regen); last = now; }
  function reject(what, reason) { env.emit?.('director_rejected', { what, reason }); return { ok: false, reason }; }

  function place({ what, pos, yaw = 0 } = {}) {
    regen();
    const key = resolve(what), def = Object.hasOwn(rules.kinds, key) && rules.kinds[key];
    if (!def) return reject(what, 'unknown');
    if (!Array.isArray(pos) || pos.length !== 3 || !pos.every(Number.isFinite)) return reject(key, 'bad_position');
    const now = env.now();
    if ((cooldowns.get(key) ?? 0) > now) return reject(key, 'cooldown');
    if ((env.balance?.() ?? budget) < def.cost) return reject(key, 'budget');
    const snapped = env.nav(pos); if (!snapped) return reject(key, 'not_walkable');
    const near = env.players().some(p => Math.hypot(p.position[0] - snapped[0], p.position[1] - snapped[1]) < (def.kind === 'trap' ? rules.minTrapPlayerDistance : rules.minPlayerDistance));
    if (near) return reject(key, 'too_close');
    let id;
    if (def.kind === 'box') {
      id = env.placeBox?.(snapped, yaw);
      if (id === null || id === undefined) return reject(key, 'spawn_failed');
    } else if (def.kind === 'trap') {
      if (traps.filter(t => !t.done).length >= rules.maxTraps) return reject(key, 'trap_limit');
      id = 'trap:' + nextTrap++; traps.push({ id, type: key, pos: snapped, yaw, placed: now, triggered: null, done: false });
    } else {
      if (env.alive() >= (env.maxAlive?.() ?? rules.maxAlive)) return reject(key, 'actor_limit');
      id = env.spawn({ ...def, type: def.ref ?? key, upgradeKey: key }, snapped, yaw);
      if (id === null || id === undefined) return reject(key, 'spawn_failed');
    }
    if (env.spend) env.spend(def.cost); else budget -= def.cost;
    cooldowns.set(key, now + def.cooldown);
    env.emit?.('director_placed', { what: key, id, pos: snapped, yaw, budget: Math.floor(budget) });
    return { ok: true, id, budget: Math.floor(env.balance?.() ?? budget) };
  }

  // Trap arming, detection and explosions against the players.
  function step() {
    regen();
    const now = env.now();
    for (const t of traps) {
      if (t.done) continue;
      const spec = TRAPS[t.type];
      if (now - t.placed < spec.arm) continue;
      if (t.triggered === null) {
        for (const p of env.players()) {
          const dx = p.position[0] - t.pos[0], dy = p.position[1] - t.pos[1], d = Math.hypot(dx, dy);
          if (d > spec.detect || Math.abs(p.position[2] - t.pos[2]) > 72) continue;
          if (t.type === 'claymore') { if (d < spec.minDist) continue; const yr = t.yaw * Math.PI / 180; if ((dx * Math.cos(yr) + dy * Math.sin(yr)) / (d || 1) < spec.dot) continue; }
          t.triggered = now; env.emit?.('trap_trigger', { id: t.id, type: t.type, pos: t.pos }); break;
        }
      } else if (now - t.triggered >= spec.grace) {
        t.done = true;
        const at = t.type === 'betty' ? [t.pos[0], t.pos[1], t.pos[2] + spec.popHeight] : [t.pos[0], t.pos[1], t.pos[2] + 8];
        env.emit?.('ai_explosion', { origin: at, radius: spec.radius, kind: t.type });
        for (const p of env.players()) {
          const target = [p.position[0], p.position[1], p.position[2] + 32], d = Math.hypot(target[0] - at[0], target[1] - at[1], target[2] - at[2]);
          if (d > spec.radius) continue;
          const tr = env.trace?.({ start: at, end: target, mask: 1 }); if (tr && tr.fraction < .99) continue;
          env.damagePlayer(p.id, Math.round(spec.inner + (spec.outer - spec.inner) * d / spec.radius), { attacker: 'director:' + t.type, mod: 'MOD_GRENADE_SPLASH', point: at });
        }
      }
    }
  }
  // Removes an armed trap (director_cancel); no refund (design).
  function cancelTrap(id) { const t = traps.find(x => x.id === id && !x.done); if (!t) return false; t.done = true; env.emit?.('director_cancelled', { id }); return true; }
  return { place, step, cancelTrap, get budget() { regen(); return Math.floor(env.balance?.() ?? budget); }, get income() { return env.balance ? 0 : rules.budget.regen; }, get max() { return rules.budget.max; },
    get traps() { return traps.filter(t => !t.done).map(t => ({ ...t })); }, cost: what => rules.kinds[resolve(what)]?.cost ?? null,
    cooldown: what => Math.max(0, (cooldowns.get(resolve(what)) ?? 0) - env.now()) };
}

// MATCHMAKING.md "DiRECTOR placement channel": { kind, classname } -> a director kind.
// kind: zombie | soldier | juggernaut | dog | chopper | trap | mysterybox.
const SOLDIER_CLASSES = { actor_enemy_so_easy: 'easy', actor_enemy_so_regular: 'regular', actor_enemy_so_hardened: 'hardened', actor_enemy_so_veteran: 'veteran', actor_enemy_so_elite: 'elite',
  actor_enemy_so_martyrdom: 'martyrdom', actor_enemy_so_claymore: 'claymore_guy', actor_enemy_so_chemical: 'chemical' };
const JUG_CLASSES = { actor_enemy_juggernaut_so_survival: 'jug_regular', actor_enemy_juggernaut_riotshield: 'jug_riotshield', actor_enemy_juggernaut_explosive: 'jug_explosive' };
export function directorKindFor({ kind, classname = '' }, { zombiesMap = false } = {}) {
  const c = String(classname).toLowerCase();
  if (kind === 'zombie') return /quad/.test(c) ? 'quad' : 'zombie';
  if (kind === 'soldier') return SOLDIER_CLASSES[c] ?? (Object.values(SOLDIER_CLASSES).includes(c) ? c : 'regular');
  if (kind === 'juggernaut') return JUG_CLASSES[c] ?? (/riot/.test(c) ? 'jug_riotshield' : /explosive/.test(c) ? 'jug_explosive' : 'jug_regular');
  if (kind === 'dog') return /splode/.test(c) ? 'dog_splode' : c === 'dog_reg' ? 'dog_reg' : zombiesMap ? 'dog' : 'dog_reg';
  if (kind === 'trap') return /betty|bouncing|mine/.test(c) ? 'betty' : 'claymore';
  if (kind === 'chopper') return 'chopper';
  return null; // mysterybox handled by the host
}
// Core reasons -> the channel's reason list.
export const CHANNEL_REASON = Object.freeze({ budget: 'budget', cooldown: 'cooldown', bad_position: 'invalid_position', not_walkable: 'invalid_position', too_close: 'invalid_position',
  trap_limit: 'limit', actor_limit: 'limit', unknown: 'unknown_kind', spawn_failed: 'not_ready', not_director: 'invalid' });
