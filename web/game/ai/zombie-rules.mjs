// Round, speed and score rules from the Wii retail GSC (common_level_temp_zombie.ff):
// maps/_zombiemode.gsc (round_spawning, default_max_zombie_func, round_think,
// ai_calculate_health, zombie_speed_up), maps/_zombiemode_spawner.gsc
// (set_run_speed, run_check) and maps/_zombiemode_score.gsc. zombie_vars come
// from build/ai-kino-sources.json (script value or the mp/zombiemode.csv
// override, column 2); the defaults below are those same Wii values.
export const WII_ZOMBIE_VARS = Object.freeze({
  zombie_health_start: 150, zombie_health_increase: 100, zombie_health_increase_multiplier: .1,
  zombie_spawn_delay: 2, // zombiemode.csv overrides the script's 1.5
  zombie_new_runner_interval: 10, zombie_move_speed_multiplier: 8, zombie_max_ai: 24, zombie_ai_per_player: 6,
  zombie_between_round_time: 10, below_world_check: -1000,
  zombie_score_kill_1player: 50, zombie_score_damage_normal: 10, zombie_score_damage_light: 10,
  zombie_score_bonus_melee: 80, zombie_score_bonus_head: 50, zombie_score_bonus_neck: 20, zombie_score_bonus_torso: 10, zombie_score_bonus_burn: 10,
});
export const SOLO_SPAWN_DELAY = 3; // round_think: players.size == 1 -> delay = 3.0
export const MAX_ENEMY_COUNT = 31; // round_spawning: while (get_enemy_count() > 31 ...) wait
export const ZOMBIE_MELEE_DAMAGE = 50; // zombie_spawn_init: self.meleeDamage = 50
export const MELEE_ATTACK_DIST = 64; // zombie_setup_attack_properties: meleeAttackDist
export const IGNORE_ATTACKER_TIME = .4; // player_damage_override -> remove_ignore_attacker
export const SOLO_REVIVE_TIME = 10; // wait_and_revive: solo_revive_time = 10.0
export const RUN_CHECK_DIST = 768; // run_check: max_dist_sq = 589824

const vars = v => ({ ...WII_ZOMBIE_VARS, ...(v ?? {}) });

// ai_calculate_health(round_number)
export function zombieHealth(round, v) {
  const z = vars(v); let health = z.zombie_health_start;
  for (let i = 2; i <= round; i++) health = i >= 10 ? health + Math.trunc(health * z.zombie_health_increase_multiplier) : Math.trunc(health + z.zombie_health_increase);
  return health;
}

// round_spawning max + default_max_zombie_func (level.first_round = round 1).
export function maxZombies(round, players = 1, v) {
  const z = vars(v); let max = z.zombie_max_ai, multiplier = Math.max(1, round / 5);
  if (round >= 10) multiplier *= round * .15;
  max += players === 1 ? Math.trunc(.5 * z.zombie_ai_per_player * multiplier) : Math.trunc((players - 1) * z.zombie_ai_per_player * multiplier);
  const scale = round === 1 ? .25 : round < 3 ? .3 : round < 4 ? .5 : round < 5 ? .7 : round < 6 ? .9 : 1;
  return scale === 1 ? max : Math.trunc(max * scale);
}

// round_think: the spawn delay starts at the solo/coop delay, goes back to
// zombie_spawn_delay after round 3, and after every round > 5 is multiplied
// by 0.95 while above 0.08 (snapped to 0.08 once it falls below).
export function spawnDelay(round, players = 1, v) {
  const z = vars(v), original = z.zombie_spawn_delay;
  let delay = players === 1 ? SOLO_SPAWN_DELAY : players === 2 ? 2 : 1;
  for (let ended = 1; ended < round; ended++) {
    if (ended === 3) delay = original;
    else if (ended > 5) { if (delay > .08) delay *= .95; else if (delay < .08) delay = .08; }
  }
  return delay;
}

// level.zombie_move_speed: 1 at start, then (round just ended) * multiplier.
export function moveSpeed(round, v) { return round <= 1 ? 1 : (round - 1) * vars(v).zombie_move_speed_multiplier; }

// set_run_speed: rand = randomintrange(speed, speed + 35).
export function rollRunCycle(speed, random = Math.random) {
  const rand = speed + Math.floor(random() * 35);
  return rand <= 40 ? 'walk' : rand <= 70 ? 'run' : 'sprint';
}

// set_zombie_run_cycle anim variants: walk1-7, run1-5, sprint1-3.
export function rollRunAnim(cycle, random = Math.random) {
  const n = cycle === 'walk' ? 7 : cycle === 'run' ? 5 : 3;
  return cycle + (1 + Math.floor(random() * n));
}

// zombie_speed_up (rounds < 10): once zombie_total <= 4 and <= 3 are alive,
// every legged zombie switches to run (rounds 1-3) or sprint (round > 3).
export function speedUpCycle(round) { return round < 10 ? (round > 3 ? 'sprint' : 'run') : null; }

// round_up_score(score, 5)
export function roundUpScore(score, value = 5) { score = Math.trunc(score); let n = score - score % value; if (n < score) n += value; return n; }

// player_add_points_kill_bonus
export function killBonus(mod, hitLocation, v) {
  const z = vars(v);
  if (mod === 'MOD_MELEE') return z.zombie_score_bonus_melee;
  if (mod === 'MOD_BURNED') return z.zombie_score_bonus_burn;
  if (hitLocation === 'head' || hitLocation === 'helmet') return z.zombie_score_bonus_head;
  if (hitLocation === 'neck') return z.zombie_score_bonus_neck;
  if (hitLocation === 'torso_upper' || hitLocation === 'torso_lower') return z.zombie_score_bonus_torso;
  return 0;
}

// player_add_points("death" / "ballistic_knife_death" / "damage"), solo.
// insta-kill doubles the bonus for MOD_UNKNOWN kills; the point scalar
// (double points = 2) multiplies after round_up_score.
export function killPoints({ mod, hitLocation, weapon = '', scalar = 1, instaKill = false }, v) {
  const z = vars(v);
  if (/^knife_ballistic_/.test(weapon)) return scalar * roundUpScore(z.zombie_score_kill_1player + z.zombie_score_bonus_melee);
  let bonus = killBonus(mod, hitLocation, z);
  if (instaKill && mod === 'MOD_UNKNOWN') bonus *= 2;
  return scalar * roundUpScore(z.zombie_score_kill_1player + bonus);
}
export function damagePoints({ scalar = 1 } = {}, v) { return scalar * roundUpScore(vars(v).zombie_score_damage_normal); }

// Round bookkeeping shared by the AI loop (not tied to any timer source).
export function createRoundState({ zombieVars = null, players = 1, random = Math.random } = {}) {
  const z = vars(zombieVars);
  const s = {
    round: 0, total: 0, spawned: 0, killed: 0, health: 0, delay: 0, speed: 1, phase: 'idle',
    // n: the player count at this round's start (round_spawning reads get_players().size each round).
    start(round, n = players) {
      players = Math.max(1, n | 0); s.players = players;
      s.round = round; s.total = maxZombies(round, players, z); s.spawned = 0; s.killed = 0;
      s.health = zombieHealth(round, z); s.delay = spawnDelay(round, players, z); s.speed = moveSpeed(round, z); s.phase = 'spawning';
      return s;
    },
    remaining() { return s.total - s.spawned; },
    runCycle() { return rollRunCycle(s.speed, random); },
  };
  return s;
}
