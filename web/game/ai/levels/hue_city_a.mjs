import { createBoLite } from './bo-lite.mjs';

// Hue City part 1 (hue_city_a, Black Ops) level script lite: hue_city_event1::event1_main (the rappel,
// the MACV) then hue_city_event1_reznov (the war room, Reznov's hall, the reveal -> nextmission).
// Pack trigger indexes (T#) from build/ai-campaign-pack-hue_city_a.json. Most of the MACV is MapEnts
// driven (trigger -> target spawners, color_manager chains, script_flag triggers), which the generic
// layer runs; this lite adds what the level script does. Vehicles (campaign-vehicles): the Spirit Huey
// the player rappels from and the Skydemon Huey (the d-pad air support stand-in) on its MACV path.
//   A the rappel from Spirit (repel anims, the napalm run, AA guns; TIMED) -> repel_done
//   B MACV top floor: first encounter T289 / T294 (first_encounter_done) -> hallway T355 (player_in_hallway)
//     -> the Skydemon fires through the wall (TIMED; the NVA in front of the player die, APPROXIMATED) ->
//     event1_skydemon_done -> after_skydemon T402 -> repel room T765: Bowman and the marines rappel in
//     (TIMED) -> bowman_repel_done -> civ mowdown T1466 / T865 -> stairs T563 T571 T581 -> safe room T983
//   C war room: after the safe room (outside_safe_room, T983) the breach T201 (slow-mo, TIMED) -> morse code guy, war_room_guys_1 / downstairs / RPGs
//     -> war_room_clear (no NVA left near the player, or WAR_ROOM_TIMEOUT)
//   D Reznov's hall T906 (player_in_hallway) -> T1007 -> rh_end_trig T907 (Reznov) -> the door breach
//     T1471 (TIMED) -> reznov_reveal_start -> 12.5 + 1 + 4 s -> in_reznov_room -> 2.5 s fade -> nextmission
export function createHueCityAScript() { return {
  level: 'hue_city_a',
  REPEL_SECONDS: 35, SKYDEMON_SECONDS: 18, BOWMAN_SECONDS: 10, BREACH_SECONDS: 4, WAR_ROOM_MIN: 15, WAR_ROOM_TIMEOUT: 90, REVEAL_SECONDS: 17.5, FADE_SECONDS: 2.5,
  init(api) {
    const L = this.lite = createBoLite(api, 'hue_city_a'), F = L.F, V = api.vehicles;
    // hue_city.gsc:494 trigger_off on the trigmeoff triggers; squad_to_reznov_hall_trig comes back on at on_warroom_floor (event1_reznov.gsc:215)
    api.triggerOff(946); api.onTrigger(942, () => api.triggerOn(946));
    this.woods = L.spawn('woods_struct_spawner', { hero: true, follow: true });
    this.spirit = V.spawn('spirit', { invulnerable: true });
    L.spawn(['nva_repel_spawner', 'repel_redshirt']);
    L.timed('rappel', this.REPEL_SECONDS, () => { F('repel_done'); L.obj(undefined, 'clear_macv'); if (this.spirit) V.kill(this.spirit, { attacker: 'script', mod: 'MOD_DELETED' }); });
    // B the Skydemon
    L.gate(355, () => L.flag('repel_done') && L.flag('first_encounter_done'), () => { F('player_in_hallway'); F('skydemon_firing_start'); F('event1_skydemon_ready');
      this.skydemon = V.spawn('macv_skydemon', { path: 'pf3_auto1262', invulnerable: true });
      L.timed('skydemon_mowdown', this.SKYDEMON_SECONDS, () => { const p = api.playerPos(); if (p) for (const a of api.actors()) if (a.team === 'axis' && a.state !== 'dead' && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) < 1500) api.kill(a, { attacker: 'macv_skydemon', mod: 'MOD_RIFLE_BULLET', weapon: 'huey_side_minigun' });
        F('skydemon_firing_stop'); F('event1_skydemon_done'); F('skydemon_delete'); if (this.skydemon) V.kill(this.skydemon, { attacker: 'script', mod: 'MOD_DELETED' }); }); });
    L.gate(765, () => L.flag('event1_skydemon_done'), () => { F('bowman_repel_go'); this.bowman = L.spawn('bowman_struct_spawner', { hero: true, follow: true }); L.spawn('friendly_repel_guys');
      L.timed('bowman_repel', this.BOWMAN_SECONDS, () => F('bowman_repel_done')); });
    api.onFlag('civ_mowdown_room', () => L.spawn('crawling_civilian'));
    // C the war room breach
    L.gate(201, () => L.flag('bowman_repel_done') && L.flag('outside_safe_room'), () => { F('player_breaching'); L.timed('war_room_breach', this.BREACH_SECONDS, () => { F('breach_done'); this.warAt = api.time(); L.spawn(['morse_code_guy', 'morse_code_guy_helper']); api.fireTrigger(651); api.fireTrigger(797); api.fireTrigger(830); }); });
    // D Reznov
    L.gate(906, () => L.flag('war_room_clear'), () => F('player_in_reznov_hall'));
    L.gate(1471, () => L.flag('player_in_reznov_hall'), () => { F('reznov_breach'); api.fireTrigger(907);
      L.timed('reznov_door_breach', this.BREACH_SECONDS, () => { F('reznov_reveal_start'); L.timed('reznov_reveal', this.REVEAL_SECONDS, () => { F('in_reznov_room'); L.obj(0); L.finish(this.FADE_SECONDS); }); }); });
  },
  step(api, dt) {
    const L = this.lite; L.step(dt);
    for (const a of api.actors()) if (a.team === 'allies' && /Reznov_Quagmire/.test(a.classname) && !a.shielded) a.shielded = true;
    // waittill_ai_group_cleared war_room_guys_1 / macv_far_balcony_spawners / war_room_downstair_guys
    if (this.warAt !== undefined && !L.flag('war_room_clear') && api.time() - this.warAt > this.WAR_ROOM_MIN) { const p = api.playerPos();
      if ((p && api.axisNear(p, 1800) === 0) || api.time() - this.warAt > this.WAR_ROOM_TIMEOUT) { L.F('war_room_clear'); L.beat('war_room_clear'); } }
    this.complete = L.complete;
  },
}; }
export default createHueCityAScript;
