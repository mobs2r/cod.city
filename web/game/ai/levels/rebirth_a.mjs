import { createBoLite } from './bo-lite.mjs';

// Rebirth part 1 (rebirth_a, Black Ops) level script lite: the default start (mason_stealth) runs
// rebirth_mason_stealth (event_mason_stealth_done) then rebirth_mason_lab (event_mason_lab_done ->
// nextmission). Pack trigger indexes (T#) from build/ai-campaign-pack-rebirth_a.json; the lab's
// spawn triggers (nw mason_lab_spawner, target pf8_*) and Reznov's color chain are fired by the generic
// layer. The stealth game itself (sight checks, stealth_broken_check fail) is not run: the docks
// patrols spawn and walk, and their scripted kills are timed (APPROXIMATED). No vehicles needed
// (the roof Hip and the stealth Hip only fly by).
//   A docks: the crate (crane drop, investigate dialogue, garrote kill; TIMED) -> crate_kill_success ->
//     first cover (TIMED) -> crane_start -> crate_drop_done -> wait_for_crane T121 -> the hatchet kill
//     (TIMED) -> hatchet_throw_done -> second cover T312 / ready_stealth_kill T309 -> third pass T445
//     (patrol walk, TIMED) -> third_pass_clear -> alley kill T669
//   B cliff: near_cliff T416 (carter_climb_kill, lab_approach_done) -> pulldown T415 -> the pull-down
//     (TIMED) -> pull_down_done -> distant_explosion_kickoff T43 (dialogue, TIMED) -> roof T25 / T247 ->
//     at_elevator_shaft T30 -> elevator_top T317 -> elevator_cable T329 -> the cable slide + Reznov's
//     elevator kill (TIMED) -> event_mason_stealth_done
//   C lab: the entrance (TIMED) -> event_lab_entrance_done -> the lab fight (generic spawns) ->
//     weaver_at_security_door T911 -> mason_flash_first_floor cleared (or LAB_TIMEOUT) ->
//     start_lead_to_steiner T1162 -> player_in_hall T1101 -> open_steiners_door T1319 (use) ->
//     confront Steiner IGC (TIMED) -> confront_steiner_1 -> event_mason_lab_done -> nextmission
export function createRebirthAScript() { return {
  level: 'rebirth_a',
  CRATE_SECONDS: 40, COVER_SECONDS: 9, CRANE_SECONDS: 10, HATCHET_SECONDS: 12, PATROL_SECONDS: 10, PULLDOWN_SECONDS: 6, EXPLOSION_DIALOGUE: 8,
  SLIDE_SECONDS: 8, ELEVATOR_KILL_SECONDS: 10, ENTRANCE_SECONDS: 5, LAB_TIMEOUT: 60, STEINER_SECONDS: 30,
  init(api) {
    const L = this.lite = createBoLite(api, 'rebirth_a'), F = L.F;
    // A stealth kill done by Reznov or the player (the scripted anims): the Spetsnaz near the player die.
    this.killNear = r => { const p = api.playerPos(); if (p) for (const a of api.actors()) if (a.team === 'axis' && a.state !== 'dead' && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < r) api.kill(a, { attacker: 'reznov', mod: 'MOD_MELEE' }); };
    this.reznov = L.spawn('reznov', { hero: true, follow: true });
    L.spawn(['intro_worker_garrote', 'intro_worker']); L.obj(undefined, 'infiltrate');
    L.timed('crate', this.CRATE_SECONDS, () => { F('start_crate_stopped'); F('crate_dialogue_done'); F('crate_investigate_done'); F('crate_kill_success'); F('crate_kill_done');
      for (const a of api.actors()) if (a.team === 'allies' && /Engineer/.test(a.classname) && a.state !== 'dead') api.kill(a, { attacker: 'script' });
      L.timed('first_cover', this.COVER_SECONDS, () => { F('crane_start'); F('first_cover_done'); L.spawn('hatchet_kill_start_patroller'); api.after(this.CRANE_SECONDS, () => F('crate_drop_done')); }); });
    L.gate(121, () => L.flag('crate_drop_done'), () => { F('hatchet_kill_start'); L.timed('hatchet_kill', this.HATCHET_SECONDS, () => { F('hatchet_kill_success'); F('hatchet_throw_done'); F('patrol_clear'); this.killNear(1500); }); });
    api.onTrigger(312, () => { F('second_cover_done'); F('second_hatchet_kill_ready'); F('second_crate_drop_done'); });
    api.onTrigger(309, () => F('second_hatchet_kill_ready'));
    L.gate(445, () => L.flag('hatchet_throw_done'), () => L.timed('third_pass', this.PATROL_SECONDS, () => { F('third_cover_done'); F('third_pass_clear'); }));
    api.onTrigger(669, () => this.killNear(1200));
    // B the cliff, the roof, the elevator
    L.gate(416, () => L.flag('third_pass_clear'), () => { L.spawn('carter_climb_kill'); F('lab_approach_done'); });
    L.gate(415, () => L.flag('lab_approach_done'), () => { F('pull_down_start'); L.timed('pull_down', this.PULLDOWN_SECONDS, () => { F('pull_down_resolve'); F('pull_down_success'); F('pull_down_done'); this.killNear(400); }); });
    L.gate(43, () => L.flag('pull_down_done'), () => { F('distant_explosion_triggered'); L.timed('distant_explosion', this.EXPLOSION_DIALOGUE, () => F('distant_explosion_done')); });
    api.onTrigger(25, () => api.after(3, () => F('roof_guard_died')));
    api.onTrigger(30, () => F('player_at_elevator'));
    L.gate(329, () => L.flag('distant_explosion_triggered') && L.flag('player_at_elevator'), () => { F('elevator_slide_start'); L.timed('elevator_slide', this.SLIDE_SECONDS, () => { F('player_slide_done'); F('elevator_slide_done'); F('elevator_kill_reznov_start');
      L.timed('elevator_kill', this.ELEVATOR_KILL_SECONDS, () => { F('elevator_vig_done'); F('elevator_kill_done'); F('event_mason_stealth_done'); L.obj(0, 'find_steiner');
        L.timed('lab_entrance', this.ENTRANCE_SECONDS, () => { F('event_lab_entrance_done'); F('mason_doors_setup_done'); }); }); }); });
    // C the lab and Steiner
    L.gate(911, () => L.flag('event_lab_entrance_done'), () => { this.flashAt = api.time(); L.beat('flash_room'); });
    L.gate(1101, () => L.flag('lead_to_steiner'), () => F('player_in_hall'));
    L.use(1319, 'open_steiners_door', () => L.flag('player_in_hall'), () => { L.spawn('steiner_confrontation');
      L.timed('confront_steiner', this.STEINER_SECONDS, () => { F('confront_steiner_1'); F('event_mason_lab_done'); L.obj(1); L.finish(); }); });
  },
  step(api, dt) {
    const L = this.lite;
    L.step(dt);
    // waittill_ai_group_cleared( "mason_flash_first_floor" ) -> trigger_use( "start_lead_to_steiner" )
    if (this.flashAt !== undefined && !L.flag('lead_to_steiner')) { const p = api.playerPos(); const left = p ? api.axisNear(p, 1500) : 0;
      if (left === 0 || api.time() - this.flashAt > this.LAB_TIMEOUT) { L.F('lead_to_steiner'); api.fireTrigger(1162); } }
    this.complete = L.complete;
  },
}; }
export default createRebirthAScript;
