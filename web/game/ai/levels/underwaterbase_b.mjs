import { createBoLite } from './bo-lite.mjs';

// Redemption part 2 (underwaterbase_b, Black Ops) level script lite: the default start
// (enterbase) and the run() chain enterbase -> bigflood -> upshaft -> broadcastcenter -> deactivatecode
// -> escape -> nextmission. Pack trigger indexes (T#) from build/ai-campaign-pack-underwaterbase_b.json.
// No vehicles, no info_player_start (the sim starts at the first route point, the moonpool exit).
//   A enter base: Hudson + the dive team surface (ai_enterbase_*), the subpen door anim (enter_subpen,
//     moonpool_open_door after 0.2 s) -> 4.05 s -> ai_e5_sub_pen_start; sub_pen down to 3 -> ai_e5_sub_pen2
//     -> lower_bridge. trig_subpen_blast T1080: torpedo hit, door groups (nw/ne), then the heavies
//   B bigflood: trig_bigflood_stairs T1174 -> enemy1; T470 enemy2; T1179 enemy3; flood room T478 ->
//     trig_start_flood T1201: the chamber blows, the player is knocked out (TIMED FLOOD_SECONDS) ->
//     flood_swimming -> the swim (TIMED SWIM_SECONDS, the walker swims the route) -> trig_flood_exit T494
//     -> corridor2 T1268, T460 -> trig_upshaft T1269
//   C upshaft: ladder T1298 (Hudson climbs) -> trig_top_of_ladder T519 -> dry_room_reached
//   D broadcast center: T524 -> trig_enter_broadcast T1101 (broadcast_center_located) -> T1258 -> T597
//   E Dragovich: kill_dragovich_sequence_trigger T619 -> dragovich_fight_start -> the choke QTE (TIMED, the
//     half-time of its timeout) -> dragovich_fight_halfway_done -> escape: the slowed walk through the
//     collapsing base (TIMED) -> escape_corridor_reached T621 -> reached_escape_corridor -> the ascent movie
//     (TIMED) -> nextmission
export function createUnderwaterbaseBScript() { return {
  level: 'underwaterbase_b',
  SUBPEN_DOOR: 4.25, SUBPEN_LEFT: 3, FLOOD_SECONDS: 8, SWIM_SECONDS: 20, DRAGOVICH_SECONDS: 25, ESCAPE_SECONDS: 14, MOVIE_SECONDS: 20,
  init(api) {
    const L = this.lite = createBoLite(api, 'underwaterbase_b'), F = L.F;
    this.hudson = L.spawn('ai_enterbase_hudson', { hero: true, follow: true });
    L.spawn('ai_enterbase_allies', { follow: true });
    L.obj(undefined, 'find_broadcast_center');
    L.timed('enter_subpen', this.SUBPEN_DOOR, () => { F('moonpool_open_door'); this.pen = L.spawn('ai_e5_sub_pen_start'); });
    api.onTrigger(1080, () => { L.beat('subpen_blast'); L.spawn(['ai_e5_sub_pen2_nw_door', 'ai_e5_sub_pen2_ne_door']); api.after(8, () => L.spawn('ai_subpen_heavies')); });
    // B bigflood
    api.onTrigger(1174, () => { L.beat('bigflood'); L.spawn('bigflood_enemy1'); });
    L.spawnOn(470, 'bigflood_enemy2'); L.spawnOn(1179, 'bigflood_enemy3'); L.spawnOn(478, 'ai_floodroom');
    api.onTrigger(1201, () => { L.timed('chamber_flood', this.FLOOD_SECONDS, () => { L.spawn('ai_floodroom_bodies'); F('flood_swimming'); L.timed('flood_swim', this.SWIM_SECONDS, () => F('flood_swim_done')); }); });
    L.gate(494, () => L.flag('flood_swimming'), () => F('flood_exit'));
    L.spawnOn(1268, 'ai_corridor2'); L.spawnOn(460, 'ai_corridor2_5');
    // C upshaft
    api.onTrigger(1298, () => api.after(4, () => F('hudson_climbed_ladder')));
    api.onTrigger(519, () => { F('dry_room_reached'); F('hudson_climbed_ladder'); });
    // D broadcast center
    L.spawnOn(524, 'ai_corridor_3_5');
    api.onTrigger(1101, () => { L.spawn(['ai_broadcast_room_1', 'ai_broadcast_room_1_rush', 'ai_broadcast_engineer']); F('broadcast_center_located'); L.obj(0, 'kill_dragovich'); });
    L.spawnOn(1258, 'ai_broadcast_room_2'); L.spawnOn(597, 'ai_broadcast_room_3');
    // E Dragovich and the escape
    L.gate(619, () => L.flag('broadcast_center_located'), () => { F('dragovich_fight_start'); for (const a of api.actors()) if (a.team === 'axis' && a.state !== 'dead') api.kill(a, { attacker: 'script', mod: 'MOD_DELETED' });
      L.timed('dragovich_fight', this.DRAGOVICH_SECONDS, () => { F('dragovich_fight_halfway_done'); F('dragovich_fight_end'); L.obj(1, 'escape');
        L.timed('escape', this.ESCAPE_SECONDS, () => { this.escapeDone = true; }); }); });
    L.gate(621, () => this.escapeDone, () => { F('reached_escape_corridor'); L.obj(2); L.timed('ascent_movie', this.MOVIE_SECONDS, () => L.finish()); });
  },
  step(api, dt) {
    const L = this.lite; L.step(dt);
    // waittill_ai_group_ai_count( "sub_pen", 3 ) -> the second wave and the bridge
    if (this.pen && !L.flag('lower_bridge') && L.alive(this.pen) <= this.SUBPEN_LEFT) { L.spawn('ai_e5_sub_pen2'); L.F('lower_bridge'); }
    this.complete = L.complete;
  },
}; }
export default createUnderwaterbaseBScript;
