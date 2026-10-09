// Peleliu landing (pel1, "Little Resistance") level script lite: the objective chain of
// maps/pel1.gsc set_objective() (pel1.gsc:5965-6073) with the LVT ride and the Type 97 tanks as
// vehicle stand-ins (campaign-vehicles.mjs). Pack trigger indexes (T#).
//   LST doors   "lst doors opened" after 11 + 5 s (pel1.gsc:6994-7008)                         TIMED
//   LVT ride    player_lvt (buffalo_players) on auto17 -> ... -> auto4778 (~7100 units at 3-13 mph);
//               the player rides it to the reef (APPROXIMATED: the rider follows the stand-in)
//   off the LVT unload + 11.5 s "get out of lvt" + tip-over (3 s frozen) -> obj 0 retargets to
//               "call in strike" (pel1_anim.gsc:714)                                            TIMED
//   barrage     the player fires the rocket barrage (_dpad_asset) -> impact -> ~5 s -> "rockets done"
//               (pel1.gsc:822-840)                                                              TIMED (no dpad asset)
//   OBJ1 push through the lines: breadcrumbs bread_crumber_begin (T2615) -> auto6115 (T2616) ->
//               auto6116 (T2757) -> auto6117 (T2617) (pel1.gsc:5986-6012)
//   OBJ2 gain entrance to the stronghold: obj_entrance_gained (T1850)
//   OBJ3 clear the stronghold: aigroup end_mgs (flood T2585) to 0 -> stronghold_cleared (:6052);
//               the level ends them with a rocket barrage on the big bunker (:3975-3999) -> here:
//               no Japanese within 700 of the stronghold objective, or BARRAGE_SECONDS     APPROXIMATED
//   OBJ4 take out the mortar crews: mortar_crew_spawn1 (T2623) -> aigroup mortar_squads to 0 ->
//               mortars_cleared -> here: none within 900 of the mortar objective for 3 s     APPROXIMATED
//   OBJ5 destroy the tanks: vehicle group 23 (event3_tanks x2, Type 97, health 1000) -> both dead ->
//               end_tanks_dead (:5698-5748); group 23's trigger is not in the pack: they roll in
//               with OBJ2 (its trigger sits at the bunker entrance, 2837 -3665)
//   OBJ6 regroup: after mortars_cleared + stronghold_cleared + end_tanks_dead -> event2_blow_door (T371)
//               -> outro -> start_fade_to_black -> nextmission (:5293, :5400-5403)           TIMED outro
const STRONGHOLD = [2838, -3880, -48], MORTARS = [4022, -3950, -165];
export function createPel1Script() { return {
  level: 'pel1',
  LST_SECONDS: 16, GET_OUT_SECONDS: 11.5, TIPOVER_SECONDS: 3, BARRAGE_CALL_SECONDS: 3, ROCKETS_DONE_SECONDS: 5, BARRAGE_SECONDS: 60, OUTRO_SECONDS: 10,
  init(api) {
    const V = api.vehicles; this.obj = 0; this.complete = false; this.crumbs = [2615, 2616, 2757, 2617]; this.crumb = 0;
    api.spawnGroup('starting_allies');
    api.after(this.LST_SECONDS, () => { api.emit('script', { level: 'pel1', beat: 'lst_doors_opened' }); this.lvt = V.spawn('player_lvt', { path: 'auto17', invulnerable: true }); this.lvtStart = this.lvt?.pos.slice(); });
    api.onFlag('pel1_lvt_unloaded', () => api.after(this.GET_OUT_SECONDS + this.TIPOVER_SECONDS, () => { api.emit('script', { level: 'pel1', beat: 'off_the_lvt' }); // the squad rode the LVT with the player (APPROXIMATED: moved to the reef with them)
      const p = api.playerPos(), lst = this.lvtStart; if (p && lst) for (const a of api.actors()) if (a.team === 'allies' && a.state !== 'dead' && Math.hypot(a.pos[0] - lst[0], a.pos[1] - lst[1]) < 2500) api.warp(a, [p[0] + (Math.random() - .5) * 300, p[1] + (Math.random() - .5) * 300, p[2]]); api.spawnGroup('radio_squad');
      api.after(this.BARRAGE_CALL_SECONDS, () => { api.emit('script', { level: 'pel1', beat: 'rocket_barrage' }); api.after(this.ROCKETS_DONE_SECONDS, () => { api.setFlag('rockets_done'); this.obj = 1; api.emit('objective', { level: 'pel1', done: 0, add: 1 }); }); }); }));
    api.onTrigger(1850, () => { if (this.obj !== 2) return; this.obj = 3; api.emit('objective', { level: 'pel1', done: 2 });
      this.tanks = V.spawnAll('event3_tanks'); api.emit('script', { level: 'pel1', beat: 'tanks_in', count: this.tanks.length });
      api.after(this.BARRAGE_SECONDS, () => { if (!api.flag('stronghold_cleared')) { api.setFlag('stronghold_cleared'); api.emit('script', { level: 'pel1', beat: 'bunker_barrage' }); } }); });
    api.onTrigger(2623, () => { this.mortars = true; api.emit('objective', { level: 'pel1', add: 'mortars' }); });
    this.outro = () => { if (this.obj !== 6 || this.ending) return; this.ending = true; api.emit('script', { level: 'pel1', beat: 'outro' });
      api.after(this.OUTRO_SECONDS, () => { this.complete = true; api.emit('objective', { level: 'pel1', done: 6 }); api.emit('mission_complete', { level: 'pel1', time: api.time() }); }); };
    api.onTrigger(371, () => this.outro());
  },
  step(api, dt) {
    if (this.lvt && !api.flag('pel1_lvt_unloaded') && ['arrived', 'stopped'].includes(this.lvt.state)) api.setFlag('pel1_lvt_unloaded');
    // obj_entrance_gained (T1850) / event2_blow_door (T371) are brush triggers with offset origins: also accept the objective spot
    if (this.obj === 2 && api.playersNear([2897, -3763, -214], 220)) api.fireTrigger(1850);
    if (this.obj === 6 && !this.ending && (api.playersNear([2832, -3416, -40], 260) || api.playerIn(371))) this.outro(api);
    // OBJ1 breadcrumbs, in order
    if (this.obj === 1 && api.playerIn(this.crumbs[this.crumb])) { this.crumb++; if (this.crumb === this.crumbs.length) { this.obj = 2; api.emit('objective', { level: 'pel1', done: 1 }); } }
    if (this.obj >= 3 && !api.flag('stronghold_cleared') && api.playersNear(STRONGHOLD, 900) && api.axisNear(STRONGHOLD, 700) === 0) api.setFlag('stronghold_cleared');
    if (this.mortars && !api.flag('mortars_cleared')) { this.mortarQuiet = api.playersNear(MORTARS, 1200) && api.axisNear(MORTARS, 900) === 0 ? (this.mortarQuiet ?? 0) + dt : 0; if (this.mortarQuiet >= 3) { api.setFlag('mortars_cleared'); api.emit('objective', { level: 'pel1', done: 'mortars' }); } }
    if (this.tanks?.length && !api.flag('end_tanks_dead') && this.tanks.every(v => v.state === 'dead')) { api.setFlag('end_tanks_dead'); api.emit('objective', { level: 'pel1', done: 'tanks' }); }
    if (this.obj === 3 && ['mortars_cleared', 'stronghold_cleared', 'end_tanks_dead'].every(f => api.flag(f))) { this.obj = 6; api.emit('objective', { level: 'pel1', done: 3, add: 'regroup' }); }
  },
}; }
export default createPel1Script;
