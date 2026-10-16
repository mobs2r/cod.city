// Kino game events -> original sound aliases (zmb_* banks on the Wii disc).
// Weapon sounds come from each weapon's own WeaponDef fields
// (build/kino-weapons.json "sounds"); everything else is listed here.
export const KINO_SOUND_EVENTS = Object.freeze({
  grenadePin: 'wpn_grenade_pull_pin', grenadeThrow: 'wpn_grenade_throw', grenadeBounce: 'wpn_grenade_bounce_default', grenadeExplode: 'wpn_grenade_explode',
  gearRun: 'fly_gear_run_plr', gearSprint: 'fly_gear_sprint_plr', gearLand: 'fly_gear_land_player',
  purchase: 'zmb_cha_ching', deny: 'zmb_no_cha_ching',
  roundStart: 'mus_zombie_round_start', roundOver: 'mus_zombie_round_over', dogRoundStart: 'mus_zombie_dog_start', dogRoundEnd: 'mus_zombie_dog_end', gameOver: 'mus_zombie_game_over',
  boxOpen: 'zmb_music_box', boxMove: 'zmb_box_move', boxPoof: 'zmb_box_poof', boxLand: 'zmb_box_poof_land',
  powerSwitch: 'zmb_switch_flip', perksPowerOn: 'zmb_perks_power_on',
  perkBottleOpen: 'evt_perk_bottle_open', perkSwallow: 'evt_perk_swallow', perkDeny: 'evt_perk_deny',
  jingleJuggernog: 'mus_perks_jugganog_sting', jingleSpeed: 'mus_perks_speed_sting', jingleDoubleTap: 'mus_perks_doubletap_sting', jingleRevive: 'mus_perks_revive_sting', jinglePackAPunch: 'mus_perks_packa_sting',
  boardRepair: 'zmb_repair_boards', boardSlam: 'zmb_board_slam', boardBreak: 'zmb_break_boards',
  powerupSpawn: 'zmb_spawn_powerup', powerupGrab: 'zmb_powerup_grabbed', instaKill: 'zmb_insta_kill', nuke: 'evt_nuked', carpenter: 'evt_carpenter', fireSale: 'mus_fire_sale',
  zombieAmbient: 'zmb_vocals_zombie_ambience', zombieAttack: 'zmb_vocals_zombie_attack', zombieBehind: 'zmb_vocals_zombie_behind', zombieDeath: 'zmb_vocals_zombie_death', zombieSprint: 'zmb_vocals_zombie_sprint',
  quadAttack: 'zmb_vocals_quad_attack', quadDeath: 'zmb_vocals_quad_death', quadSpawn: 'zmb_quad_spawn', quadAmbient: 'zmb_vocals_quad_ambience', quadExplode: 'zmb_quad_explo',
  hellhoundSpawn: 'zmb_hellhound_spawn', hellhoundAmbient: 'zmb_hellhound_vocals_amb', hellhoundAttack: 'zmb_hellhound_vocals_bite', hellhoundDeath: 'zmb_hellhound_vocals_death', hellhoundExplode: 'zmb_hellhound_explode',
  announceAmmo: 'zmb_vox_ann_maxammo', announceNuke: 'zmb_vox_ann_nuke', announceInsta: 'zmb_vox_ann_instakill', announceDouble: 'zmb_vox_ann_doublepoints', announceCarpenter: 'zmb_vox_ann_carpenter', announceDogs: 'zmb_vox_ann_dogstart',
  lastStand: 'evt_laststand_loop', revived: 'chr_revive_gasp',
});
export const POWERUP_ANNOUNCERS = Object.freeze({full_ammo:KINO_SOUND_EVENTS.announceAmmo,nuke:KINO_SOUND_EVENTS.announceNuke,insta_kill:KINO_SOUND_EVENTS.announceInsta,double_points:KINO_SOUND_EVENTS.announceDouble,carpenter:KINO_SOUND_EVENTS.announceCarpenter,fire_sale:KINO_SOUND_EVENTS.fireSale});
export const enemySound = (kind, cue) => kind === 'dog' ? ({ambient:KINO_SOUND_EVENTS.hellhoundAmbient,attack:KINO_SOUND_EVENTS.hellhoundAttack,death:KINO_SOUND_EVENTS.hellhoundDeath})[cue] : kind === 'quad' ? ({ambient:KINO_SOUND_EVENTS.quadAmbient,attack:KINO_SOUND_EVENTS.quadAttack,death:KINO_SOUND_EVENTS.quadDeath})[cue] : ({ambient:KINO_SOUND_EVENTS.zombieAmbient,attack:KINO_SOUND_EVENTS.zombieAttack,death:KINO_SOUND_EVENTS.zombieDeath})[cue];
export function animationSoundAliases(pack) { return [...new Set((pack?.clips ?? []).flatMap(c => (c.notifies ?? []).filter(n => /^sndnt#[a-z0-9_]+$/i.test(n.name)).map(n => n.name.slice(6))))]; }
export function kinoSoundAliases(weapons = {}, motionPacks = []) {
  const set = new Set(Object.values(KINO_SOUND_EVENTS));
  for (const w of Object.values(weapons)) for (const alias of Object.values(w.sounds ?? {})) set.add(alias);
  for (const pack of motionPacks) for (const alias of animationSoundAliases(pack)) set.add(alias);
  return [...set].sort();
}
