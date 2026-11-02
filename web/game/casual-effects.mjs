// Roll-the-dice effects for casual lobbies. Accuracy, bloom, and the movement
// cvar defaults are not in this list. Gravity and friction ride the existing
// temporary tuning hook and are put back when the roll ends.

export const RTD_EFFECTS = Object.freeze([
  { id: 'moon', name: 'Low gravity', gravity: 400 },
  { id: 'heavy', name: 'High gravity', gravity: 1500 },
  { id: 'ice', name: 'Ice rink', friction: 0.4 },
  { id: 'quick', name: 'Quicker step', accelerate: 28 },
  { id: 'ammo', name: 'Bottomless mag', ammo: true },
  { id: 'jug', name: 'Juggernaut', god: true },
  { id: 'third', name: 'Third person', third: true },
  { id: 'dizzy', name: 'Dizzy', overlay: 'dizzy' },
  { id: 'tiny', name: 'Tiny view', overlay: 'tiny' },
  { id: 'bright', name: 'High contrast', overlay: 'bright' },
]);

const BY_ID = new Map(RTD_EFFECTS.map(effect => [effect.id, effect]));

export function rtdEffect(id) {
  return BY_ID.get(id) ?? null;
}

export function rollRtdEffect(random = Math.random) {
  const index = Math.floor(random() * RTD_EFFECTS.length);
  return RTD_EFFECTS[Math.min(RTD_EFFECTS.length - 1, Math.max(0, index))];
}
