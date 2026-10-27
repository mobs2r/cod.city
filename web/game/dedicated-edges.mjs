// Button edges shared by the dedicated server and the browser predictor.
// This file lives under web/ so the main page can import it. The public
// server only serves web/ and build/, and a static import of runtime/dedicated
// from app.mjs prevents the whole page from starting.

export const idleInput = (seq = -1, yaw = 0, pitch = 0) => ({ seq, yaw, pitch, moveX: 0, moveY: 0, stance: 'stand', fire: false });

// Edges are derived once per simulation tick. Packet flooding cannot create
// extra semi-auto shots or repeated jump/melee actions within a tick.
export function commandFor(current, previous) {
  const pressed = Object.fromEntries(['fire', 'reload', 'melee', 'switchWeapon', 'use', 'drop', 'pickup', 'throwLethal', 'throwTactical', 'placeEquipment'].map(key => [key, !!current[key] && !previous[key]]));
  return { ...current, pressed, jumpRequested: !!current.jump && !previous.jump, diveRequested: !!current.dive && !previous.dive, slideRequested: !!current.slide && !previous.slide };
}
