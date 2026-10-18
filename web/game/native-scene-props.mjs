// Populate the renderer from the retail GfxWorld static-model table. These
// placements are not MapEnts and therefore cannot be recovered by scanning
// script_model entities. XModels are decoded once per name; every authored
// placement receives its original axis and scale.

export const characterAsProp = character => ({
  name: character.name,
  surfaces: character.flat?.surfaces ?? character.surfaces ?? [],
  images: character.images ?? new Map(),
});

export function placeNativeSkybox({ renderer, session, worldspawn }) {
  const name = worldspawn?.skyboxModel;
  if (!name) return { name: null, loaded: false };
  try {
    renderer.addSkybox(characterAsProp(session.loadCharacter(name)));
    return { name, loaded: true };
  } catch (error) {
    console.warn(`Original skybox ${name} is unavailable: ${error.message}`);
    return { name, loaded: false, error: error.message };
  }
}

export async function placeNativeStaticModels({ renderer, session, world, loose = null }) {
  const placements = world.staticModels ?? [], models = new Map(), failed = new Map(), instances = [], dynamic = [];
  for (const p of placements) {
    if (!models.has(p.name) && !failed.has(p.name)) {
      try {
        let model;
        try { model = session.loadCharacter(p.name); } catch (error) { if (!session.loadProp) throw error; model = await session.loadProp(p.name); }
        models.set(p.name, characterAsProp(model));
      }
      catch (error) { failed.set(p.name, error.message); }
    }
    const model = models.get(p.name); if (!model) continue;
    const instance = renderer.addProp(model); instance.setPlacement(p.origin, p.axis, p.scale, true); instances.push(instance);
    if (loose?.(p)) dynamic.push({ name: p.name, origin: p.origin.slice(), axis: p.axis, scale: p.scale ?? 1, place: origin => instance.setPlacement(origin, p.axis, p.scale, true) });
  }
  if (failed.size) console.warn(`${failed.size} streamed native static-model types still need verified .xgm ranges; ${models.size} resident types (${instances.length} placements) were restored.`);
  renderer.stats.staticModelPlacements = instances.length;
  renderer.stats.staticModelTypes = models.size;
  renderer.stats.pendingStaticModelTypes = failed.size;
  return { placements: placements.length, instances, loose: dynamic, models: [...models.keys()], missing: [...failed.entries()].map(([name, error]) => ({ name, error })) };
}

// Set dressing carried as entities (not the static draw table). Objective
// markers and scripted gameplay objects remain owned by their game mode.
export async function placeNativeDecorations({ renderer, session, entities, loose = null, onPlaced = null }) {
  const models = new Map(), missing = new Set(), dynamic = []; let count = 0;
  const vector = (s, fallback) => { const n = String(s ?? fallback).trim().split(/\s+/).map(Number); return n.length === 3 && n.every(Number.isFinite) ? n : null; };
  for (const e of entities) {
    if (e.classname !== 'script_model' || !e.model || /^(\*|tag_|weapon_|prop_suitcase_bomb|p_glo_bomb|mp_flag)/.test(e.model)) continue;
    const origin = vector(e.origin, '0 0 0'), angles = vector(e.angles, `0 ${Number(e.angle) || 0} 0`);
    if (!origin || !angles || missing.has(e.model)) continue;
    try {
      if (!models.has(e.model)) models.set(e.model, characterAsProp(await session.loadProp(e.model)));
      const instance = renderer.addProp(models.get(e.model)); instance.setPose(origin, angles); count++;
      onPlaced?.(e, instance, origin, angles);
      const placement = { name: e.model, model: e.model, origin, scale: 1 };
      if (loose?.(placement)) dynamic.push({ ...placement, place: next => instance.setPose(next, angles, true) });
    } catch { missing.add(e.model); }
  }
  renderer.stats.decorations = count;
  return { count, missing: [...missing], loose: dynamic };
}
