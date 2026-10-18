// Retail trigger_hurt volumes are separate from solid collision. In particular,
// Summit's large lower volume must kill a falling player rather than becoming
// an invisible floor or leaving them alive beneath the playable map.
export function createMapHazards({ triggers, entities = [], onHurt = () => {} } = {}) {
  const hurt = (triggers?.all('trigger_hurt') ?? []).map(trigger => {
    const raw = Number(entities[trigger.index]?.dmg);
    return { trigger, damage: Number.isFinite(raw) && raw > 0 ? Math.min(raw, 5000) : 100 };
  });
  const active = new Set();
  return {
    get count() { return hurt.length; },
    reset() { active.clear(); },
    step(position) {
      if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) return;
      for (const { trigger, damage } of hurt) {
        const inside = position.every((value, axis) => value >= trigger.mins[axis] && value <= trigger.maxs[axis]);
        if (!inside) { active.delete(trigger.index); continue; }
        if (active.has(trigger.index)) continue;
        active.add(trigger.index);
        onHurt({ entity: trigger.index, damage, position: position.slice(), noteworthy: entities[trigger.index]?.script_noteworthy ?? null });
      }
    },
  };
}
