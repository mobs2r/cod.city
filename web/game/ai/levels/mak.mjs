// Makin "level script lite": the fewest maps/mak.gsc beats a player needs to finish
// the mission with the generic campaign AI (campaign-ai.mjs). Cinematics, dialogue
// and the boat ride are the game side's; these only drive AI state, flags and events.
//
// 1. Intro (event1_intro / event1_open_fire / event1_patroller_reactions): everyone
//    starts script_ignoreall for the stealth intro. The first player shot, trigger 506
//    ("first_spawners") or the end of the intro wakes them. mak.gsc then hands the held
//    allies to the squad (set_force_color "y" for the showdown ally): the POWs, Pyle,
//    Allen and Gallagher join yellow.
// 2. event1_orange_team_death: the orange pair (Snider, Slayback) dies in the hut-3
//    corner explosion (exploder 105) once the player reaches event1_orange_death (544)
//    or event1_hut3_corner_explosion is set. Simple timed version: 2 s later.
// 3. event5 / event6: planting the charge at plant_charge (use trigger 2311) sets
//    event5_player_charge_set and event5_charge_set (the boat_preventer goes away),
//    event6 starts with color_trigger26; event6_exit2 (1659) fires color_trigger27;
//    a player reaching boat1_trigger / boat2_trigger (2547 / 2546) after the charge
//    is the mission's end ('mission_complete').
export function createMakScript() { return {
  level: 'mak',
  INTRO_SECONDS: 30, // APPROXIMATED: event1_intro cinematic length (the game side owns the cinematic)
  PLANT_SECONDS: 1.5, // APPROXIMATED: fallback hold time at plant_charge, only while the game sends no use_hold/use_complete
  init(api) {
    let woke = false;
    const wake = why => {
      if (woke) return; woke = true;
      api.wakeAll();
      // The held allies join the yellow squad (set_force_color "y").
      for (const a of api.actors()) if (a.team === 'allies' && a.state !== 'dead' && !a.forcecolor) api.setColor(a, 'y');
      api.emit('script', { level: 'mak', beat: 'intro_wake', why });
    };
    api.onPlayerFire(() => wake('player_fire'));
    api.onTrigger(506, () => wake('trigger_506'));
    api.after(this.INTRO_SECONDS, () => wake('intro_end'));

    let orangeDone = false;
    const orange = () => {
      if (orangeDone) return; orangeDone = true;
      api.after(2, () => {
        for (const a of api.actors()) if (a.team === 'allies' && a.state !== 'dead' && a.forcecolor === 'o') api.kill(a, { mod: 'MOD_EXPLOSIVE', attacker: 'exploder:105' });
        api.emit('exploder', { id: 105 });
        api.emit('script', { level: 'mak', beat: 'orange_team_death' });
      });
    };
    api.onTrigger(544, orange); api.onFlag('event1_hut3_corner_explosion', orange);

    api.onTrigger(1659, () => { if (api.flag('event5_player_charge_set')) api.fireTrigger('color_trigger27'); });
    api.onFlag('event5_player_charge_set', () => {
      api.setFlag('event5_charge_set');
      api.emit('script', { level: 'mak', beat: 'charge_set' });
      api.fireTrigger('color_trigger26');
    });
    this.planted = 0; this.complete = false; this.useEvents = api.interactiveUse === true;
    // The game's bomb plant: 'use_hold' {target, progress} then 'use_complete' {target} at plant_charge (trigger 2311).
    // Once any use event has arrived, the timed stand-in below is off.
    api.onWorldEvent?.('use_hold', () => { this.useEvents = true; });
    api.onWorldEvent?.('use_complete', d => { this.useEvents = true; if (/plant_charge|event5_plant_charge|^2311$/.test(String(d?.target ?? ''))) api.setFlag('event5_player_charge_set'); });
  },
  step(api, dt) {
    if (!api.flag('event5_player_charge_set')) {
      // plant_charge: a player standing in the use trigger for PLANT_SECONDS plants it.
      if (this.useEvents) return; // the game decides (use_complete)
      this.planted = api.playerIn(2311) ? this.planted + dt : 0;
      if (this.planted >= this.PLANT_SECONDS) api.setFlag('event5_player_charge_set');
      return;
    }
    if (!this.complete && (api.playerIn(2547) || api.playerIn(2546))) {
      this.complete = true;
      api.emit('mission_complete', { level: 'mak', time: api.time() });
    }
  },
}; }
export default createMakScript;
