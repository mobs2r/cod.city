// The lobby's multiplayer bot option (data only, no AI imports: the menu and match config
// read it; mp-bot-match.mjs runs it).
export const BOT_MODES = Object.freeze(['tdm', 'ffa', 'dom', 'sd', 'hq']);
export const OBJECTIVE_MODES = Object.freeze(['dom', 'sd', 'hq']);
export const BOT_DIFFICULTIES = Object.freeze(['recruit', 'regular', 'hardened', 'mixed']);
export const BOT_LOBBY_SIZES = Object.freeze([2, 4, 6, 8, 10, 12]);
export const BOT_DEFAULTS = Object.freeze({ enabled: true, lobbySize: 6, difficulty: 'regular' });
// Lobby option data for the menu (the web thread draws it).
export const BOT_LOBBY_OPTIONS = Object.freeze({ modes: BOT_MODES, lobbySizes: BOT_LOBBY_SIZES, difficulties: BOT_DIFFICULTIES, defaults: BOT_DEFAULTS });

// lobbySize: the menu offers BOT_LOBBY_SIZES; callers (local play) may ask for any 1-18.
export function normalizeBotSettings(value) {
  const v = value && typeof value === 'object' ? value : {}, size = Number(v.lobbySize);
  return { enabled: v.enabled !== false, lobbySize: Number.isInteger(size) && size >= 1 && size <= 18 ? size : BOT_DEFAULTS.lobbySize, difficulty: BOT_DIFFICULTIES.includes(v.difficulty) ? v.difficulty : BOT_DEFAULTS.difficulty };
}
// Objective modes always run on the bot authority (it owns the objective rules); with bots
// switched off it fills no slots.
export const botsRun = (playlist, settings) => BOT_MODES.includes(playlist) && (normalizeBotSettings(settings).enabled || OBJECTIVE_MODES.includes(playlist));
