// Seelow (see1, "Ring of Steel") level script lite: the event chain of maps/see1.gsc (the
// switch at see1.gsc:207-214 runs opening -> event1 -> event2 -> event3), with the Tigers and
// the ending T-34s as vehicle stand-ins (campaign-vehicles.mjs). Pack trigger indexes (T#).
//   intro       player-hands intro until intro_hands_end (opening:340)                     TIMED
//   OBJ1 to the river: opening_obj_trig1 (T1889), flame_spawn_trigger (T1124), event_1_ends (T1134);
//        done at ev1_move_init_enemies (T1185) -> OBJ2 choose a path (T1610 left / T1741 right),
//        end_forest (T1875)
//   OBJ3 eliminate 4 tanks: ev2_spawn_battle_1 (T2446) -> ev2_tank1/2 (King Tigers, spawngroup 200),
//        ev2_tank_battle_2 (T2266, or both dead, event2:477-482) -> ev2_tank3/4 (group 201);
//        each dies to 2 player rocket hits (see1_code check_for_panzershreck_hit(2)) and sets
//        ev2_tankN_destroyed; all four -> all_tanks_destroyed (event2:200)
//   OBJ4 regroup at the barn: ev2_regroup_barn (T2569) once hero1 is in place (ev2_regroup_time,
//        TIMED) -> the barn door -> ev2_tank5 (group 202) -> destroy it (2 hits) -> follow into
//        the barn: pacing_ready when ev2_t34_24 ends its path (TIMED) -> charge up the road,
//        ev2_ends (T3101)
//   OBJ4 enter camp: ev3_opel_move (T386, or 20 s after ev3_opel_spawn T284, event3:457-462)
//   OBJ4 clear camp: retreat_starts (T4465) -> +2.5 s ending_truck3 (a T-34) -> +4 s -> its path end
//        -> retreat_done_done (event3:1102-1113)                                            TIMED drive
//   OBJ5 to the train station: final_regroup (T4727) + ending_tank_ready (ev3_ending_tanks_ride at its
//        path end) + Reznov's cheer 2.7 s -> reznov_on_tank -> 12 s -> nextmission (event3:253-258)
const TIGERS = { ev2_tank1: 'ev2_tank_1_start_1', ev2_tank2: 'ev2_tank_2_start_1', ev2_tank3: 'ev2_start_tank3', ev2_tank4: 'ev2_start_tank4' };
export function createSee1Script() { return {
  level: 'see1',
  INTRO_SECONDS: 12, REGROUP_SECONDS: 3, PACING_SECONDS: 20, OPEL_SECONDS: 20, DRIVE_SECONDS: 20, CHEER_SECONDS: 2.7, END_WAIT: 12,
  init(api) {
    const V = api.vehicles; this.obj = 0; this.complete = false; this.tanks = new Map();
    api.after(this.INTRO_SECONDS, () => { api.setFlag('intro_hands_end'); this.obj = 1; api.emit('objective', { level: 'see1', add: 1 }); });
    api.onTrigger(1185, () => { if (this.obj < 2) { this.obj = 2; api.emit('objective', { level: 'see1', done: 1 }); } });
    const tiger = name => { if (this.tanks.has(name)) return; const v = V.spawn(name, { path: TIGERS[name] ?? null, hitsToKill: 2 }); this.tanks.set(name, v); };
    const battle2 = () => { if (this.battle2) return; this.battle2 = true; tiger('ev2_tank3'); tiger('ev2_tank4'); };
    api.onTrigger(2446, () => { tiger('ev2_tank1'); tiger('ev2_tank2'); api.setFlag('ev2_tank1_spawned'); api.setFlag('ev2_tank2_spawned'); this.obj = 3; api.emit('objective', { level: 'see1', done: 2, add: 'eliminate 4 tanks' }); });
    api.onTrigger(2266, battle2);
    api.onTrigger(2569, () => { if (this.obj !== 4 || this.regrouped) return; this.regrouped = true;
      api.after(this.REGROUP_SECONDS, () => { api.setFlag('ev2_regroup_success'); api.emit('script', { level: 'see1', beat: 'barn_door' }); this.tank5 = V.spawn('ev2_tank5', { path: 'ev2_start_tank5', hitsToKill: 2 }); api.setFlag('ev2_tank5_spawned'); api.setFlag('move_tank_5'); }); });
    api.onTrigger(386, () => this.campEntered());
    api.onTrigger(284, () => api.after(this.OPEL_SECONDS, () => this.campEntered(api)));
    this.campEntered = () => { if (this.obj === 6) { this.obj = 7; api.emit('objective', { level: 'see1', done: 'enter_camp' }); } };
    api.onTrigger(4465, () => { if (this.retreat) return; this.retreat = true;
      api.after(2.5 + 4, () => { const t = V.spawn('ending_truck3'); api.emit('script', { level: 'see1', beat: 'ending_truck3', vehicle: !!t });
        const done = () => { if (api.flag('retreat_done_done')) return; api.setFlag('retreat_done_done'); this.obj = 8; api.emit('objective', { level: 'see1', done: 'clear_camp' });
          this.rideTank = V.spawn('ev3_ending_tanks_ride'); api.after(this.DRIVE_SECONDS, () => api.setFlag('ending_tank_ready')); };
        api.after(this.DRIVE_SECONDS, done); }); });
    api.onTrigger(4727, () => api.setFlag('final_regroup'));
  },
  step(api) {
    // tank deaths -> ev2_tankN_destroyed; the first pair dead starts battle 2 (event2:477-482)
    for (const [name, v] of this.tanks) if (v && v.state === 'dead' && !api.flag(name + '_destroyed')) { api.setFlag(name + '_destroyed'); api.emit('script', { level: 'see1', beat: 'tank_destroyed', tank: name }); }
    if (!this.battle2 && api.flag('ev2_tank1_destroyed') && api.flag('ev2_tank2_destroyed')) { this.battle2 = true; for (const n of ['ev2_tank3', 'ev2_tank4']) if (!this.tanks.has(n)) this.tanks.set(n, api.vehicles.spawn(n, { path: TIGERS[n], hitsToKill: 2 })); }
    if (this.obj === 3 && ['ev2_tank1', 'ev2_tank2', 'ev2_tank3', 'ev2_tank4'].every(n => api.flag(n + '_destroyed'))) { this.obj = 4; api.setFlag('all_tanks_destroyed'); api.emit('objective', { level: 'see1', done: 3, add: 'regroup at the barn' }); }
    if (this.obj === 4 && this.tank5 && this.tank5.state === 'dead') { this.obj = 5; api.setFlag('ev2_tank5_destroyed'); api.emit('objective', { level: 'see1', done: 'destroy last tank' }); api.after(this.PACING_SECONDS, () => { api.setFlag('pacing_ready'); this.obj = 6; api.emit('objective', { level: 'see1', done: 'follow into barn' }); }); }
    if (this.obj === 8 && api.flag('final_regroup') && api.flag('ending_tank_ready') && !this.cheering) { this.cheering = true;
      api.after(this.CHEER_SECONDS, () => { api.setFlag('reznov_on_tank'); api.after(this.END_WAIT, () => { this.complete = true; api.emit('objective', { level: 'see1', done: 5 }); api.emit('mission_complete', { level: 'see1', time: api.time() }); }); }); }
  },
}; }
export default createSee1Script;
