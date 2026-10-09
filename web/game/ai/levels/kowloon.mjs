import { createBoLite } from './bo-lite.mjs';

// Kowloon (Black Ops) level script lite: the event chain of kowloon.gsc (interrogate -> gas_leak ->
// cache_run -> rooftop_battle -> slide_in_and_out -> defend -> platform). Pack trigger indexes (T#) from
// build/ai-campaign-pack-kowloon.json; event3/4/6/7 are the MapEnts flag_set triggers T291 T292 T293 T297.
// No vehicles. Rooftop jumps, the pipe slide, the slow-mo slide and the platform drops are player moves
// the walker makes in a straight line; the heroes warp across them (APPROXIMATED, bo-lite follow).
//   A interrogation IGC (interrogate.gsc: midway + 35 s + 18 s; TIMED) -> event2: the wall breach
//     (ai_e1_breach) -> 10 s -> the gas tank (shot, or the smoke_monster failsafe T3269; here GAS_SECONDS
//     after the breach, APPROXIMATED) -> gas_released, obj_start -> hallway T2717, civ chase T364,
//     rooftops T2429 T3117, the big jump T2660 -> fridge landing T291 (event3)
//   B cache run: the fridge move + cache anims (TIMED) -> T434 door open (breachers, stairs, hallway)
//     -> T435 -> flashbang T3118 -> window breach T2184 (rappellers) -> look outside T2848 -> T292 (event4)
//   C rooftop battle: roof start -> T2999 drop -> T543 mid -> T2890 -> T544 end -> pipe slide T545 (TIMED)
//     -> pipe walk T3133 (stealth pair) -> e4_pipe_down (pair dead or PIPE_TIMEOUT) -> trig_e5 T3154 (event5)
//   D slide T3098 (slow-mo, TIMED) -> e5_slide cleared -> Clarke's detonation + the Hip crash (TIMED)
//     -> descent battle (start/high/low triggers) -> breach balcony / door / ceiling drop -> T293 (event6)
//   E defend: 15 s -> attackers flood (ai_e6_attackers) -> e6_start_defending -> Clarke unlocks the gate
//     (TIMED UNLOCK_SECONDS) -> e6_clark_unlock_done, stop_defend_spawners -> T297 (event7)
//   F platform: Clarke's death IGC (TIMED) -> clark_death_done -> platforms T2901 T3249 T2785 T3252 ->
//     finale T550 (final fall, TIMED) -> e7 enemies + victims -> pistol (use T2865 or the 5 s timeout)
//     -> van crash (TIMED) -> 8 s timeout ending, 8.7 s fade -> nextmission
export function createKowloonScript() { return {
  level: 'kowloon',
  INTERROGATION_SECONDS: 60, BREACH_DELAY: 10, GAS_SECONDS: 12, CACHE_SECONDS: 14, PIPE_SLIDE_SECONDS: 6, PIPE_TIMEOUT: 40, SLIDE_SECONDS: 6,
  DETONATION_SECONDS: 18, UNLOCK_SECONDS: 45, CLARK_DEATH_SECONDS: 24, FINAL_FALL_SECONDS: 6, PISTOL_TIMEOUT: 5, VAN_SECONDS: 12, OUTRO_SECONDS: 16.7,
  init(api) {
    const L = this.lite = createBoLite(api, 'kowloon'), F = L.F;
    this.heroes = L.spawn(['ai_clarke', 'ai_weaver'], { hero: true, follow: true });
    L.timed('interrogation', this.INTERROGATION_SECONDS, () => { L.spawn(['ai_e1_rooftops', 'ai_e1_rooftop_runners']); F('event2'); L.beat('event2');
      api.after(this.BREACH_DELAY, () => { L.spawn('ai_e1_breach'); L.timed('gas_tank', this.GAS_SECONDS, () => this.gas()); }); });
    this.gas = () => { if (L.flag('gas_released')) return; F('gas_released'); L.spawn('ai_e2_gas_victim'); api.after(1.2, () => { F('obj_start'); L.obj(undefined, 'escape'); }); };
    api.onTrigger(3269, () => { if (L.flag('event2')) this.gas(); });
    L.spawnOn(364, 'ai_e2_civ_chase'); L.spawnOn(2429, 'ai_e2_rooftop'); L.spawnOn(3117, 'ai_e2_rooftop_far');
    api.onTrigger(2660, () => F('disable_rooftop_aim_assist'));
    // B cache run
    api.onTrigger(291, () => { if (this.e3) return; this.e3 = true; L.beat('event3'); L.timed('cache_anims', this.CACHE_SECONDS, () => { F('Clarke_cache_done'); F('Weaver_cache_done'); }); });
    L.gate(434, () => L.flag('Clarke_cache_done'), () => { F('e3_door_open'); L.spawn(['ai_e3_hallway_breach1', 'ai_e3_hallway_breach2', 'ai_e3_hallway_stairs']); api.after(1, () => L.spawn('ai_e3_hallway')); });
    L.spawnOn(435, 'ai_e3_hallway2'); L.spawnOn(3118, 'ai_e3_flashbangers');
    L.spawnOn(2184, ['first_rappel_guy_1', 'first_rappel_guy_2', 'first_rappel_guy_3', 'second_rappel_guy_1', 'second_rappel_guy_2', 'sprint_blocker']);
    api.onTrigger(2848, () => { L.spawn('ai_e3_civs'); api.after(2, () => L.spawn('ai_e3_rooftop')); });
    // C rooftop battle
    api.onTrigger(292, () => { if (this.e4) return; this.e4 = true; L.beat('event4'); L.spawn(['ai_e4_start_civs', 'ai_e4_roof_start']); });
    L.spawnOn(2999, ['ai_e4_start_civs2', 'ai_e4_roof_drop', 'ai_e4_roof_drop_single']);
    L.spawnOn(543, ['ai_e4_roof_mid_windows', 'ai_e4_roof_mid']);
    L.spawnOn(544, 'ai_e4_roof_end');
    api.onTrigger(545, () => { if (L.flag('player_start_pipe_slide')) return; L.timed('pipe_slide', this.PIPE_SLIDE_SECONDS, () => F('player_start_pipe_slide')); });
    api.onTrigger(3133, () => { if (this.pipe) return; this.pipe = L.spawn('ai_e4_pipe_walk'); this.pipeAt = api.time(); });
    L.gate(3154, () => L.flag('e4_pipe_down'), () => { F('event5'); L.beat('event5'); for (const a of api.actors()) if (this.pipe?.includes(a.id) && a.state !== 'dead') api.kill(a, { attacker: 'script' }); });
    // D slide, sabotage, descent
    L.gate(3098, () => L.flag('event5'), () => { F('e5_player_slide'); this.slide = L.spawn('ai_e5_slide'); L.timed('slow_mo_slide', this.SLIDE_SECONDS, () => F('slide_slow_done')); });
    L.spawnOn(2575, 'ai_e5_descent_low_rush'); L.spawnOn(3230, ['ai_e5_descent_mid', 'ai_e5_descent_mid_rush']);
    L.spawnOn(2582, 'ai_e5_descent_start_high'); L.spawnOn(762, 'ai_e5_descent_mid'); L.spawnOn(763, 'ai_e5_descent_end_high');
    L.spawnOn(548, ['ai_e5_door_breach', 'ai_e5_door_breach_roller']); L.spawnOn(3134, 'ai_e5_ceiling_drop'); L.spawnOn(3135, ['ai_e5_tank_room', 'ai_e5_tank_room_stair_guy']); L.spawnOn(549, 'ai_e5_hallway'); L.spawnOn(590, 'ai_e5_outsiders');
    // E defend
    api.onTrigger(293, () => { if (this.e6) return; this.e6 = true; F('event6'); L.beat('event6');
      api.after(15, () => { L.flood('ai_e6_attackers', { max: 4, gap: 4, until: 'stop_defend_spawners' }); L.spawn('room_enforcer');
        api.after(2, () => { F('e6_start_defending'); L.obj(undefined, 'defend_clarke');
          api.after(8, () => L.timed('clarke_unlocks_gate', this.UNLOCK_SECONDS, () => { F('e6_clark_unlock_done'); F('stop_defend_spawners'); L.obj(1); L.spawn('extra_defend_rushers'); })); }); }); });
    // F platform and the ending
    L.gate(297, () => L.flag('e6_clark_unlock_done'), () => { F('event7'); L.beat('event7');
      for (const a of api.actors()) if (a.id === this.heroes[0] && a.state !== 'dead') { a.shielded = false; api.kill(a, { attacker: 'script', mod: 'MOD_DELETED' }); } // Clarke's death IGC
      L.timed('clark_death', this.CLARK_DEATH_SECONDS, () => { F('clark_death_done'); L.spawn('ai_e7_platform1'); }); });
    L.spawnOn(3249, 'ai_e7_platform2'); L.spawnOn(3252, 'ai_e7_civ_back');
    L.gate(550, () => L.flag('clark_death_done'), () => { F('e7_final_fall'); L.spawn('ai_e7_civ');
      L.timed('final_fall', this.FINAL_FALL_SECONDS, () => { F('player_at_ending'); F('teleport_weaver'); L.spawn(['e7_enemies', 'e7_enemies_victims']); F('e7_enable_pistol'); api.after(this.PISTOL_TIMEOUT, () => this.pistol()); }); });
    L.use(2865, 'trig_e7_pistol', () => L.flag('e7_enable_pistol'), () => this.pistol());
    this.pistol = () => { if (L.flag('e7_pistol_grabbed')) return; F('e7_pistol_grabbed');
      L.timed('van_crash', this.VAN_SECONDS, () => { F('e7_van_crash'); L.spawn(['ally_sgt_1', 'ally_sgt_2', 'ally_sgt_3'], { hero: true }); L.obj(0); L.finish(this.OUTRO_SECONDS); }); };
  },
  step(api, dt) {
    const L = this.lite; L.step(dt);
    // waittill_ai_group_cleared( "e4_stealth" ) after the pipe walk (or a timeout)
    if (this.pipe && !L.flag('e4_pipe_down') && (L.alive(this.pipe) === 0 || api.time() - this.pipeAt > this.PIPE_TIMEOUT)) L.F('e4_pipe_down');
    // waittill_ai_group_cleared( "e5_slide" ) -> Clarke's detonation -> the descent battle
    if (this.slide && !this.sabotage && L.alive(this.slide) === 0) { this.sabotage = true;
      L.timed('clark_detonation', this.DETONATION_SECONDS, () => { L.F('e5_clark_detonation_done'); L.spawn('ai_e5_civ_rooftop'); api.after(4, () => { L.spawn(['ai_e5_descent_start', 'ai_e5_descent', 'ai_e5_descent_victim', 'ai_e5_descent_pusher']); }); }); }
    this.complete = L.complete;
  },
}; }
export default createKowloonScript;
