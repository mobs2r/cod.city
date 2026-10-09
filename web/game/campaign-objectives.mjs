// Guidance follows Makin's original trigger chain; it never fires triggers,
// changes mission flags, teleports players or substitutes for cinematics.
export const MAKIN_OBJECTIVES = Object.freeze([
  { text: 'Regroup with the Marine raiders', triggers: [1106, 1107, 1113] },
  { text: 'Fight through the village', triggers: [1115, 1121, 2013, 1127, 1133] },
  { text: 'Clear the machine-gun position', triggers: [1141, 1149, 1156] },
  { text: 'Advance with your squad', triggers: [1167, 1168, 1176] },
  { text: 'Push past the shrine', triggers: [1179, 1197, 2172] },
  { text: 'Reach the ammunition depot', triggers: [1216, 1217, 1338, 1343, 1350, 2397, 1560, 1619] },
  { text: 'Plant the demolition charge', triggers: [2311] },
  { text: 'Fall back to the extraction boats', triggers: [1658, 1659, 1660, 1661, 2547, 2546] },
]);
export function createCampaignObjectives({ triggers, emit = () => {} }) {
  const route = MAKIN_OBJECTIVES.flatMap((stage, index) => stage.triggers.map(id => ({ id, index })));
  let cursor = 0, planted = false, hold = 0, complete = false;
  return {
    event(name, data) {
      if (name === 'flag' && data?.name === 'event5_player_charge_set') { planted = true; cursor = route.findIndex(t => t.index === 7); }
      if (name === 'mission_complete') complete = true;
      if (name !== 'trigger' || complete) return;
      const index = route.findIndex(t => t.id === data?.index);
      if (index >= cursor && (planted || route[index].index < 6)) cursor = Math.min(route.length - 1, index + 1);
    },
    step({ position, height = 60, use, blocked = false }, dt) {
      // Use volumes sit above the floor. Test the player's vertical body span,
      // not just their feet (which can be below the original charge volume).
      const volume = triggers.get(2311), bodyHeight = Math.max(0, Math.min(72, Number.isFinite(height) ? height : 60));
      const touching = !!volume && position[2] <= volume.maxs[2] && position[2] + bodyHeight >= volume.mins[2]
        && triggers.containsPoint(2311, [position[0], position[1], Math.max(position[2], volume.mins[2])]);
      const available = !planted && !complete && !blocked && touching;
      hold = available && use ? Math.min(1.5, hold + Math.max(0, Math.min(.05, dt))) : 0;
      if (available) emit('use_hold', { target: 'plant_charge', progress: hold / 1.5 });
      if (hold >= 1.5 && !planted) { planted = true; cursor = route.findIndex(t => t.index === 7); emit('use_complete', { target: 'plant_charge' }); }
      return { available, progress: hold / 1.5, planting: available && !!use };
    },
    get state() {
      const step = route[cursor], trigger = triggers.get(step.id);
      const target = trigger ? trigger.mins.map((n, i) => (n + trigger.maxs[i]) / 2) : null;
      return { text: complete ? 'Mission complete' : MAKIN_OBJECTIVES[step.index].text, target, planted, complete };
    },
  };
}
