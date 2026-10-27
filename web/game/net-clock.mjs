// Shared dedicated-match clock. The server simulates at this rate and the
// client prediction step uses the same value, so a command does not land on
// two different timesteps.
export const DEDICATED_HZ = 60;
export const DEDICATED_DT = 1 / DEDICATED_HZ;

// Remote bodies are drawn this far behind the newest snapshot. A late packet
// may be extended this far past the last sample, then held.
export const INTERP_DELAY_MS = 100;
export const EXTRAP_LIMIT_MS = 100;

// A correction smaller than this eases in. Anything larger (respawn, teleport)
// is applied on the frame it arrives.
export const RECONCILE_SMOOTH_MS = 100;
export const RECONCILE_SNAP_DISTANCE = 128;

// Hitscan may look this far behind the server tick. Older render times are
// clamped. The hull ring itself keeps a full second so the cap can move
// without dropping samples the shot is still allowed to use.
export const LAG_COMP_MS = 200;
export const HULL_HISTORY_MS = 1000;

// Two samples farther apart than this are a teleport or a respawn, not motion.
export const SNAP_DISTANCE = 128;
