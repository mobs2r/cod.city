// Banzai melee from the WaW Wii animscripts/banzai.gsc.
//
// Against the player (banzai_attack_player): the initial impact does 30
// non-lethal damage and the 'banzai_impact' shellshock for 1 s. 0.5 s later,
// if the attacker was not interrupted (pain/death) and the game is solo
// (may_knockdown), the player is knocked down and has a last stand: on the
// default (easy) setting the melee button must first be released, then any
// melee press before the attacker's thrust lands kills the attacker; no press
// kills the player. On Wii the press is the melee gesture (nunchuk shake).
// Against AI (banzai_melee_ai_seq): from the defender's front or rear the
// attacker wins 60% of the time unless the defender has magic_bullet_shield;
// from the sides the attacker always fails.
const BANZAI = Object.freeze({
  meleeDistance: 64, // set_banzai_melee_distance( 64 )
  walkDistance: 64, // distSqToEnemy < 4096: walk_lowready_F
  yellDistance: 360, // banzai_yell_distance
  impactDamage: 30, // do_nonlethal_melee_damage( 30 )
  impactShock: Object.freeze({ name: 'banzai_impact', seconds: 1 }),
  knockdownDelay: .5, // wait( 0.5 ) before may_knockdown
  aiWinChance: .6, // RandomInt( 100 ) < 60
  frontDot: .7071,
  // APPROXIMATED (the lengths of the viewmodel_bonzai_* player anims, not decoded yet):
  introSeconds: .8, lastStandSeconds: 1.6,
  killShock: Object.freeze({ name: 'default', seconds: 4 }), // shellshock( "default", 4 )
  speedScale: 1.35, // APPROXIMATED: the ai_bonzai_sprint_* loops against the regular run
});
export { BANZAI };

// AI vs AI: who wins, from the defender's facing (yaw degrees) and positions.
export function resolveAiBanzai({ attackerPos, defenderPos, defenderYaw, defenderShielded = false, random = Math.random }) {
  const r = defenderYaw * Math.PI / 180, fx = Math.cos(r), fy = Math.sin(r);
  let dx = attackerPos[0] - defenderPos[0], dy = attackerPos[1] - defenderPos[1]; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
  const dot = fx * dx + fy * dy;
  if (dot > BANZAI.frontDot || dot < -BANZAI.frontDot) {
    const wins = !defenderShielded && random() < BANZAI.aiWinChance;
    return { side: dot > 0 ? 'front' : 'rear', attackerWins: wins };
  }
  // Right of the defender = fx*dy - fy*dx < 0 in a z-up, x-forward frame.
  return { side: fx * dy - fy * dx < 0 ? 'right' : 'left', attackerWins: false };
}

// Player sequence. env: { now(), damagePlayer(amount, info) -> { health?, downed? }, shellshock(seconds, name),
// playerHealth(), meleeHeld() -> bool, emit(event, data), solo() -> bool, killAttacker(a), endBanzai(a) }.
export function createBanzaiPlayerSequence(env) {
  let active = null;
  return {
    get active() { return active; },
    // The attacker reached melee distance of the player.
    start(attacker) {
      if (active || attacker.state === 'dead') return false;
      const health = env.playerHealth?.() ?? 100;
      // Non-lethal: never takes the last point of health.
      env.damagePlayer(Math.max(0, Math.min(BANZAI.impactDamage, health - 1)), { attacker: 'banzai:' + attacker.id, mod: 'MOD_MELEE', point: attacker.pos, nonlethal: true });
      env.shellshock?.(BANZAI.impactShock.seconds, BANZAI.impactShock.name);
      active = { attacker, phase: 'impact', at: env.now(), interrupted: false, released: false };
      env.emit('banzai_impact', { id: attacker.id });
      return true;
    },
    // Damage to the attacker while it waits between the impact and the knockdown interrupts it.
    interrupt(attacker) { if (active?.attacker === attacker && active.phase === 'impact') active.interrupted = true; },
    step() {
      if (!active) return;
      const a = active.attacker, t = env.now() - active.at;
      if (a.state === 'dead') { env.emit('banzai_end', { id: a.id, reason: 'attacker_dead' }); active = null; return; }
      if (active.phase === 'impact') {
        if (t < BANZAI.knockdownDelay) return;
        if (active.interrupted || !(env.solo?.() ?? true)) { env.emit('banzai_end', { id: a.id, reason: active.interrupted ? 'interrupted' : 'coop' }); env.endBanzai(a); active = null; return; }
        active.phase = 'knockdown'; active.at = env.now();
        env.emit('banzai_knockdown', { id: a.id, intro: BANZAI.introSeconds, window: BANZAI.lastStandSeconds, hint: 'melee' });
        return;
      }
      // Knocked down: the intro plays, then the last stand window.
      const held = !!env.meleeHeld?.();
      if (!held) active.released = true;
      if (t < BANZAI.introSeconds) return;
      if (active.released && held) {
        env.emit('banzai_countered', { id: a.id }); env.killAttacker(a); active = null; return;
      }
      if (t >= BANZAI.introSeconds + BANZAI.lastStandSeconds) {
        env.damagePlayer(1e6, { attacker: 'banzai:' + a.id, mod: 'MOD_MELEE', point: a.pos, special: 'banzai' });
        env.shellshock?.(BANZAI.killShock.seconds, BANZAI.killShock.name);
        // Wii death hint string (localized by the game): SCRIPT_PLATFORM_BANZAI_DEATH_DO_NOTHING.
        env.emit('banzai_player_killed', { id: a.id, hint: 'SCRIPT_PLATFORM_BANZAI_DEATH_DO_NOTHING' });
        env.endBanzai(a); active = null;
      }
    },
  };
}
