// Scripted collision and rendering must change together. Makin's original
// event6 waits for both demolition flags before deleting boat_preventer.
// Tool and trigger brushes stay in the clip map and stay out of the render list.
import { keepBrushVisible } from './tool-brushes.mjs';

const vector = text => {
  const v = String(text ?? '0 0 0').trim().split(/\s+/).map(Number);
  return v.length === 3 && v.every(Number.isFinite) ? v : [0, 0, 0];
};

export function createCampaignBrushes({ entities, brushModels, clip, renderer, level, world = null, traceModel = null, map = '' }) {
  const flags = new Set(), brushes = [];
  for (const [index, entity] of entities.entries()) {
    if (entity.classname !== 'script_brushmodel' || !/^\*\d+$/.test(entity.model ?? '')) continue;
    const model = Number(entity.model.slice(1));
    if (model <= 0 || model >= brushModels.length) continue;
    const id = 'campaign-brush:' + index, origin = vector(entity.origin), angles = vector(entity.angles);
    clip.add(id, { model, origin, angles });
    const placed = { ...entity, model, origin, angles };
    const visual = keepBrushVisible(placed, { world, map: map || level || '', traceModel, brushModels }) ? renderer.addBrushModel(model) : null;
    visual?.setPose(origin, angles, true);
    brushes.push({ id, entity, visual, origin, angles, removed: false });
  }
  return {
    event(name, data) {
      if (name !== 'flag' || typeof data?.name !== 'string') return;
      flags.add(data.name);
      if (level !== 'mak' || !flags.has('event5_charge_set') || !flags.has('event5_player_charge_set')) return;
      for (const b of brushes) if (!b.removed && b.entity.targetname === 'boat_preventer') {
        clip.set(b.id, { solid: false });
        b.visual?.setPose(b.origin, b.angles, false);
        b.removed = true;
      }
    },
    get count() { return brushes.length; },
  };
}
