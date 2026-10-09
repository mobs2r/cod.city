import { createBoLite } from './bo-lite.mjs';

// Vorkuta part 1 (vorkuta_a, Black Ops) level script lite: vorkuta_events() = vorkuta_a_mine::main
// (event_1_intro -> event_2_escape -> event_3_inclinator -> event_4_exit) then
// vorkuta_a_surface::surface_main (tower -> slingshot -> courtyard) -> nextmission. Pack trigger
// indexes (T#) from build/ai-campaign-pack-vorkuta_a.json; the sm_* trigger_radius spawn managers that
// target prisoner / guard spawners are fired by the generic layer. Vehicles (campaign-vehicles):
// the courtyard GAZ-66 trucks and the Hip on their own vehicle paths.
//   A intro IGC (Reznov, the guard, the punch and melee prompts; TIMED) -> flag_intro_fight_done
//   B riot: mine_move_reznov_01 T327 -> vignettes T259 -> Sergei's intro T297 (mine_move_reznov_02) ->
//     flag_sergei_intro_start, Sergei (TIMED) -> flag_sergei_intro_over -> T332 T333 T469 ->
//     the inclinator T377 / inside_elevator T251 -> the ride (TIMED; heroes warp) -> elevator_arrived
//   C exit: T349 (mine_clean_up_2) -> T389 player_ready_to_exit -> the doors (TIMED) -> flag_exit_mine
//     -> tower_start -> the bridge guard (TIMED) -> flag_bridge_done -> flag_obj_step_3
//   D tower ("omaha"): start_cart T630 -> flag_cart_start, cart_left_guy, MG_tower_guards; chase T656
//     T633; window T746; c_wave_4 T776 (shoot_tower) -> Reznov's slingshot fireball (TIMED) -> tower_done
//     (the MG tower's distance kill on a player who leaves the cart is not run: APPROXIMATED)
//   E slingshot: slingshot_start T517 -> flag_slingshot_interior T1721 (+8 s flag_obj_step_4) -> roof
//     T896 -> T898 / slingshot_activate T812 -> player_on_slingshot, sling_guards -> 4 targets (the
//     trigger_damage sling_trigs, or SLINGSHOT_SECONDS; APPROXIMATED) -> slingshot_roof_done ->
//     sm_courtyard_friendly_1 + courtyard_gate_chain -> the KS-23 (T1723 / back at T896) -> player_has_shotgun
//   F courtyard: sm_courtyard_start T1008 -> wave1 -> shoot the gate lock T1200 (the player at it for
//     SHOOT_SECONDS, APPROXIMATED) -> flag_obj_step_5, courtyard_enter -> T958 T1155 -> heli trig T1115
//     (trucks + the Hip) -> T1281 T1158 T1282 -> roof T1350 -> T1318 -> rope guys (T1316) -> rope gun T1317
//     -> the Hip hit (TIMED) -> flag_heli_hit -> crash (TIMED) -> courtyard_done -> fade 3 s -> nextmission
export function createVorkutaAScript() { return {
  level: 'vorkuta_a',
  INTRO_SECONDS: 50, SERGEI_SECONDS: 20, INCLINATOR_SECONDS: 30, DOORS_SECONDS: 8, BRIDGE_SECONDS: 8, FIREBALL_SECONDS: 10,
  SLINGSHOT_SECONDS: 40, SHOOT_SECONDS: 2, ROPE_GUYS_SECONDS: 8, HELI_HIT_SECONDS: 6, CRASH_SECONDS: 10, OUTRO_SECONDS: 3,
  init(api) {
    const L = this.lite = createBoLite(api, 'vorkuta_a'), F = L.F, V = api.vehicles;
    this.reznov = L.spawn('reznov', { hero: true, follow: true });
    api.after(8, () => { api.fireTrigger(328); api.fireTrigger(455); }); // unfreeze: trigger_use sm_mine_prisoners_start / _top_start
    L.timed('intro_fight', this.INTRO_SECONDS, () => { F('flag_intro_punch_happened'); F('flag_intro_melee_happened'); F('flag_intro_fight_done'); F('flag_obj_step_1'); L.obj(0, 'follow_reznov'); L.spawn('mine_guard'); });
    // B riot
    api.onTrigger(327, () => api.after(4, () => F('flag_obj_step_2')));
    L.gate(297, () => L.flag('flag_intro_fight_done'), () => { F('flag_sergei_intro_start'); this.sergei = L.spawn('sergei', { hero: true, follow: true }); L.timed('sergei_intro', this.SERGEI_SECONDS, () => F('flag_sergei_intro_over')); });
    L.gate(251, () => L.flag('flag_sergei_intro_over'), () => { F('flag_player_in_inclinator'); F('flag_reznov_in_inclinator'); F('flag_sergei_in_inclinator'); F('flag_front_passengers_in_inclinator'); F('flag_inclinator_moving');
      L.timed('inclinator_ride', this.INCLINATOR_SECONDS, () => { F('flag_sergei_skewer'); F('elevator_arrived'); L.spawn('inclinator_exit_guard'); }); });
    // C exit and the bridge
    L.gate(389, () => L.flag('elevator_arrived'), () => L.timed('mine_doors', this.DOORS_SECONDS, () => { F('flag_exit_mine'); F('tower_start'); L.spawn('omaha_bridge_guard');
      L.timed('bridge', this.BRIDGE_SECONDS, () => { F('flag_bridge_done'); api.after(.5, () => { F('flag_obj_step_3'); L.obj(1, 'tower'); }); }); }));
    // D the tower
    L.gate(630, () => L.flag('flag_bridge_done'), () => { F('flag_cart_start'); L.beat('cart_start'); api.fireTrigger(701); L.spawn(['cart_left_guy', 'MG_tower_guards']); });
    L.spawnOn(656, ['chase_guy', 'chase_guard']); L.spawnOn(633, ['chase_guy2', 'chase_guard2']); L.spawnOn(746, 'window_guard');
    api.onFlag('shoot_tower', () => { if (this.fireball) return; this.fireball = true; L.timed('slingshot_fireball', this.FIREBALL_SECONDS, () => { F('tower_done'); F('flag_cart_end'); L.obj(2, 'slingshot');
      for (const a of api.actors()) if (a.team === 'axis' && a.state !== 'dead' && /guard_AK47/.test(a.classname) && a.pos[2] > 1300) api.kill(a, { attacker: 'script', mod: 'MOD_EXPLOSIVE' }); }); });
    // E the slingshot
    api.onTrigger(1721, () => { F('flag_slingshot_interior'); api.after(8, () => F('flag_obj_step_4')); });
    L.gate(812, () => L.flag('flag_player_on_roof') && L.flag('tower_done'), () => { F('player_on_slingshot'); this.slingGuards = L.spawn('sling_guards'); this.targets = new Set();
      L.timed('slingshot', this.SLINGSHOT_SECONDS, () => this.slingDone()); });
    api.onWorldEvent('damage_trigger', d => { if ([810, 811, 815, 846].includes(d?.index) && this.targets && !this.targets.has(d.index)) { this.targets.add(d.index); L.beat('sling_target_destroyed', { index: d.index }); if (this.targets.size >= 4) this.slingDone(); } });
    this.slingDone = () => { if (this.slung) return; this.slung = true; for (const a of api.actors()) if (this.slingGuards?.includes(a.id) && a.state !== 'dead') api.kill(a, { attacker: 'player', mod: 'MOD_EXPLOSIVE' });
      F('slingshot_roof_done'); L.beat('slingshot_roof_done'); api.fireTrigger(1206); api.fireTrigger(956); L.obj(3, 'shotgun'); };
    const shotgun = () => { if (L.flag('player_has_shotgun')) return; F('player_has_shotgun'); L.spawn('step_5_prisoner'); L.obj(4, 'shoot_lock'); };
    L.gate(1723, () => this.slung, shotgun); L.gate(896, () => this.slung, shotgun);
    // F the courtyard
    api.onTrigger(1008, () => L.spawn('wave1'));
    api.onTrigger(958, () => { for (const a of api.actors()) if (a.team === 'axis' && a.state !== 'dead' && a.pos[1] < 6000 && a.pos[0] < -1800) api.kill(a, { attacker: 'script' }); });
    api.onTrigger(1155, () => api.fireTrigger(1255));
    api.onTrigger(1115, () => { if (this.heli) return; L.beat('courtyard_vehicles');
      this.trucks = [V.spawn('courtyard_truck1', { path: 'pf549_auto2131', health: 600 }), V.spawn('courtyard_truck2', { path: 'pf549_auto2135', health: 600 })].filter(Boolean);
      this.heli = V.spawn('courtyard_heli', { path: 'pf549_auto2141', invulnerable: true }); L.spawn('gate_guy'); });
    api.onTrigger(1316, () => { if (this.ropeGuys) return; this.ropeGuys = L.spawn(['rope_guy1', 'rope_guy2']); L.timed('rope_guys_killed', this.ROPE_GUYS_SECONDS, () => { for (const a of api.actors()) if (this.ropeGuys.includes(a.id) && a.state !== 'dead') api.kill(a, { attacker: 'courtyard_heli' }); F('rope_guys_dead'); }); });
    L.gate(1317, () => L.flag('rope_guys_dead'), () => { F('flag_has_rope_gun'); L.timed('rope_gun_on_heli', this.HELI_HIT_SECONDS, () => { F('flag_heli_hit');
      L.timed('heli_crash', this.CRASH_SECONDS, () => { if (this.heli) { this.heli.invulnerable = false; V.kill(this.heli, { attacker: 'player', mod: 'MOD_PROJECTILE' }); }
        F('heli_crash_done'); F('courtyard_done'); L.obj(5); L.finish(this.OUTRO_SECONDS); }); }); });
  },
  step(api, dt) {
    const L = this.lite; L.step(dt);
    // courtyard_gate_damage (trigger_damage): the player at the lock for SHOOT_SECONDS stands in for the shot
    if (L.flag('player_has_shotgun') && !L.flag('flag_obj_step_5')) { const t = api.trigger(1200); this.lock = t && api.playersNear(t.center ?? t.origin, 400) ? (this.lock ?? 0) + dt : 0;
      if (this.lock >= this.SHOOT_SECONDS) { L.F('flag_obj_step_5'); L.beat('gate_lock_shot'); api.fireTrigger(1019); L.obj(undefined, 'escape'); } }
    this.complete = L.complete;
  },
}; }
export default createVorkutaAScript;
