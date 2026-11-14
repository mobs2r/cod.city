// Populate the renderer from the retail GfxWorld static-model table. These
// placements are not MapEnts and therefore cannot be recovered by scanning
// script_model entities. XModels are decoded once per name; every authored
// placement receives its original axis and scale.

export const characterAsProp = character => ({
  name: character.name,
  surfaces: character.flat?.surfaces ?? character.surfaces ?? [],
  images: character.images ?? new Map(),
});

// Nuketown MapEnts name destructible script placeholders. The original loaded
// map zone instead contains these pristine/whole XModels (not invented props).
// Only these verified pairs may fall back; unknown models remain missing.
export function decorationModelCandidates(entity) {
  const whole = entity.model === 't5_veh_civ_tiara' && entity.destructibledef === 't5_veh_tiara_destructible_green' ? 't5_vehicle_tiara_whole'
    : entity.model === 't5_veh_ultimate_jeep' && entity.destructibledef === 'veh_jeep_ultimate_destructible' ? 't5_veh_ultimate_jeep_whole' : null;
  return whole ? [entity.model, whole] : [entity.model];
}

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

export async function placeNativeStaticModels({ renderer, session, world, loose = null, skip = null }) {
  const placements = (world.staticModels ?? []).filter(placement => !skip?.(placement)), models = new Map(), failed = new Map(), instances = [], batches = [], dynamic = [], immutable = new Map();
  // Stream independent model ranges concurrently, but keep native bindings and
  // renderer placement in authored order. A small cap avoids a burst of large
  // XModel requests and peak-memory spikes on high-detail maps.
  const names = [...new Set(placements.map(p => p.name))];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, names.length) }, async () => {
    while (cursor < names.length) {
      const name = names[cursor++];
      try {
        let model;
        try { model = session.loadCharacter(name); } catch (error) { if (!session.loadProp) throw error; model = await session.loadProp(name); }
        models.set(name, characterAsProp(model));
      } catch (error) { failed.set(name, error.message); }
    }
  }));
  let count = 0;
  for (const p of placements) {
    const model = models.get(p.name); if (!model) continue;
    const movable = !!loose?.(p);
    count++;
    if (!movable && renderer.addStaticProps) {
      if (!immutable.has(p.name)) immutable.set(p.name, []);
      immutable.get(p.name).push(p); continue;
    }
    const instance = renderer.addProp(model); instance.setPlacement(p.origin, p.axis, p.scale, true); instances.push(instance);
    if (movable) dynamic.push({ name: p.name, origin: p.origin.slice(), axis: p.axis, scale: p.scale ?? 1, place: origin => instance.setPlacement(origin, p.axis, p.scale, true) });
  }
  for (const [name, list] of immutable) {
    const result = renderer.addStaticProps(models.get(name), list);
    instances.push(...result.instances); batches.push(...result.batches);
  }
  if (failed.size) console.warn(`${failed.size} streamed native static-model types still need verified .xgm ranges; ${models.size} resident types (${count} placements) were restored.`);
  renderer.stats.staticModelPlacements = count;
  renderer.stats.staticModelTypes = models.size;
  renderer.stats.pendingStaticModelTypes = failed.size;
  return { placements: placements.length, instances, batches, loose: dynamic, models: names.filter(name => models.has(name)), missing: names.filter(name => failed.has(name)).map(name => ({ name, error: failed.get(name) })) };
}

// Set dressing carried as entities (not the static draw table). Objective
// markers and scripted gameplay objects remain owned by their game mode.
export async function placeNativeDecorations({ renderer, session, entities, loose = null, onPlaced = null, skip = null }) {
  const models = new Map(), missing = new Set(), dynamic = []; let count = 0;
  const vector = (s, fallback) => { const n = String(s ?? fallback).trim().split(/\s+/).map(Number); return n.length === 3 && n.every(Number.isFinite) ? n : null; };
  for (const e of entities) {
    if (skip?.(e)) continue;
    if (e.classname !== 'script_model' || !e.model || /^(\*|tag_|weapon_|prop_suitcase_bomb|p_glo_bomb|mp_flag)/.test(e.model)) continue;
    const origin = vector(e.origin, '0 0 0'), angles = vector(e.angles, `0 ${Number(e.angle) || 0} 0`);
    if (!origin || !angles || missing.has(e.model)) continue;
    try {
      if (!models.has(e.model)) {
        let loaded, failure;
        for (const name of decorationModelCandidates(e)) {
          try { loaded = characterAsProp(await session.loadProp(name)); break; } catch (error) { failure = error; }
        }
        if (!loaded) throw failure ?? Error('Original decoration unavailable.');
        models.set(e.model, loaded);
      }
      const instance = renderer.addProp(models.get(e.model)); instance.setPose(origin, angles); count++;
      onPlaced?.(e, instance, origin, angles);
      const placement = { name: e.model, model: e.model, origin, scale: 1 };
      if (loose?.(placement)) dynamic.push({ ...placement, place: next => instance.setPose(next, angles, true) });
    } catch { missing.add(e.model); }
  }
  renderer.stats.decorations = count;
  return { count, missing: [...missing], loose: dynamic };
}
