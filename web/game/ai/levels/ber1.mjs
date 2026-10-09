// Berlin outskirts (ber1) level script lite: the objective chain of maps/ber1.gsc objectives()
// (ber1.gsc:560-615) with the scripted tanks as vehicle stand-ins (campaign-vehicles.mjs).
// Pack trigger indexes (T#) fire the original trigger flags/spawns on their own; this script
// adds the script-only flags, the scripted tank deaths and the timed cinematics.
//   train intro  boxcar 11.5 s + unlink 6 s (ber1_event1:1726-1733, 130-134)           TIMED
//   OBJ1 regroup at the berm: katyusha_wait (T2134) -> calling_intro_barrage, 5 s barrage
//        -> intro_barrage_complete, ruins_charge, objective_ruins, move_tanks_1 (event1:819-848)
//   OBJ2 clear the ruins / clocktower: move_tanks_3 when the office defenders thin out
//        (event1:1114-1134: office_guys < 4 on Wii, or suppressors + MGs dead) -> here: < 4 axis
//        within 1000 of the clocktower objective once ruins_retreat_trig is set           APPROXIMATED
//   OBJ3 the office: ev1_tank1 shoots the wall (office_wall_done), is rocketed (tank1_destroyed),
//        ev1_tank2 opens up -> start_office_building (event1:2452-3067); done at the
//        office_door_kick_trigger (T2135) -> objective_office_2                          TIMED tank beats
//   surrender (T2215): execution vignette -> execution_over (anim end or the 4 execution_axis
//        dead, event1:3234/3349); tank_go_through_wall (T2648): ev1_tank2 through the wall ->
//        tank_ambush -> objective_surrender, the tank is killed (event1:3151-3164)      TIMED
//   OBJ4 enter the asylum: asylum_start (T2136) ... entered_asylum (T2667)
//   OBJ5 clear the asylum: berlin_retreaters_trig (T4064) brings street_tank_1/2 (T-34s,
//        godmode, paths auto3889 / auto3930); done at asylum_exit (T2735)
//   OBJ6 push the Germans with the tanks: the tanks stop at street_tank_N_wait_exit_{0a,0b,1-5}
//        until outro_tank_move_* (T3575, T3576, T2736, T2808, T3122, T3353) / objective_end;
//        T3167 (target auto4299) -> commissar VO ~20 s -> objective_end -> mission_complete
//   The player's tank ride: the T-34 is usable but optional (makevehicleusable, tankride:505);
//   a rider holding the tank at a stop for RIDE_RELEASE s releases it (the stop triggers lie
//   ahead of the stops)                                                                 APPROXIMATED
const BERM = [-19, -5600, -494], CLOCKTOWER = [944, -368, -229.6];
const STOP = /^street_tank_\d_wait_exit_(0a|0b|[1-5])$/;
export function createBer1Script() { return {
  level: 'ber1',
  TRAIN_SECONDS: 17.5, BARRAGE_SECONDS: 5, WALL_SECONDS: 8, ROCKET_SECONDS: 4, TANK3_FAILSAFE: 8, EXECUTION_SECONDS: 10, WALL_CRUMBLE_SECONDS: 6, OUTRO_VO_SECONDS: 20, RIDE_RELEASE: 4,
  init(api) {
    this.obj = 0; this.complete = false; const V = api.vehicles;
    // the squad rides the boxcar with the player; the train is a cinematic, so they step off where the player does (APPROXIMATED)
    api.after(this.TRAIN_SECONDS, () => { const p = api.playerPos(); if (p) for (const a of api.actors()) if (a.team === 'allies' && a.state !== 'dead' && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) > 1500) api.warp(a, [p[0] + (Math.random() - .5) * 300, p[1] + (Math.random() - .5) * 300, p[2]]);
      api.setFlag('train_has_stopped'); this.obj = 1; api.emit('objective', { level: 'ber1', add: 1 }); });
    // OBJ1 -> barrage -> ruins
    api.onFlag('calling_intro_barrage', () => api.after(this.BARRAGE_SECONDS, () => { for (const f of ['intro_barrage_complete', 'ruins_charge', 'objective_ruins', 'move_tanks_1']) api.setFlag(f); this.obj = 2; api.emit('objective', { level: 'ber1', done: 1 }); }));
    api.onTrigger(2134, () => api.setFlag('calling_intro_barrage'));
    // the ruins and office defenders are spawned by the level script on the charge (event1 ruins threads)
    api.onFlag('ruins_charge', () => { for (const g of ['ruins_retreaters_initial', 'ruins_retreaters_right', 'ruins_retreaters_left', 'ruins_retreaters_center', 'ruins_house_guys', 'office_gunners', 'office_defend_spawners', 'tank_suppressor_spawner']) api.spawnGroup(g); });
    api.onFlag('objective_ruins', () => { this.tank1 = V.spawn('ev1_tank1', { path: 'auto3377' }); this.tank3 = V.spawn('tank_3', { path: 'auto3404' }); api.emit('script', { level: 'ber1', beat: 'tanks_roll' }); });
    // OBJ3: the office tank beats (all scripted deaths in the level)
    api.onFlag('move_tanks_3', () => {
      this.obj = 3; api.emit('objective', { level: 'ber1', done: 2 });
      api.after(this.TANK3_FAILSAFE, () => { if (this.tank3 && this.tank3.state !== 'dead') V.kill(this.tank3, { attacker: 'office_panzer_killer', mod: 'MOD_PROJECTILE' }); });
      api.after(this.WALL_SECONDS, () => { api.setFlag('office_wall_done');
        api.after(this.ROCKET_SECONDS, () => { if (this.tank1) V.kill(this.tank1, { attacker: 'shrek_bounce_spawner', mod: 'MOD_PROJECTILE' }); api.setFlag('tank1_disabled'); api.setFlag('tank1_destroyed');
          this.tank2 = V.spawn('ev1_tank2', { path: 'auto3400', invulnerable: true }); api.setFlag('start_office_building'); api.emit('script', { level: 'ber1', beat: 'office_open' }); }); });
    });
    api.onTrigger(2135, () => { api.setFlag('objective_office_2'); if (this.obj === 3) { this.obj = 4; api.emit('objective', { level: 'ber1', done: 3 }); } });
    // surrender / execution / the ambush
    api.onTrigger(2215, () => { api.setFlag('surrender_start'); this.execution = api.spawnGroup('execution_axis'); api.spawnGroup('execution_allies'); api.after(this.EXECUTION_SECONDS, () => api.setFlag('execution_over')); });
    api.onTrigger(2648, () => { api.setFlag('tank_go_through_wall'); api.after(this.WALL_CRUMBLE_SECONDS, () => { api.setFlag('tank_ambush'); api.setFlag('objective_surrender'); if (this.tank2) { this.tank2.invulnerable = false; V.kill(this.tank2, { attacker: 'ambush', mod: 'MOD_EXPLOSIVE' }); } api.emit('script', { level: 'ber1', beat: 'ambush' }); }); });
    // OBJ4 / OBJ5 / the street tanks
    api.onTrigger(2667, () => { api.setFlag('entered_asylum'); this.obj = Math.max(this.obj, 5); api.emit('objective', { level: 'ber1', done: 4 }); });
    api.onTrigger(4064, () => {
      const waitAt = n => { const m = STOP.exec(n.noteworthy ?? ''); return m ? (m[1] === '5' ? 'objective_end' : 'outro_tank_move_' + m[1]) : null; };
      this.street = [V.spawn('street_tank_1', { path: 'auto3889', invulnerable: true, waitAt }), V.spawn('street_tank_2', { path: 'auto3930', invulnerable: true, waitAt })].filter(Boolean);
      api.emit('script', { level: 'ber1', beat: 'street_tanks', count: this.street.length });
    });
    api.onTrigger(2735, () => { api.setFlag('asylum_exit'); api.spawnGroup('outro_retreaters_1'); this.obj = 6; api.emit('objective', { level: 'ber1', done: 5 }); });
    api.onFlag('outro_tank_move_1', () => api.setFlag('outro_tank_riders_safe')); // tank1_riders unload (tankride:922-973)
    api.onTrigger(3167, () => { if (this.ending) return; this.ending = true; api.emit('script', { level: 'ber1', beat: 'commissar' }); api.after(this.OUTRO_VO_SECONDS, () => { api.setFlag('objective_end'); this.complete = true; api.emit('objective', { level: 'ber1', done: 6 }); api.emit('mission_complete', { level: 'ber1', time: api.time() }); }); });
  },
  step(api) {
    // The squad (sarge, hero1, commissar) starts in the boxcar, its own path-graph island: when one is far off with no route it is moved to the player's area (APPROXIMATED, as in the Vendetta lite)
    if (api.time() >= (this.followAt ?? 0)) { this.followAt = api.time() + 2; const p = api.playerPos();
      if (p) for (const a of api.actors()) if (a.team === 'allies' && a.state !== 'dead' && /sarge|hero\d|commissar/.test(a.classname) && Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) > 1500 && !api.routeTo(a, p)) { api.warp(a, [p[0] + (Math.random() - .5) * 300, p[1] + (Math.random() - .5) * 300, p[2]]); api.emit('script', { level: 'ber1', beat: 'squad_catch_up' }); } }
    if (this.obj === 2 && api.flag('ruins_retreat_trig') && !api.flag('move_tanks_3') && api.axisNear(CLOCKTOWER, 1000) < 4) api.setFlag('move_tanks_3');
    if (this.execution && !api.flag('execution_over') && this.execution.length && api.actors().filter(a => this.execution.includes(a.id) && a.state !== 'dead').length === 0) api.setFlag('execution_over');
    // a player riding a stopped street tank releases its stop after RIDE_RELEASE s (stand-in, see above)
    const p = api.playerPos();
    for (const v of this.street ?? []) if (p && v.waitFlag && api.time() - v.waitSince > this.RIDE_RELEASE && Math.hypot(p[0] - v.pos[0], p[1] - v.pos[1]) < 96 && v.waitFlag !== 'objective_end') { api.setFlag(v.waitFlag); api.emit('script', { level: 'ber1', beat: 'ride_release', flag: v.waitFlag }); }
  },
}; }
export default createBer1Script;
