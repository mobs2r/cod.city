// Vendetta (sniper) level script lite: the beats a player needs to finish maps/sniper*.gsc.
// Stealth (sniper_stealth_logic), the scripted Reznov scenes and the burning-building
// cinematics are not built; timed or trigger stand-ins take their place (marked).
//   1. Fountain duel: the enemy sniper (spawner group 'sniper1', the building at
//      652 -3702 679) hunts the player from his perch. Killing him ends the duel; if
//      the player has not after DUEL_SECONDS, Reznov takes the shot (stand-in for the
//      E1 scripted kill).
//   2. Reznov (placed 'sniper_hero') follows the player: a goal near the player every
//      2 s, the way the level keeps him at the player's side between scripted perches.
//   3. Building escape (bb_escape_ison, the burning building): APPROXIMATED as
//      ESCAPE_SECONDS after the duel (the fire/collapse is cinematic on the game side).
//   4. The officer: reaching officer_entourage (trigger 703) brings Amsel's crew
//      (spawn_officer, trigger 850 -> group 'officer_crew'); Amsel is the
//      officer_ansel spawner 'officer2'. His death is the mission's end.
export function createSniperScript() { return {
  level: 'sniper',
  DUEL_SECONDS: 90, // APPROXIMATED: Reznov's shot if the player has not killed the sniper
  ESCAPE_SECONDS: 20, // APPROXIMATED: burning-building escape (cinematic)
  OFFICER_DELAY: 5, // APPROXIMATED: officer_entourage -> spawn_officer wait (level waittill enemies_charge_allies, wait 5)
  init(api) {
    this.stage = 'duel'; this.complete = false;
    this.reznov = api.actors().find(a => a.team === 'allies' && /sarge_nocoat/.test(a.classname)) ?? null;
    if (this.reznov) { this.reznov.ignoreall = false; this.reznov.shielded = true; } // magic_bullet_shield on the hero
    const ids = api.spawnGroup('sniper1');
    this.sniper = api.actors().find(a => ids.includes(a.id)) ?? null;
    if (this.sniper) {
      // He holds his perch (a fixed goal on his own node) and duels at range: a scoped bolt-action
      // (BORROWED PC WaW kar98k_scoped: one shot, ~1.4 s bolt, 70 damage) and a long sight line.
      const s = this.sniper; s.ignoreall = false; api.goTo(s, s.pos, 0); s.sightRange = 6000;
      s.weapon = { ...s.weapon, damage: 70, pellets: 1, fireTime: 1.4, burst: [1, 1], clip: 5, reload: 3, range: 6000, preferred: 4000 };
      s.def = { ...s.def, accuracy: (s.def.accuracy ?? 1) * 2.5 };
    }
    api.emit('script', { level: 'sniper', beat: 'duel_start' });
    api.after(this.DUEL_SECONDS, () => { if (this.stage === 'duel' && this.sniper?.state !== 'dead') { api.kill(this.sniper, { attacker: 'reznov', mod: 'MOD_RIFLE_BULLET' }); api.emit('script', { level: 'sniper', beat: 'reznov_shot' }); } });
    this.followAt = 0;
  },
  step(api, dt) {
    const t = api.time();
    // Reznov at the player's side. The fountain square is its own path-graph island (the level moves him on with
    // cinematics), so when he is far off with no route he is moved to the player's area (APPROXIMATED stand-in).
    if (this.reznov && this.reznov.state !== 'dead' && t >= this.followAt) {
      this.followAt = t + 2; const p = api.playerPos(), r = this.reznov;
      if (p) { const far = Math.hypot(r.pos[0] - p[0], r.pos[1] - p[1]) > 1200; if (far && !api.routeTo(r, p)) { api.warp(r, p); api.emit('script', { level: 'sniper', beat: 'reznov_catch_up' }); } api.goTo(r, p, 160); }
    }
    if (this.stage === 'duel' && (!this.sniper || this.sniper.state === 'dead')) {
      this.stage = 'escape'; api.emit('script', { level: 'sniper', beat: 'duel_won' });
      api.setFlag('bb_escape_ison');
      api.after(this.ESCAPE_SECONDS, () => { this.stage = 'officer'; const p = api.playerPos(); if (this.reznov && this.reznov.state !== 'dead' && p) api.warp(this.reznov, p); api.emit('script', { level: 'sniper', beat: 'escaped' }); }); // he leaves the burning building with the player
    }
    // officer_entourage (703) -> spawn_officer: Amsel's crew. (Trigger 850 may already have spawned it on the way.)
    if (this.stage === 'officer' && !this.officerQueued && api.playerIn(703)) { this.officerQueued = true; api.after(this.OFFICER_DELAY, () => {
      api.spawnGroup('officer_crew');
      this.officer = api.actors().find(a => a.spawnerIndex === 2767 && a.state !== 'dead') ?? api.actors().find(a => /officer_ansel/.test(a.classname) && a.state !== 'dead') ?? null;
      api.emit('script', { level: 'sniper', beat: 'officer_in', found: !!this.officer });
    }); }
    if (this.stage === 'officer' && this.officer && this.officer.state === 'dead' && !this.complete) {
      this.complete = true; api.emit('mission_complete', { level: 'sniper', time: t });
    }
  },
}; }
export default createSniperScript;
