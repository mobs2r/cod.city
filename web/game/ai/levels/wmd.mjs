import { createBoLite } from './bo-lite.mjs';

// WMD (wmd, Black Ops) level script lite: wmd_events() = snow_hide_main -> approach_main -> radar_main ->
// basejump_main -> base_main (finish_avalanche -> white fade -> nextmission). The beat chain follows the
// wmd_objectives flags (wmd_util.gsc). Pack trigger indexes (T#) from build/ai-campaign-pack-wmd.json.
// The stealth layer (_stealth spotted / corpse found -> area_alerted) is not run: the patrols and posts
// spawn and fight when engaged. Player-move cinematics are timed stand-ins (APPROXIMATED): the snow
// hide reveal, the rappel, the breaches, the sabotage, the parachute signal, the base jump freefall,
// the truck ride and the avalanche. Vehicles (campaign-vehicles): the warehouse unload trucks and the
// escape truck on their own vehicle paths.
//   A snow hide: the patrol walks over the buried squad (TIMED) -> patrol_done -> guardhouse T1652 ->
//     the dog handler pass (hide_again; TIMED) -> prone_over T1889 -> guardhouse colors -> clear_rappel ->
//     obj_insertion_b -> rappel_hookup T1860 (obj_insertion_c, obj_substation) -> the rappel (TIMED) ->
//     hookup -> power_breach T1861 (go_breach, slow-mo; TIMED) -> power_bld_guards -> victim_dead
//   B approach: to_choppers T1500 (wood choppers) -> radar installation T1453 -> jump down T1979 ->
//     approach T2167 (the yard posts) -> stair guy T1627 (hinge_breach) -> stair_dead -> stackup
//   C radar: knife throw T652 (TIMED) -> knife_done -> at_hinges T1858 -> the comm station breach (TIMED)
//     -> control guys -> cleared (or CONTROL_TIMEOUT) -> obj_radar -> sabotage_relay T605 (use) -> the wires
//     (TIMED) -> relay_station_sabotaged
//   D ledge: breadcrumbs T795 T796 T797 (ledge_spawn T673) -> the SA-2 launch (TIMED) -> the parachute
//     signal -> trigger_basejump T2255 -> players_jumped -> the freefall + canopy (TIMED) -> players_landed
//   E base: post-land colors T3526 -> field (spawner_field_*) -> streets T2536 / mgunner T2529 -> interior
//     door T2826 (interior_door_kick) -> diving_guy T3590 -> Steiner enters T2641 -> the office scene
//     (TIMED) -> steiner_office_start_main -> warehouse_fight_prepare (unload trucks, office / rear lines)
//     -> warehouse cleared T3222 (or WAREHOUSE_TIMEOUT) -> escape: the truck (TIMED ride) -> player_on_truck
//     -> the avalanche (TIMED) -> finish_avalanche -> 1 s white fade + 3 s -> nextmission
export function createWmdScript() { return {
  level: 'wmd',
  SNOW_HIDE_SECONDS: 70, DOG_PASS_SECONDS: 20, GUARDHOUSE_SECONDS: 15, RAPPEL_SECONDS: 20, BREACH_SECONDS: 5, POWER_TIMEOUT: 30, KNIFE_SECONDS: 8, STAIR_TIMEOUT: 25, CONTROL_TIMEOUT: 60,
  SABOTAGE_SECONDS: 6, SA2_SECONDS: 12, BASEJUMP_SECONDS: 35, STEINER_SECONDS: 30, WAREHOUSE_TIMEOUT: 90, TRUCK_SECONDS: 40, AVALANCHE_SECONDS: 15, OUTRO_SECONDS: 4,
  init(api) {
    const L = this.lite = createBoLite(api, 'wmd'), F = L.F, V = api.vehicles;
    this.squad = L.spawn(['spawner_harris', 'spawner_weaver', 'spawner_brooks'], { hero: true, follow: true }); F('heroes_spawned');
    L.obj(undefined, 'insertion'); F('obj_insertion_a');
    // A the snow hide, the guardhouse, the rappel, the power building
    L.spawn(['patrol1_01', 'patrol1_02', 'patrol1_05', 'patrol1_06', 'patrol1_09', 'patrol1_10', 'patrol1_11', 'patrol1_12', 'patrol1_13']);
    L.timed('snow_hide', this.SNOW_HIDE_SECONDS, () => { F('patrol_done'); for (const a of api.actors()) if (a.team === 'axis' && a.state !== 'dead' && /patrol|winter_FAMAS|winter_LMG|RPG/.test(a.classname) && a.pos[2] > 42800) api.kill(a, { attacker: 'script', mod: 'MOD_DELETED' }); api.fireTrigger(1651); });
    L.gate(1652, () => L.flag('patrol_done'), () => { L.spawn('dog_handler'); F('hide_again'); L.timed('dog_pass', this.DOG_PASS_SECONDS, () => { F('prone_over'); this.guardhouse(); }); });
    api.onTrigger(1889, () => { if (L.flag('hide_again')) { F('prone_over'); this.guardhouse(); } });
    this.guardhouse = () => { if (this.gh) return; this.gh = true; api.after(4, () => { api.fireTrigger(1086); api.fireTrigger(1883); api.fireTrigger(1884);
      L.timed('guardhouse', this.GUARDHOUSE_SECONDS, () => { F('clear_rappel'); F('obj_insertion_b'); L.beat('rappel_prepare'); }); }); };
    L.gate(1860, () => L.flag('clear_rappel'), () => { F('obj_insertion_c'); F('obj_substation'); L.timed('rappel', this.RAPPEL_SECONDS, () => F('hookup')); });
    L.gate(1861, () => L.flag('hookup'), () => { F('go_breach'); L.timed('power_breach', this.BREACH_SECONDS, () => { this.power = L.spawn(['power_bld_guards', 'overrail_victim']); this.powerAt = api.time(); }); });
    // B the approach
    L.spawnOn(1500, 'wood_choppers');
    api.onTrigger(1453, () => { F('jump_down'); F('obj_personnel_a_b'); });
    L.spawnOn(1979, 'spawner_jump_down');
    api.onFlag('approach', () => { if (this.yard) return; this.yard = true; L.spawn(['shovelers', 'welder', 'left_side_smoker', 'gaz_guys', 'radar_patroller', 'roof_guy', 'spawner_approach', 'spawner_crossroad']); F('crossroad'); });
    L.gate(1627, () => L.flag('victim_dead'), () => { F('hinge_breach'); this.stairGuys = L.spawn(['stair_guy', 'stair_guy2']); this.stairAt = api.time(); });
    // C the radar station
    L.gate(652, () => L.flag('stackup'), () => { L.spawn('knife_throw_guys'); L.timed('knife_throw', this.KNIFE_SECONDS, () => { F('knife_done'); for (const a of api.actors()) if (a.team === 'axis' && a.state !== 'dead' && /winter_FAMAS/.test(a.classname) && Math.hypot(a.pos[0] - 12697, a.pos[1] + 29802) < 300) api.kill(a, { attacker: 'weaver', mod: 'MOD_MELEE' }); }); });
    L.gate(1858, () => L.flag('knife_done'), () => { F('at_hinges'); L.timed('comm_station_breach', this.BREACH_SECONDS, () => { this.controlAt = api.time();
      L.spawn(['control_guy', 'control_lmg', 'desk_guy', 'desk_guy02', 'spetz1', 'spetz2', 'floor_guy', 'repel_breach_guys']); }); });
    L.use(605, 'sabotage_relay', () => L.flag('obj_radar'), () => L.timed('sabotage', this.SABOTAGE_SECONDS, () => { F('relay_station_sabotaged'); L.obj(1, 'jump_point'); }));
    // D the ledge, the SA-2, the base jump
    L.spawnOn(673, ['ledge_guy', 'ledge_rpg']);
    L.gate(797, () => L.flag('relay_station_sabotaged'), () => L.timed('sa2_launch', this.SA2_SECONDS, () => { F('missile_done'); F('player_signaled_reznov'); }));
    L.gate(2255, () => L.flag('player_signaled_reznov'), () => { F('players_jumped'); for (const a of api.actors()) if (a.team === 'axis' && a.state !== 'dead') api.kill(a, { attacker: 'script', mod: 'MOD_DELETED' });
      L.timed('base_jump', this.BASEJUMP_SECONDS, () => { F('player_opened_chute'); F('players_landed'); L.obj(2, 'infiltrate'); L.spawn(['spawner_field_pacing_guards', 'spawner_field_truck_guards', 'spawner_field_guard', 'spawner_field_working_guard', 'spawner_fire_guy']);
        for (const a of api.actors()) if (this.squad.includes(a.id) && a.state !== 'dead') { const p = api.playerPos(); if (p) api.warp(a, p); } }); });
    // E the base, Steiner, the warehouse, the escape
    L.spawnOn(2529, 'spawner_base_mgunner');
    L.gate(2826, () => L.flag('players_landed'), () => { F('interior_door_kick'); L.spawn(['spawner_interior_door_fallback', 'spawner_interior_fight_a', 'spawner_interior_firebarrel', 'spawner_interior_hole_manager']); });
    api.onFlag('diving_guy', () => L.spawn('diving_guy'));
    L.gate(2641, () => L.flag('interior_door_kick'), () => L.timed('steiner_office', this.STEINER_SECONDS, () => { F('steiner_office_start_main'); F('warehouse_fight_prepare'); this.warehouseAt = api.time(); L.obj(3, 'escape');
      this.trucks = [V.spawn('warehouse_veh_unload_truck1', { path: 'pf571_auto212', health: 600 }), V.spawn('warehouse_veh_unload_truck2', { path: 'pf571_auto207', health: 600 })].filter(Boolean);
      L.spawn(['warehouse_spawner_unload_office_line', 'warehouse_spawner_unload_rear_line', 'spawner_truck_gunner', 'spawner_truck_driver']); }));
    L.gate(3222, () => L.flag('warehouse_fight_prepare'), () => this.escape());
    this.escape = () => { if (this.escaping) return; this.escaping = true; F('warehouse_cleared'); this.truck = V.spawn('vehicle_escape_truck', { path: 'vnode_truck_mg_path', invulnerable: true });
      L.timed('truck_escape', this.TRUCK_SECONDS, () => { F('player_on_truck'); L.spawn(['pre_avalanche', 'rpg_avalanche1', 'rpg_avalanche2']);
        L.timed('avalanche', this.AVALANCHE_SECONDS, () => { F('finish_avalanche'); F('base_complete'); L.obj(4); L.finish(this.OUTRO_SECONDS); }); }); };
  },
  step(api, dt) {
    const L = this.lite; L.step(dt);
    // the over-rail victim scene (align_node 'reunited'): the guards down, or POWER_TIMEOUT (APPROXIMATED)
    if (this.power && !L.flag('victim_dead') && (L.alive(this.power) === 0 || api.time() - this.powerAt > this.POWER_TIMEOUT)) L.F('victim_dead');
    if (this.stairGuys && !L.flag('stair_dead') && (L.alive(this.stairGuys) === 0 || api.time() - this.stairAt > this.STAIR_TIMEOUT)) { L.F('stair_dead'); api.after(2, () => L.F('stackup')); }
    // waittill_ai_group_cleared( "control_guys" ) -> obj_radar
    if (this.controlAt !== undefined && !L.flag('obj_radar')) { const p = api.playerPos(); if ((p && api.time() - this.controlAt > 5 && api.axisNear(p, 1500) === 0) || api.time() - this.controlAt > this.CONTROL_TIMEOUT) { L.F('obj_radar'); L.obj(0, 'sabotage'); } }
    if (this.warehouseAt !== undefined && !this.escaping && api.time() - this.warehouseAt > this.WAREHOUSE_TIMEOUT) this.escape();
    this.complete = L.complete;
  },
}; }
export default createWmdScript;
