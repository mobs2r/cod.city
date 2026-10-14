// Kino traps following maps/_zombiemode_traps.gsc (Wii revision): 4 electric
// and 1 fire trap (build/kino-map.json traps). Each needs power, costs its
// zombie_cost (1000 by default; Kino sets none), runs _trap_duration 40 s, then
// ZOMBIE_TRAP_COOLDOWN for _trap_cooldown_time 60 s. Buying flips both
// zombie_zapper_handle models rotatepitch(180, .5) and turns the cage lights
// red; when the trap is available again the handles rotate back (-180, .5) and
// the lights go green. The damage volume is the zombie_trap trigger_multiple.
//  - zombies inside an active volume: the AI polls active() (trap_damage /
//    zombie_trap_death live in web/game/ai/zombies-ai.mjs);
//  - players: electric = player_elec_damage (setelectrified 1.25 +
//    shellshock "electrocution" 2.5; without Juggernog, or below 101 health,
//    radiusdamage(health + 100) downs; with it dodamage 50), re-entry gated
//    while electrified; fire = setburn(.4) + dodamage(3) per trigger touch
//    (one per 0.05 s server frame).
export const TRAP_COST = 1000, TRAP_DURATION = 40, TRAP_COOLDOWN = 60, HANDLE_SECONDS = .5;
export const ELECTRIFIED_SECONDS = 1.25, FIRE_TICK = .05, FIRE_DAMAGE = 3, ELEC_JUGG_DAMAGE = 50;

export function createTraps({ map, power, brushModels = [] }) {
  const traps = (map.traps ?? []).map(t => {
    const b = brushModels[t.volume.model], o = t.volume.origin;
    const mins = b ? b.mins.map((n, i) => n + o[i]) : null, maxs = b ? b.maxs.map((n, i) => n + o[i]) : null;
    return { ...t, mins, maxs, phase: 'idle', timer: 0, handleT: 0, handleTarget: 0 };
  });
  const contains = (t, p) => !!t.mins && p[0] >= t.mins[0] && p[0] <= t.maxs[0] && p[1] >= t.mins[1] && p[1] <= t.maxs[1] && p[2] >= t.mins[2] && p[2] <= t.maxs[2];
  let time = 0, kills = 0;
  const exposure = new Map();

  const interactables = traps.flatMap(t => t.uses.map(u => ({
    kind: 'trap', trap: t.name, label: `${t.type === 'fire' ? 'Fire' : 'Electric'} trap`, origin: u.origin, radius: 96, minFacing: .45,
    enabled: () => true,
    hint() {
      if (!power.on) return 'You must turn on the power first!';
      if (t.phase === 'active') return 'Trap active';
      if (t.phase === 'cooldown') return 'Trap cooling down';
      return `Press E to activate the trap [Cost: ${t.cost}]`;
    },
    use(ctx) {
      if (!power.on) return { bought: false, reason: 'need_power' };
      if (t.phase !== 'idle') return { bought: false, reason: 'busy' };
      if (!ctx.economy.spend(t.cost)) return { bought: false, reason: 'no_money' };
      t.phase = 'active'; t.timer = TRAP_DURATION; t.handleTarget = 1;
      return { bought: true, kind: 'trap', trap: t.name, type: t.type, cost: t.cost };
    },
  })));

  function step(dt, context = {}) {
    time += dt;
    for (const t of traps) {
      const speed = dt / HANDLE_SECONDS; t.handleT = t.handleTarget > t.handleT ? Math.min(t.handleTarget, t.handleT + speed) : Math.max(t.handleTarget, t.handleT - speed);
      if (t.phase === 'idle') continue;
      t.timer -= dt;
      if (t.timer > 0) continue;
      if (t.phase === 'active') { t.phase = 'cooldown'; t.timer = TRAP_COOLDOWN; }
      else { t.phase = 'idle'; t.timer = 0; t.handleTarget = 0; }
    }
    for (const member of context.players ?? [context]) touch(dt, member);
  }
  function touch(dt, { player = null, perks = null, damagePlayer = () => {} } = {}) {
    const id = player?.id ?? 'local';
    if (!player?.position || player.downed) { exposure.delete(id); return; }
    if (!exposure.has(id)) exposure.set(id, { electrifiedUntil: -Infinity, fireTimer: 0 });
    const state = exposure.get(id);
    const p = player.position, inside = traps.filter(t => t.phase === 'active' && (contains(t, p) || contains(t, [p[0], p[1], p[2] + 36])));
    if (inside.some(t => t.type === 'electric') && time >= state.electrifiedUntil) {
      state.electrifiedUntil = time + ELECTRIFIED_SECONDS;
      const jugg = !!perks?.has?.('specialty_armorvest'), health = player.health ?? 100;
      damagePlayer(!jugg || health - 100 < 1 ? health + 100 : ELEC_JUGG_DAMAGE, { mod: 'MOD_ELECTROCUTED', attacker: 'trap', shellshock: { name: 'electrocution', duration: 2.5 } });
    }
    if (inside.some(t => t.type === 'fire')) { state.fireTimer += dt; while (state.fireTimer >= FIRE_TICK) { state.fireTimer -= FIRE_TICK; damagePlayer(FIRE_DAMAGE, { mod: 'MOD_BURNED', attacker: 'trap' }); } }
    else state.fireTimer = 0;
  }

  return {
    interactables, step,
    // world.traps.active() for the AI: [{ type, containsPoint(p) }].
    active() { return traps.filter(t => t.phase === 'active').map(t => ({ type: t.type, name: t.name, containsPoint: p => Array.isArray(p) && contains(t, p) })); },
    noteKill() { kills++; },
    // Render state: handle pitch (0..180 degrees) and light colour per trap.
    view() { return traps.map(t => ({ name: t.name, type: t.type, phase: t.phase, timer: t.timer, handlePitch: 180 * t.handleT, light: power.on && t.phase === 'idle' ? 'green' : 'red', handles: t.handles, lights: t.lights, fx: t.fx })); },
    get state() { return { kills, traps: traps.map(t => ({ name: t.name, type: t.type, phase: t.phase, timer: +t.timer.toFixed(2) })) }; },
  };
}
