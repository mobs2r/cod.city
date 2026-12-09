import { acceptHeadId } from './head-models.mjs';
import { thirdPersonAllowed } from './third-person.mjs';
import { personalMutes } from './personal-mute.mjs';
import { skinToneHex } from './skin-tone.mjs';
import { ZOMBIE_EYE_COLOR } from './zombie-eyes.mjs';
// Console commands and the extra cvars. Cheat commands need sv_cheats or an
// admin. Server and match commands need the host or an admin. A public match
// never grants either to a normal player. Nothing here copies Source.

export const EXTRA_CVARS = Object.freeze([
  { name: 'fps_max', kind: 'float', min: 0, max: 300, fallback: 0, help: 'Cap client frames. 0 is uncapped. Values from 30 to 300 limit the loop.' },
  { name: 'net_graph', kind: 'int', min: 0, max: 3, fallback: 0, help: 'Draw a small net and frame readout. 0 is off.' },
  { name: 'viewmodel_fov', kind: 'float', min: 40, max: 90, fallback: 68, help: 'Viewmodel field of view.' },
  { name: 'viewmodel_offset_x', kind: 'float', min: -10, max: 10, fallback: 0, help: 'Viewmodel forward offset.' },
  { name: 'viewmodel_offset_y', kind: 'float', min: -10, max: 10, fallback: 0, help: 'Viewmodel right offset.' },
  { name: 'viewmodel_offset_z', kind: 'float', min: -10, max: 10, fallback: 0, help: 'Viewmodel up offset.' },
  { name: 'cl_righthand', kind: 'bool', fallback: 1, help: 'Viewmodel on the right. 0 mirrors it to the left.' },
  { name: 'r_drawviewmodel', kind: 'bool', fallback: 1, help: 'Draw the viewmodel.' },
  { name: 'cl_crosshairsize', kind: 'float', min: 0, max: 20, fallback: 5, help: 'Crosshair length.' },
  { name: 'cl_crosshairgap', kind: 'float', min: -10, max: 20, fallback: 1, help: 'Crosshair gap.' },
  { name: 'cl_crosshairthickness', kind: 'float', min: 0.5, max: 6, fallback: 1, help: 'Crosshair thickness.' },
  { name: 'cl_crosshairalpha', kind: 'float', min: 0, max: 1, fallback: 0.9, help: 'Crosshair opacity.' },
  { name: 'cl_crosshairdot', kind: 'bool', fallback: 0, help: 'Draw a center dot.' },
  { name: 'cl_crosshairstyle', kind: 'int', min: 0, max: 4, fallback: 0, help: '0 static default, 1 static, 2 classic, 3 dynamic (cosmetic only), 4 built-in image.' },
  { name: 'cl_crosshaircolor_r', kind: 'int', min: 0, max: 255, fallback: 245, help: 'Crosshair red. Used when cl_crosshaircolor is 5.' },
  { name: 'cl_crosshaircolor_g', kind: 'int', min: 0, max: 255, fallback: 240, help: 'Crosshair green. Used when cl_crosshaircolor is 5.' },
  { name: 'cl_crosshaircolor_b', kind: 'int', min: 0, max: 255, fallback: 228, help: 'Crosshair blue. Used when cl_crosshaircolor is 5.' },
  { name: 'cl_crosshair_t', kind: 'bool', fallback: 0, help: 'T-shape. Hides the top line.' },
  { name: 'cl_crosshair_drawoutline', kind: 'bool', fallback: 0, help: 'Draw a black outline around the crosshair.' },
  { name: 'cl_crosshair_outlinethickness', kind: 'float', min: 0.5, max: 3, fallback: 1, help: 'Outline thickness.' },
  { name: 'cl_crosshaircolor', kind: 'int', min: 0, max: 5, fallback: 5, help: '0 red, 1 green, 2 yellow, 3 blue, 4 cyan, 5 custom RGB.' },
  { name: 'cl_crosshairusealpha', kind: 'bool', fallback: 1, help: 'Use cl_crosshairalpha. 0 draws the crosshair solid.' },
  { name: 'cl_crosshairgap_useweaponvalue', kind: 'bool', fallback: 0, help: 'Add a fixed cosmetic gap per weapon class. Off by default. Does not change accuracy.' },
  { name: 'cl_crosshair_recoil', kind: 'bool', fallback: 0, help: 'Brief cosmetic gap kick when a shot fires. Off by default. Does not change accuracy.' },
  { name: 'cl_crosshair_sniper_width', kind: 'float', min: 0, max: 5, fallback: 0, help: 'Scope-line thickness while aiming a sniper. 0 keeps the normal crosshair rules.' },
  { name: 'cl_crosshair_friendly_warning', kind: 'bool', fallback: 0, help: 'Tint the crosshair when a friendly is under it.' },
  { name: 'cl_crosshair_hideads', kind: 'bool', fallback: 1, help: 'Hide the crosshair while aiming down sights.' },
  { name: 'cl_crosshair_split', kind: 'bool', fallback: 0, help: 'Use per-line length and offset instead of size and gap.' },
  { name: 'cl_crosshair_length_top', kind: 'float', min: 0, max: 30, fallback: 5, help: 'Top line length when cl_crosshair_split is 1.' },
  { name: 'cl_crosshair_length_bottom', kind: 'float', min: 0, max: 30, fallback: 5, help: 'Bottom line length when cl_crosshair_split is 1.' },
  { name: 'cl_crosshair_length_left', kind: 'float', min: 0, max: 30, fallback: 5, help: 'Left line length when cl_crosshair_split is 1.' },
  { name: 'cl_crosshair_length_right', kind: 'float', min: 0, max: 30, fallback: 5, help: 'Right line length when cl_crosshair_split is 1.' },
  { name: 'cl_crosshair_offset_top', kind: 'float', min: -20, max: 30, fallback: 1, help: 'Top line offset when cl_crosshair_split is 1.' },
  { name: 'cl_crosshair_offset_bottom', kind: 'float', min: -20, max: 30, fallback: 1, help: 'Bottom line offset when cl_crosshair_split is 1.' },
  { name: 'cl_crosshair_offset_left', kind: 'float', min: -20, max: 30, fallback: 1, help: 'Left line offset when cl_crosshair_split is 1.' },
  { name: 'cl_crosshair_offset_right', kind: 'float', min: -20, max: 30, fallback: 1, help: 'Right line offset when cl_crosshair_split is 1.' },
  { name: 'cl_crosshair_dotsize', kind: 'float', min: 0.5, max: 8, fallback: 2, help: 'Centre dot size.' },
  { name: 'cl_crosshair_dotshape', kind: 'int', min: 0, max: 3, fallback: 0, help: '0 square, 1 circle, 2 diamond, 3 plus.' },
  { name: 'cl_crosshair_circle', kind: 'bool', fallback: 0, help: 'Draw a circle around the centre.' },
  { name: 'cl_crosshair_circleradius', kind: 'int', min: 0, max: 40, fallback: 12, help: 'Circle radius in pixels.' },
  { name: 'cl_crosshair_circlethickness', kind: 'float', min: 0.5, max: 8, fallback: 1, help: 'Circle thickness.' },
  { name: 'cl_crosshair_rotation', kind: 'int', min: 0, max: 359, fallback: 0, help: 'Rotation in degrees.' },
  { name: 'cl_crosshair_shape', kind: 'int', min: 0, max: 40, fallback: 0, help: 'Built-in shape index. 0 is the procedural cross. Used when style is 4.' },
  { name: 'cl_crosshair_hit', kind: 'int', min: 0, max: 2, fallback: 0, help: 'Hit reaction. 0 off, 1 flash colour, 2 brief expand.' },
  { name: 'cl_crosshair_hit_r', kind: 'int', min: 0, max: 255, fallback: 255, help: 'Hit flash red.' },
  { name: 'cl_crosshair_hit_g', kind: 'int', min: 0, max: 255, fallback: 64, help: 'Hit flash green.' },
  { name: 'cl_crosshair_hit_b', kind: 'int', min: 0, max: 255, fallback: 64, help: 'Hit flash blue.' },
  { name: 'cl_crosshair_kill', kind: 'int', min: 0, max: 2, fallback: 0, help: 'Kill reaction. 0 off, 1 flash, 2 brief expand.' },
  { name: 'cl_crosshair_rainbow', kind: 'bool', fallback: 0, help: 'Cycle the crosshair hue. Cosmetic.' },
  { name: 'cl_crosshair_pulse', kind: 'bool', fallback: 0, help: 'Gently pulse the crosshair scale. Cosmetic.' },
  { name: 'cl_draw_only_deathnotices', kind: 'bool', fallback: 0, help: 'Hide the HUD except the kill feed.' },
  { name: 'cl_hud_color', kind: 'int', min: 0, max: 10, fallback: 0, help: 'HUD tint index. 0 is the default green.' },
  { name: 'cl_playercolor', kind: 'color', fallback: '', help: 'Player colour. Hex (#rrggbb) or three 0-1 channels, like GMod. Empty clears it. cl_color is the same cvar.' },
  { name: 'cl_color', kind: 'color', fallback: '', help: 'Player colour. Alias of cl_playercolor. Hex (#rrggbb) or three 0-1 channels.' },
  { name: 'sv_cheats', kind: 'bool', fallback: 0, gate: 'cheats-switch', help: 'Allow cheat commands. Forced off for normal players in a public match.' },
  { name: 'sv_thirdperson', kind: 'bool', fallback: 0, gate: 'private', help: 'Allow the third-person camera on a private or custom server. Forced off in ranked and public matchmaking. Players still start in first person.' },
  { name: 'cl_thirdperson_shoulder', kind: 'bool', fallback: 0, help: 'Third-person shoulder. 0 is the right shoulder, 1 is the left. Does nothing in first person.' },
  { name: 'sv_chaos', kind: 'bool', fallback: 1, gate: 'server', help: 'Casual chaos rules on this server. 1 is on. Ranked is not a mode.' },
  { name: 'sv_maxplayers', kind: 'int', min: 2, max: 24, fallback: 18, gate: 'server', help: 'Casual lobby size. Team and free-for-all can fill up to this. Co-op caps stay put.' },
  { name: 'sv_24_7', kind: 'bool', fallback: 0, gate: 'server', help: 'Stay on sv_map. Skips the end-of-match map vote.' },
  { name: 'sv_mapvote', kind: 'bool', fallback: 1, gate: 'server', help: 'Run a map vote when a casual match ends.' },
  { name: 'sv_mapvote_time', kind: 'int', min: 10, max: 45, fallback: 20, gate: 'server', help: 'Seconds a map vote stays open.' },
  { name: 'sv_vote_kick', kind: 'bool', fallback: 1, gate: 'server', help: 'Allow a player kick vote. Staff are immune.' },
  { name: 'sv_vote_kick_pct', kind: 'int', min: 50, max: 100, fallback: 60, gate: 'server', help: 'Percent of eligible players who must vote yes.' },
  { name: 'sv_vote_kick_min', kind: 'int', min: 2, max: 12, fallback: 3, gate: 'server', help: 'Minimum yes votes, and minimum other players, before a kick can pass.' },
  { name: 'sv_vote_cooldown', kind: 'int', min: 10, max: 300, fallback: 60, gate: 'server', help: 'Seconds a player must wait between calling votes.' },
  { name: 'sv_rtd', kind: 'bool', fallback: 1, gate: 'server', help: 'Allow roll-the-dice during a casual match.' },
  { name: 'sv_rtd_cooldown', kind: 'int', min: 5, max: 180, fallback: 30, gate: 'server', help: 'Seconds between rolls for one player.' },
  { name: 'sv_rtd_time', kind: 'int', min: 5, max: 45, fallback: 12, gate: 'server', help: 'Seconds a roll lasts.' },
  { name: 'sv_community', kind: 'bool', fallback: 1, gate: 'server', help: 'List this server in the community browser while it is heartbeating.' },
  { name: 'sv_hostname', kind: 'text', fallback: '', gate: 'server', help: 'Name shown in the server browser.' },
  { name: 'sv_region', kind: 'text', fallback: '', gate: 'server', help: 'Coarse region tag such as na, eu, or apac. Matchmaking prefers it and never uses skill.' },
  { name: 'sv_community_tags', kind: 'text', fallback: '', gate: 'server', help: 'Extra browser tags, comma separated: custom, community, chaos.' },
  { name: 'sv_community_directory', kind: 'text', fallback: '', gate: 'server', help: 'https origin that should list this server. Empty lists it only on this process.' },
  { name: 'sv_gravity', kind: 'float', min: 100, max: 2000, fallback: 800, gate: 'server', help: 'Gravity in units per second squared. Local and host matches.' },
  { name: 'sv_accelerate', kind: 'float', min: 1, max: 50, fallback: 15, gate: 'server', help: 'Ground acceleration. Local and host matches.' },
  { name: 'sv_airaccelerate', kind: 'float', min: 0, max: 50, fallback: 12, gate: 'server', help: 'Air acceleration. Local and host matches.' },
  { name: 'sv_friction', kind: 'float', min: 0, max: 20, fallback: 6, gate: 'server', help: 'Ground friction. Local and host matches.' },
  { name: 'sv_stepsize', kind: 'float', min: 0, max: 64, fallback: 18, gate: 'server', help: 'Maximum step height, in units.' },
  { name: 'sv_infinite_ammo', kind: 'bool', fallback: 0, gate: 'cheat', help: 'Refill the held weapon. Cheat.' },
  { name: 'sv_grenade_trajectory', kind: 'bool', fallback: 0, gate: 'cheat', help: 'Draw a grenade path after it is thrown. Cheat.' },
  { name: 'sv_grenade_trajectory_time', kind: 'float', min: 0.1, max: 60, fallback: 20, gate: 'cheat', help: 'Seconds a grenade path stays on screen. Cheat.' },
  { name: 'sv_grenade_trajectory_thickness', kind: 'float', min: 0.05, max: 8, fallback: 0.2, gate: 'cheat', help: 'Grenade path thickness. Cheat.' },
  { name: 'sv_grenade_trajectory_dash', kind: 'bool', fallback: 0, gate: 'cheat', help: 'Draw the grenade path as dashes. Cheat.' },
  { name: 'cl_grenadepreview', kind: 'bool', fallback: 0, gate: 'cheat', help: 'Draw the grenade arc and landing mark while one is held. Cheat.' },
  { name: 'cl_draw_clipbrushes', kind: 'int', min: 0, max: 2, fallback: 0, gate: 'cheat', help: 'Draw clip brushes. 0 off, 1 translucent, 2 wire. Cheat. Alias of r_drawclipbrushes.' },
  { name: 'r_drawclipbrushes', kind: 'int', min: 0, max: 2, fallback: 0, gate: 'cheat', help: 'Draw clip brushes. 0 off, 1 translucent, 2 wire. Cheat.' },
  { name: 'sv_showimpacts', kind: 'bool', fallback: 0, gate: 'cheat', help: 'Keep bullet impacts visible longer. Cheat.' },
  { name: 'mat_fullbright', kind: 'bool', fallback: 0, gate: 'cheat', help: 'Unlit world. Cheat.' },
  { name: 'mat_wireframe', kind: 'bool', fallback: 0, gate: 'cheat', help: 'Wireframe world. Cheat.' },
  { name: 'host_timescale', kind: 'float', min: 0.1, max: 5, fallback: 1, gate: 'cheat', help: 'Scale local simulation time. Cheat. Ignored on a public server.' },
  { name: 'mp_roundtime', kind: 'float', min: 0.5, max: 60, fallback: 10, gate: 'server', help: 'Round length in minutes where the mode uses a round clock.' },
  { name: 'mp_freezetime', kind: 'float', min: 0, max: 30, fallback: 0, help: 'Freeze at round start, in seconds. Stored for modes that read it.' },
  { name: 'mp_buy_anywhere', kind: 'bool', fallback: 0, gate: 'server', help: 'Buy-anywhere flag. This ruleset has no buy menu, so the value is stored only.' },
  { name: 'bot_difficulty', kind: 'int', min: 0, max: 3, fallback: 1, gate: 'server', help: 'Bot difficulty index: 0 recruit, 1 regular, 2 hardened, 3 mixed.' },
  { name: 'bot_quota', kind: 'int', min: 0, max: 18, fallback: 0, gate: 'server', help: 'Bot fill count for a host that is running bots. 0 leaves the lobby size.' },
  { name: 'cl_skintone', kind: 'text', fallback: '', help: 'Bare-skin tint. Hex, a preset name, or a 24-bit colour. Empty or default restores the texture. 0 is black.', normalize(value) {
    if (value == null || value === '') return '';
    const hex = skinToneHex(value);
    if (hex === undefined) return undefined;
    return hex ?? '';
  } },
  { name: 'cl_zombie_eyeglow', kind: 'bool', fallback: 1, help: 'Glowing zombie eyes and the short light trails behind them. 0 hides both.' },
  { name: 'cl_zombie_eyeglow_color', kind: 'color', fallback: ZOMBIE_EYE_COLOR, help: 'Zombie eye colour. Hex (#rrggbb) or three 0-1 channels. Empty uses the same mint as the eye meshes. Zombies, hellhounds, and quads share it.' },
  { name: 'cl_zombie_eyeglow_trail', kind: 'float', min: 0, max: 1, fallback: 0.3, help: 'Eye trail length in seconds. 0 hides the trail. 0.3 is a short streak.' },
  { name: 'cl_head', kind: 'text', fallback: 'outfit', help: 'Head model id from the loaded game data. outfit restores the operative.', normalize(value) {
    const text = String(value ?? '').trim().toLowerCase();
    if (!text || text === 'default' || text === 'outfit') return 'outfit';
    return acceptHeadId(text) ?? undefined;
  } },
  { name: 'voice_enable', kind: 'bool', fallback: 1, help: 'Proximity voice. 0 releases the microphone. Teammates hear radio anywhere; enemies hear you only up close. Talk key is K (+voicerecord).' },
  { name: 'voice_scale', kind: 'float', min: 0, max: 1, fallback: 1, help: 'Voice volume. 0 is silent, 1 is full.' },
  { name: 'voice_proximity_range', kind: 'float', min: 64, max: 4096, fallback: 900, help: 'Map units where enemies hear your raw voice. Teammates stay on the radio at any range.' },
  { name: 'voice_squelch', kind: 'bool', fallback: 1, help: 'Quiet radio click when a voice starts or stops. 0 disables the click.' },
]);

const COMMANDS = Object.freeze([
  ['bind', 'any', 'bind <key> <action> — bind a keyboard code. +menu holds the context menu. +voicerecord holds the microphone. A letter such as k is KeyK.'],
  ['+menu', 'any', '+menu — hold the context menu. -menu closes it. bind <key> +menu rebinds the hold. Default key is M.'],
  ['unbind', 'any', 'unbind <action> — clear the keyboard bind for an action.'],
  ['alias', 'any', 'alias <name> <commands> — name a script. exec <name> runs it. No files.'],
  ['exec', 'any', 'exec <alias> — run a named alias. Browser consoles have no cfg files.'],
  ['echo', 'any', 'echo <text> — print text.'],
  ['toggle', 'any', 'toggle <cvar> [a b ...] — flip a bool, or cycle the listed values.'],
  ['incrementvar', 'any', 'incrementvar <cvar> <min> <max> <delta> — add delta and wrap inside the range.'],
  ['find', 'any', 'find <text> — list cvars and commands whose name or help matches.'],
  ['cvarlist', 'any', 'cvarlist — list cvars and their values.'],
  ['help', 'any', 'help [command] — list commands, or one command.'],
  ['differences', 'any', 'differences — cvars that are not at their default.'],
  ['clear', 'any', 'clear — clear the console.'],
  ['status', 'any', 'status — match, map, and player count if the match reports them.'],
  ['ping', 'any', 'ping — last known round-trip, or local when there is no server.'],
  ['retry', 'any', 'retry — reconnect to the current match server.'],
  ['disconnect', 'any', 'disconnect — leave the match and return to the menu.'],
  ['kill', 'any', 'kill — suicide. On a dedicated server the server has to allow it.'],
  ['explode', 'any', 'explode — suicide as an explosion. Same gate as kill.'],
  ['thirdperson', 'cheat', 'thirdperson — over-the-shoulder camera. F5 does this when the server allows it. A forced-first server ignores it.'],
  ['firstperson', 'cheat', 'firstperson — camera back to the eyes.'],
  ['view_toggle', 'any', 'view_toggle — switch first and third person. F5. The server can force first person.'],
  ['shoulder_swap', 'any', 'shoulder_swap — swap the third-person camera shoulder. F6.'],
  ['thirdperson', 'view', 'thirdperson — over-the-shoulder camera. The server must allow it. Aim stays at the eyes.'],
  ['firstperson', 'view', 'firstperson — camera back to the eyes.'],
  ['shoulder', 'any', 'shoulder — swap the third-person shoulder. Aim stays at the eyes.'],
  ['noclip', 'cheat', 'noclip — fly through the world. Cheat. Local matches only.'],
  ['god', 'cheat', 'god — toggle invulnerability. Cheat. Local matches only.'],
  ['buddha', 'cheat', 'buddha — health cannot fall below 1. Cheat. Local matches only.'],
  ['notarget', 'cheat', 'notarget — bots ignore you. Cheat.'],
  ['give', 'cheat', 'give <weapon> — give a weapon by id. Cheat.'],
  ['impulse', 'cheat', 'impulse 101 — refill weapons and ammo. Cheat. Other impulses are refused.'],
  ['callvote', 'any', 'callvote map — start the end-of-match map vote. callvote kick <id> — call a kick vote. Staff are immune.'],
  ['vote', 'any', 'vote <map id|yes> — cast the open vote.'],
  ['votekick', 'any', 'votekick <player id> — call a kick vote. Needs several yes votes. Staff are immune.'],
  ['votemap', 'any', 'votemap — start a map vote. A 24/7 server stays on its map.'],
  ['rtd', 'any', 'rtd — roll the dice. The server picks a short casual effect.'],
  ['rtd_force', 'cheat', 'rtd_force <effect> — roll a named effect. Needs sv_cheats or an admin.'],
  ['mp_restartgame', 'server', 'mp_restartgame [seconds] — ask the host to restart the match.'],
  ['mp_warmup_end', 'server', 'mp_warmup_end — end warmup when the mode has one.'],
  ['bot_add', 'server', 'bot_add — ask the host to add one bot.'],
  ['bot_kick', 'server', 'bot_kick [id] — remove one bot, or the named id.'],
  ['bot_stop', 'server', 'bot_stop — remove the bots.'],
  ['ent_fire', 'cheat', 'ent_fire <target> [action] — debug-fire a named map entity. Cheat.'],
  ['ent_text', 'cheat', 'ent_text — list named entities near you. Cheat.'],
  ['crosshair_export', 'any', 'crosshair_export — print the crosshair share code.'],
  ['crosshair_import', 'any', 'crosshair_import <code> — apply a CX1- share code or cl_crosshair commands. Keeps the previous one for crosshair_undo.'],
  ['crosshair_copy', 'any', 'crosshair_copy <name|#id> — copy that player\'s crosshair. Bots have no code.'],
  ['crosshair_undo', 'any', 'crosshair_undo — restore the crosshair from before the last import or copy.'],
  ['mute', 'any', 'mute <name> — hide that player\'s voice, text, and emblem on this browser only.'],
  ['unmute', 'any', 'unmute <name> — lift a personal mute on this browser.'],
  ['block', 'any', 'block <name> — personally block voice, text, and emblem on this browser. Not a server mute.'],
  ['unblock', 'any', 'unblock <name> — lift a personal block on this browser.'],
]);

const BY_COMMAND = new Map(COMMANDS.map(row => [row[0], { name: row[0], gate: row[1], help: row[2] }]));
const BOT_NAMES = ['recruit', 'regular', 'hardened', 'mixed'];

export function commandCatalog() { return COMMANDS.map(row => ({ name: row[0], gate: row[1], help: row[2] })); }

export function cheatsOpen(gate, state) {
  if (gate?.publicMatch && !gate?.admin) return false;
  if (gate?.admin) return true;
  return Number(state?.sv_cheats) === 1;
}

// The server flag wins. A local sv_thirdperson cannot open the camera in a
// public or ranked match, and it cannot override a server that sent false.
export function viewAllowed(gate, state) {
  if (gate?.ranked) return false;
  if (gate?.publicMatch && gate?.thirdPersonAllowed !== true) return false;
  if (gate?.thirdPersonAllowed === true) return true;
  if (gate?.thirdPersonAllowed === false) return false;
  return thirdPersonAllowed({ ranked: false, publicMatch: false, enabled: state?.sv_thirdperson });
}

export function serverOpen(gate) {
  if (gate?.publicMatch && !gate?.admin) return false;
  if (gate?.admin || gate?.host) return true;
  return !gate?.publicMatch;
}

export function splitConsoleLines(line) {
  const text = String(line ?? '');
  const parts = [];
  let current = '', quote = false;
  for (const ch of text) {
    if (ch === '"') { quote = !quote; current += ch; continue; }
    if (ch === ';' && !quote) { if (current.trim()) parts.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function unquote(text) {
  const body = String(text ?? '').trim();
  if (body.length >= 2 && body.startsWith('"') && body.endsWith('"')) return body.slice(1, -1);
  return body;
}

export function describeGate(gateName) {
  if (gateName === 'cheat') return 'cheat (sv_cheats or admin)';
  if (gateName === 'server') return 'host or admin';
  if (gateName === 'cheats-switch') return 'off in public matches';
  if (gateName === 'private') return 'private or custom host (off in public and ranked)';
  if (gateName === 'view') return 'server allows third person';
  return 'everyone';
}

function refused(kind) {
  if (kind === 'cheat') return { lines: [{ cls: 'error', text: 'Cheat command refused. sv_cheats is 0, and this is not an admin.' }], changed: false };
  return { lines: [{ cls: 'error', text: 'Server command refused. Public matches accept that from an admin or the host only.' }], changed: false };
}

export function handleConsoleCommand(state, line, context = {}) {
  const text = String(line ?? '').replace(/[\u0000-\u001f]/g, '').trim();
  if (!text) return { lines: [], changed: false };
  const plus = /^([+-])([A-Za-z_][A-Za-z0-9_]*)$/.exec(text.split(/\s+/)[0]);
  if (plus && text.split(/\s+/).length === 1) {
    const action = plus[2].toLowerCase();
    return { lines: [{ cls: 'echo', text: `${plus[1]}${action}` }], changed: false, effect: { type: 'hold', action, down: plus[1] === '+' } };
  }
  const [head, ...rest] = text.split(/\s+/);
  const command = head.toLowerCase();
  const spec = BY_COMMAND.get(command);
  if (!spec) return null;
  if (['toggle', 'find', 'cvarlist', 'list', 'servers', 'connect', 'players', 'kick', 'ban', 'end', 'announce'].includes(command)) return null;
  const arg = rest.join(' ');
  if (spec.gate === 'cheat' && !cheatsOpen(context.gate, state)) return refused('cheat');
  if (spec.gate === 'server' && !serverOpen(context.gate)) return refused('server');
  if (spec.gate === 'view' && !viewAllowed(context.gate, state)) return { lines: [{ cls: 'error', text: 'Third person is off on this server.' }], changed: false };
  if (command === 'echo') return { lines: [{ cls: 'echo', text: arg }], changed: false };
  if (command === 'clear') return { lines: [{ cls: 'echo', text: '' }], changed: false, clear: true };
  if (command === 'help') {
    if (!arg) return null;
    const name = arg.toLowerCase();
    const hit = BY_COMMAND.get(name);
    if (hit) return { lines: [{ cls: 'echo', text: `${hit.name} — ${hit.help} Gate: ${describeGate(hit.gate)}.` }], changed: false };
    return null;
  }
  if (command === 'alias') {
    const name = rest[0]?.toLowerCase();
    if (!name || !/^[a-z_][a-z0-9_]*$/.test(name)) return { lines: [{ cls: 'error', text: 'alias <name> <commands>' }], changed: false };
    const body = unquote(rest.slice(1).join(' '));
    if (!body) {
      const have = context.aliases?.[name];
      return { lines: [{ cls: 'echo', text: have ? `${name}: ${have}` : `No alias named ${name}.` }], changed: false };
    }
    context.aliases[name] = body;
    return { lines: [{ cls: 'echo', text: `alias ${name}` }], changed: true, persistAliases: true };
  }
  if (command === 'exec') {
    const name = rest[0]?.toLowerCase();
    const body = name ? context.aliases?.[name] : '';
    if (!body) return { lines: [{ cls: 'error', text: 'exec <alias>. There is no cfg folder in the browser.' }], changed: false };
    return { lines: [], changed: false, expand: body };
  }
  if (command === 'bind') {
    const key = rest[0], action = rest[1]?.toLowerCase();
    if (!key || !action) return { lines: [{ cls: 'error', text: 'bind <key> <action>' }], changed: false };
    return { lines: [{ cls: 'echo', text: `bind ${key} ${action}` }], changed: false, effect: { type: 'bind', key, action } };
  }
  if (command === 'unbind') {
    const action = rest[0]?.toLowerCase();
    if (!action) return { lines: [{ cls: 'error', text: 'unbind <action>' }], changed: false };
    return { lines: [{ cls: 'echo', text: `unbind ${action}` }], changed: false, effect: { type: 'unbind', action } };
  }
  if (command === 'differences') {
    const lines = [];
    for (const [name, value] of Object.entries(state)) {
      const fallback = context.defaults?.[name];
      if (fallback === undefined || value === fallback) continue;
      lines.push({ cls: 'echo', text: `${name} ${value} (def. ${fallback})` });
    }
    return { lines: lines.length ? lines : [{ cls: 'echo', text: 'No cvars differ from their defaults.' }], changed: false };
  }
  if (command === 'status' || command === 'ping' || command === 'retry' || command === 'disconnect') {
    return { lines: [{ cls: 'echo', text: command === 'status' ? 'Asking the match.' : command }], changed: false, effect: { type: command } };
  }
  if (command === 'view_toggle' || command === 'shoulder_swap') {
    return { lines: [{ cls: 'echo', text: command === 'shoulder_swap' ? 'Shoulder swap' : 'View' }], changed: false, effect: { type: 'view', name: command === 'shoulder_swap' ? 'shoulder' : 'toggle' } };
  }
  if (command === 'shoulder') return { lines: [{ cls: 'echo', text: 'shoulder' }], changed: false, effect: { type: 'shoulder' } };
  if (command === 'kill' || command === 'explode' || command === 'thirdperson' || command === 'firstperson' || command === 'noclip' || command === 'god' || command === 'buddha' || command === 'notarget') {
    return { lines: [{ cls: 'echo', text: command }], changed: false, effect: { type: 'practice', name: command } };
  }
  if (command === 'give') {
    if (!arg) return { lines: [{ cls: 'error', text: 'give <weapon id>' }], changed: false };
    return { lines: [{ cls: 'echo', text: `give ${arg}` }], changed: false, effect: { type: 'practice', name: 'give', arg } };
  }
  if (command === 'impulse') {
    if (rest[0] !== '101') return { lines: [{ cls: 'error', text: 'impulse 101 refills ammo. Other impulses are not used.' }], changed: false };
    return { lines: [{ cls: 'echo', text: 'impulse 101' }], changed: false, effect: { type: 'practice', name: 'impulse', arg: '101' } };
  }
  if (command === 'rtd' || command === 'votemap' || command === 'callvote' || command === 'vote' || command === 'votekick' || command === 'rtd_force') {
    if (command === 'votekick' && !rest[0]) return { lines: [{ cls: 'error', text: 'votekick <player id>. Type status or players.' }], changed: false };
    if (command === 'vote' && !rest[0]) return { lines: [{ cls: 'error', text: 'vote <map id> or vote yes.' }], changed: false };
    if (command === 'rtd_force' && !rest[0]) return { lines: [{ cls: 'error', text: 'rtd_force <effect id>.' }], changed: false };
    if (command === 'callvote' && rest[0] && !['map', 'kick'].includes(rest[0].toLowerCase())) return { lines: [{ cls: 'error', text: 'callvote map, or callvote kick <id>.' }], changed: false };
    return { lines: [{ cls: 'echo', text: command }], changed: false, effect: { type: 'chaos', name: command, arg } };
  }
  if (command === 'mp_restartgame' || command === 'mp_warmup_end' || command === 'bot_add' || command === 'bot_kick' || command === 'bot_stop') {
    return { lines: [{ cls: 'echo', text: command }], changed: false, effect: { type: 'practice', name: command, arg } };
  }
  if (command === 'ent_fire' || command === 'ent_text') {
    if (command === 'ent_fire' && !rest[0]) return { lines: [{ cls: 'error', text: 'ent_fire <target> [action]' }], changed: false };
    return { lines: [{ cls: 'echo', text: command }], changed: false, effect: { type: 'practice', name: command, arg } };
  }
  if (command === 'crosshair_export') return { lines: [], changed: false, effect: { type: 'crosshair_export' } };
  if (command === 'crosshair_undo') return { lines: [], changed: false, effect: { type: 'crosshair_undo' } };
  if (command === 'crosshair_import') {
    const body = arg.replace(/^"(.*)"$/, '$1').trim();
    if (!body) return { lines: [{ cls: 'error', text: 'crosshair_import <code>' }], changed: false };
    return { lines: [], changed: false, effect: { type: 'crosshair_import', text: body } };
  }
  if (command === 'crosshair_copy') {
    if (!arg) return { lines: [{ cls: 'error', text: 'crosshair_copy <name or #id>' }], changed: false };
    return { lines: [], changed: false, effect: { type: 'crosshair_copy', query: arg.replace(/^"(.*)"$/, '$1') } };
  }
  if (command === 'mute' || command === 'unmute' || command === 'block' || command === 'unblock') {
    const name = unquote(arg).replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!name) return { lines: [{ cls: 'error', text: `${command} <name>` }], changed: false };
    const player = { name };
    const row = personalMutes.get(player);
    const covered = row.voice && row.text && row.emblem;
    const any = row.voice || row.text || row.emblem;
    if ((command === 'mute' || command === 'block') && !covered) personalMutes.toggle('block', player);
    if ((command === 'unmute' || command === 'unblock') && any) {
      if (covered) personalMutes.toggle('block', player);
      else {
        if (row.voice) personalMutes.toggle('voice', player);
        if (row.text) personalMutes.toggle('text', player);
        if (row.emblem) personalMutes.toggle('emblem', player);
      }
    }
    const next = personalMutes.get(player);
    const on = next.voice && next.text && next.emblem;
    return { lines: [{ cls: 'echo', text: on ? `${name} is muted on this browser.` : `${name} is audible on this browser.` }], changed: false };
  }
  if (command === 'incrementvar') {
    return { lines: [], changed: false, increment: { name: rest[0]?.toLowerCase(), min: Number(rest[1]), max: Number(rest[2]), delta: Number(rest[3]) } };
  }
  return { lines: [{ cls: 'echo', text: spec.help }], changed: false };
}

export function botDifficultyName(index) {
  return BOT_NAMES[index] ?? 'regular';
}

export function findCommands(query) {
  const q = String(query ?? '').toLowerCase();
  return COMMANDS.filter(row => !q || row[0].includes(q) || row[2].toLowerCase().includes(q));
}
