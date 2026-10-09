// Project Nova part 2 (fullahead_b, Black Ops) level script lite: the beat chain of the
// fullahead_p2_* scripts (shiparrival -> shipcargo -> shipcinema -> shipfirefight -> shipmast -> wrapup).
// Pack trigger indexes (T#) from build/ai-campaign-pack-fullahead_b.json. The level's "use" triggers are
// trigger_multiple read by trigger_use_button() (fullahead_b_util.gsc:534): standing in them and holding
// Use; here the player holding position USE_HOLD s does it (APPROXIMATED), or the game's 'use_complete'.
//   A arrival: intro narration (TIMED) -> regroup T1002 -> snowfall T1156 -> SNOW_FELL (+2 s) -> enter T2 ->
//     corridor T101 T128 T97 T127 T98 T99 -> door 1 USE T103 -> P2SHIPARRIVAL_SHIP_DOOR1_OPENED
//   B cargo: the player's door anim (TIMED) -> P2SHIPCARGO_DOOR_OPENED -> Steiner/Dragovich/Kravchenko
//     conversation ch1-ch13 (TIMED) -> USE T183 -> P2SHIPCARGO_CINEMA_TRIGGERED -> 9 s fade + 5 s
//   C the cinema IGC (bet_s1..s8, narration ~30 s + gas ~34 s; 90-150 s)                  TIMED (CINEMA_SECONDS)
//   D firefight: Dragovich leaves (grenade notetrack, TIMED) -> P2SHIPFIREFIGHT_DOOR_IS_OPEN, combat spawns;
//     T312 explosives dialogue -> USE T332 -> ARMING -> ARMED + the 180 s countdown (failure: mission_failed)
//     -> rocket dialogue -> shoot the gantry rocket T335 (player damage only; here: the player near it
//     for SHOOT_SECONDS, APPROXIMATED) -> P2SHIPFIREFIGHT_ROCKETFELL -> T416 T588 T424 (CARGO_DONE, wave 2)
//     T850 T611 (ON_DECK) -> T428 p2shipmast_geton -> P2SHIPFIREFIGHT_EXIT
//   E mast: use_zipline + hits_ground anims (TIMED) -> P2SHIPMAST_EXIT
//   F wrap-up: follow Nevski -> T1247 (or the 7 s failsafe) -> 2 s -> outro narration -> nextmission
export function createFullaheadBScript() { return {
  level: 'fullahead_b',
  INTRO_SECONDS: 14, SNOW_SECONDS: 2, USE_HOLD: 1.5, DOOR_ANIM: 4, CONVERSATION_SECONDS: 30, CARGO_FADE: 14, CINEMA_SECONDS: 120,
  LEAVES_SECONDS: 14, ARM_SECONDS: 4, ROCKET_DIALOGUE: 5, SHOOT_SECONDS: 2, COUNTDOWN: 180, ZIPLINE_SECONDS: 8, WRAPUP_FAILSAFE: 7, OUTRO_SECONDS: 12,
  init(api) {
    this.complete = false; this.uses = []; this.stage = 'arrival';
    const F = n => api.setFlag(n), obj = (done, add) => api.emit('objective', { level: 'fullahead_b', done, add });
    api.after(this.INTRO_SECONDS, () => { F('fade_in_complete'); obj(0, 'secure_weapon'); });
    // the arrival squad (simple_spawn_single, shiparrival.gsc:185-294); Petrenko and Nevski lead, the rest follow the player
    this.squad = ['patrenko', 'nevski', 'squad3', 'squad4', 'squad5', 'squad6', 'squad7', 'squad8', 'steiner', 'dragovich', 'kravchenko'].flatMap(n => api.spawnGroup('p2shiparrival_' + n + '_spawner'));
    api.onWorldEvent('use_complete', d => { for (const u of this.uses) if (!u.done && d?.target === u.name) this.finishUse(u); });
    api.onTrigger(1002, () => { F('P2SHIPARRIVAL_OUTSIDE_CONVERSATION_DONE'); api.after(8, () => F('P2SHIPARRIVAL_REZNOV_MOVING_OUT')); });
    api.onTrigger(1156, () => api.after(this.SNOW_SECONDS, () => F('P2SHIPARRIVAL_SNOW_FELL')));
    api.onTrigger(2, () => F('P2SHIPARRIVAL_SHIP_ENTERED'));
    // door 1 (use) -> cargo
    this.use(103, 'shiparrival_door1_use', () => true, () => { F('P2SHIPARRIVAL_SHIP_DOOR1_OPENED'); this.stage = 'cargo';
      api.after(this.DOOR_ANIM, () => { F('P2SHIPCARGO_DOOR_OPENED'); api.after(this.CONVERSATION_SECONDS, () => { F('P2SHIPCARGO_CINEMA_TRIGGER_ENABLED'); api.emit('script', { level: 'fullahead_b', beat: 'cargo_conversation_done' }); }); }); });
    // the cinema
    this.use(183, 'p2shipcargo_outro', () => api.flag('P2SHIPCARGO_CINEMA_TRIGGER_ENABLED'), () => { F('P2SHIPCARGO_CINEMA_TRIGGERED'); obj(1); this.stage = 'cinema';
      for (const a of api.actors()) if (this.squad.includes(a.id) && a.state !== 'dead') api.kill(a, { mod: 'MOD_DELETED', attacker: 'script' }); // cargo cleanup deletes the squad
      api.after(this.CARGO_FADE + this.CINEMA_SECONDS, () => { F('P2SHIPCINEMA_COMPLETE'); api.emit('script', { level: 'fullahead_b', beat: 'cinema_done' }); this.stage = 'firefight';
        api.after(this.LEAVES_SECONDS, () => { F('P2SHIPFIREFIGHT_DOOR_IS_OPEN'); obj(undefined, 'escape_ship'); F('P2SHIPFIREFIGHT_COMBAT_START');
          for (const g of ['p2shipfirefight_ally', 'p2shipfirefight_ally2', 'p2shipfirefight_sas_cargo_lower', 'p2shipfirefight_sas_cargo_upper1', 'p2shipfirefight_sas_cargo_upper2']) api.spawnGroup(g); }); }); });
    api.onTrigger(312, () => F('P2SHIPFIREFIGHT_EXPLOSIVES_DIALOGUE_COMPLETE'));
    // explosives (use) -> the countdown -> the gantry rocket
    this.use(332, 'cargobay_explosives_trigger', () => api.flag('P2SHIPFIREFIGHT_DOOR_IS_OPEN'), () => { F('P2SHIPFIREFIGHT_ARMING');
      api.after(this.ARM_SECONDS, () => { F('P2SHIPFIREFIGHT_ARMED'); this.deadline = api.time() + this.COUNTDOWN; api.emit('script', { level: 'fullahead_b', beat: 'countdown', seconds: this.COUNTDOWN });
        api.after(this.ROCKET_DIALOGUE, () => F('P2SHIPFIREFIGHT_ROCKET_DIALOGUE_COMPLETE')); }); });
    api.onWorldEvent('damage_trigger', d => { if (d?.index === 335 && api.flag('P2SHIPFIREFIGHT_ROCKET_DIALOGUE_COMPLETE')) this.rocketFell(api); });
    this.rocketFell = () => { if (api.flag('P2SHIPFIREFIGHT_ROCKETFELL')) return; F('P2SHIPFIREFIGHT_ROCKETFELL'); api.emit('script', { level: 'fullahead_b', beat: 'rocket_fell' }); };
    api.onTrigger(424, () => { F('P2SHIPFIREFIGHT_CARGO_DONE'); for (const g of ['p2shipfirefight_wave2_russ', 'p2shipfirefight_wave2_sas_edgeguard', 'p2shipfirefight_wave2_sas_catwalk']) api.spawnGroup(g); });
    api.onTrigger(850, () => { api.spawnGroup('tear_fastrope_spawner_1'); api.after(3, () => { api.fireTrigger(451); api.fireTrigger(452); }); });
    api.onTrigger(611, () => api.after(4, () => F('P2SHIPFIREFIGHT_ON_DECK')));
    api.onTrigger(428, () => { if (!api.flag('P2SHIPFIREFIGHT_ARMED')) return; F('P2SHIPFIREFIGHT_EXIT'); this.stage = 'mast'; obj(2);
      api.after(this.ZIPLINE_SECONDS, () => { F('P2SHIPMAST_EXIT'); this.stage = 'wrapup'; api.emit('script', { level: 'fullahead_b', beat: 'zipline_down' });
        api.after(this.WRAPUP_FAILSAFE, () => this.explode()); }); });
    this.explode = () => { if (this.exploded) return; this.exploded = true; api.after(2, () => { F('P2WRAPUP_SHIP_EXPLODED'); api.after(this.OUTRO_SECONDS, () => { F('P2WRAPUP_NARRATION_FINISHED'); this.complete = true; api.emit('mission_complete', { level: 'fullahead_b', time: api.time() }); }); }); };
    api.onTrigger(1247, () => { if (api.flag('P2SHIPMAST_EXIT')) this.explode(); });
  },
  use(index, name, ready, fn) { this.uses.push({ index, name, ready, fn, held: 0, done: false }); },
  finishUse(u) { u.done = true; u.fn(); },
  step(api, dt) {
    if (this.stage === 'arrival' || this.stage === 'cargo') if (api.time() >= (this.followAt ?? 0)) { this.followAt = api.time() + 2; const p = api.playerPos(); if (p) for (const a of api.actors()) if (this.squad?.includes(a.id) && a.state !== 'dead') { if (Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]) > 1200 && !api.routeTo(a, p)) api.warp(a, p); api.goTo(a, p, 200); } }
    for (const u of this.uses) { if (u.done || !u.ready()) continue; u.held = api.playerIn(u.index) ? u.held + dt : 0; if (u.held >= this.USE_HOLD) this.finishUse(u); }
    // the gantry rocket: the player at the gantry with the rocket dialogue done (stand-in for the damage trigger)
    if (api.flag('P2SHIPFIREFIGHT_ROCKET_DIALOGUE_COMPLETE') && !api.flag('P2SHIPFIREFIGHT_ROCKETFELL')) { this.shoot = api.playerIn(335) || (t => t && api.playersNear(t.center ?? t.origin, 900))(api.trigger?.(335)) ? (this.shoot ?? 0) + dt : 0; if (this.shoot >= this.SHOOT_SECONDS) this.rocketFell(api); }
    if (this.deadline && !api.flag('P2SHIPFIREFIGHT_EXIT') && api.time() > this.deadline && !this.failed) { this.failed = true; api.emit('mission_failed', { level: 'fullahead_b', reason: 'ship_exploded' }); }
  },
}; }
export default createFullaheadBScript;
