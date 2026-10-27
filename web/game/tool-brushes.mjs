// Tool, trigger, clip, portal, occluder, hint and volume brushes are not color
// geometry. Drawing them puts textured blocks with no player collision in the
// world, and those blocks depth-occlude rooms until the camera walks past.
//
// Regression: 1cf463b only hid the exact material w/global_black (and
// wc/global_black). PR #54's partitionSndBrushes keeps every non-S&D brush,
// and Kino, multiplayer, dedicated and campaign all draw every kept
// script_brushmodel. Any other tool face — occluder, clip, portal, hint,
// trigger, caulk, nodraw, volume — still entered the depth buffer. There is
// no portal or occlusion-volume pass. Real walls that sit inside those boxes
// stay in the render list; occlusionCullsWorld() is false on purpose.
//
// Classification uses entity class, contents, surface flags and material
// names. Map overrides key on those names. Model indices are not listed.

import { brushModelIndex } from './snd-brushes.mjs';

export const CONTENTS_SOLID = 0x1;
export const CONTENTS_LADDER = 0x8;
export const CONTENTS_GLASS = 0x10;
export const CONTENTS_WATER = 0x20;
export const CONTENTS_AREAPORTAL = 0x8000;
export const CONTENTS_PLAYERCLIP = 0x10000;
export const CONTENTS_MONSTERCLIP = 0x800000;
export const CONTENTS_BODY = 0x2000000;
export const CONTENTS_STRUCTURAL = 0x10000000;
export const CONTENTS_TRANSLUCENT = 0x20000000;
// Standard IW contents bit. Used only when no visible contents bit is set.
export const CONTENTS_TRIGGER = 0x40000000;

export const SURF_SKY = 0x4;
export const SURF_NODRAW = 0x80;
export const SURF_LADDER = 0x8;
// Q3 noimpact / nomarks. 0x100 is SURF_NOPENETRATE in this project, not hint.
const SURF_NOIMPACT = 0x10;
const SURF_NOMARKS = 0x20;

const VISIBLE_CONTENTS = CONTENTS_SOLID | CONTENTS_GLASS | CONTENTS_WATER | CONTENTS_BODY | CONTENTS_STRUCTURAL | CONTENTS_TRANSLUCENT;
const TOOL_CONTENTS = CONTENTS_PLAYERCLIP | CONTENTS_MONSTERCLIP | CONTENTS_TRIGGER | CONTENTS_AREAPORTAL;
const NON_VISIBLE_SURF = SURF_NODRAW | SURF_SKY | SURF_LADDER | SURF_NOIMPACT | SURF_NOMARKS;

// A path segment, so metal_clip / hint_wood / toolshed stay visible.
const TOOL_MATERIAL = /(?:^|[/\\])(?:shadowcaster|caulk(?:_shadow)?|nodraw|playerclip|monsterclip|weaponclip|clip(?:_(?:full|nosight|player|weap|missile|ai|shot|leaf))?|hint(?:_skip)?|skip|portal(?:_[^/]*)?|occluder|trigger(?:_[^/]*)?|volume(?:_[^/]*)?|lightgrid|origin|areaportal|sky(?:[_/][^/]*)?|hdrportal_(?:darken|lighten)|extracam_[^/]*|global_black|tools(?:_[^/]*)?|sun_?volume|reflection_probe)(?=$|[/\\])/i;

const TOOL_CLASS = /^(?:trigger_\w+|info_volume|reflection_probe|script_origin|light|light_spot|light_omni|info_null|sun)$/;

const TOOL_LABEL = /\b(?:clip|playerclip|monsterclip|weaponclip|nodraw|caulk|hint|skip|areaportal|lightgrid|occluder|extracam|volume|portal|sunvolume|reflection probe)\b/i;

function words(text) {
  return String(text ?? '').replace(/_/g, ' ');
}

// Per-map name table. Show wins over a tool material on the entity, after
// clip and trigger classes. Hide catches textured occluders whose color map
// is a normal wall material.
export const MAP_BRUSH_OVERRIDES = Object.freeze({
  zombie_theater: Object.freeze({
    show: Object.freeze([/curtain/i, /movie_screen/i, /theater_screen/i]),
    hide: Object.freeze([/occluder/i, /theater_extracam_screen/i]),
  }),
});

export function occlusionCullsWorld() { return false; }

export function isToolMaterial(name) {
  return TOOL_MATERIAL.test(String(name ?? ''));
}

export function isToolModelName(name) {
  const text = words(name);
  return isToolMaterial(name) || TOOL_LABEL.test(text) || /\b(?:trigger|sun)\b/i.test(text);
}

function entityText(entity) {
  return ['classname', 'targetname', 'target', 'noteworthy', 'script_noteworthy', 'script_gameobjectname', 'model', 'name']
    .map(key => entity?.[key]).filter(value => value != null && value !== '').join(' ');
}

function overrideList(map, key) {
  const rows = MAP_BRUSH_OVERRIDES[map]?.[key];
  return Array.isArray(rows) ? rows : [];
}

function matchesAny(patterns, text) {
  return patterns.some(pattern => pattern.test(text));
}

export function isCurtainClip(entity) {
  const text = entityText(entity);
  if (!/curtain/i.test(text)) return false;
  const clip = words(`${entity?.targetname ?? ''} ${entity?.noteworthy ?? ''} ${entity?.script_noteworthy ?? ''}`);
  return /\bclip\b/i.test(clip);
}

export function isCurtainVisual(entity) {
  if (!entity || isCurtainClip(entity)) return false;
  const text = entityText(entity);
  if (!/curtain/i.test(text)) return false;
  const cls = String(entity.classname ?? '');
  if (cls && !/^(?:script_model|script_brushmodel|misc_model)$/.test(cls)) return false;
  return true;
}

export function hiddenByContents(contents, surfaceFlags) {
  const flags = Number.isInteger(surfaceFlags) ? surfaceFlags >>> 0 : null;
  const bits = Number.isInteger(contents) ? contents >>> 0 : null;
  if (flags != null && (flags & SURF_NODRAW)) return true;
  if (flags != null && (flags & SURF_SKY) && !(bits & CONTENTS_SOLID)) return true;
  if (bits == null || bits === 0) return false;
  // A solid wall with surface flags 0 is normal color geometry.
  if ((bits & VISIBLE_CONTENTS) !== 0) return false;
  if ((bits & TOOL_CONTENTS) === 0) return false;
  if (flags == null) return true;
  return (flags & ~NON_VISIBLE_SURF) === 0;
}

export function drawableSurface(surface, materialName = '') {
  if (isToolMaterial(materialName || surface?.material)) return false;
  if (hiddenByContents(surface?.contents, surface?.surfaceFlags)) return false;
  return true;
}

// Null means the brush is color geometry and should be drawn.
export function rejectBrushDraw(entity, { materials = [], contents, surfaceFlags, map = '' } = {}) {
  if (!entity || typeof entity !== 'object') return 'empty';
  if (isCurtainClip(entity)) return 'clip';
  if (isCurtainVisual(entity)) return null;
  const cls = String(entity.classname ?? '');
  if (TOOL_CLASS.test(cls)) return 'class';
  const text = entityText(entity);
  const materialText = [...materials, text].join(' ');
  if (matchesAny(overrideList(map, 'hide'), materialText)) return 'override';
  if (matchesAny(overrideList(map, 'show'), text) && !TOOL_CLASS.test(cls) && !isCurtainClip(entity)) return null;
  if (TOOL_LABEL.test(words(text))) return 'label';
  const names = materials.filter(Boolean);
  if (names.length && names.every(isToolMaterial)) return 'material';
  if (hiddenByContents(contents, surfaceFlags)) return 'contents';
  return null;
}

export function brushMaterials(world, model) {
  const record = world?.brushModels?.[model];
  if (!record || !world?.surfaces) return [];
  const names = new Map((world.materials ?? []).map(material => [material.id, material.name ?? '']));
  const byId = new Map(world.surfaces.map(surface => [surface.surfaceId, surface]));
  const out = [];
  const start = record.surfaceStart ?? 0;
  const count = record.surfaceCount ?? 0;
  for (let id = start; id < start + count; id++) {
    const surface = byId.get(id) ?? world.surfaces[id];
    const name = names.get(surface?.materialId) ?? surface?.material ?? '';
    if (name) out.push(name);
  }
  return out;
}

function anglesOf([pitch = 0, yaw = 0, roll = 0] = []) {
  const r = Math.PI / 180, sp = Math.sin(pitch * r), cp = Math.cos(pitch * r), sy = Math.sin(yaw * r), cy = Math.cos(yaw * r), sr = Math.sin(roll * r), cr = Math.cos(roll * r);
  return { forward: [cp * cy, cp * sy, -sp], right: [-sr * sp * cy + cr * sy, -sr * sp * sy - cr * cy, -sr * cp], up: [cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp] };
}

function vec3(value) {
  if (Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(Number.isFinite)) return value.slice(0, 3);
  const parts = String(value ?? '').trim().split(/\s+/).map(Number);
  return parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite) ? parts.slice(0, 3) : [0, 0, 0];
}

// One trace through the placed brush. A miss leaves the name/material decision.
export function sampleBrushContents(traceModel, entity, model) {
  if (typeof traceModel !== 'function' || !model) return null;
  const index = Number.isInteger(model.index) ? model.index : brushModelIndex(entity);
  if (!index) return null;
  const origin = vec3(entity?.origin), angles = vec3(entity?.angles);
  const { forward, right, up } = anglesOf(angles);
  const worldPoint = local => origin.map((n, i) => n + forward[i] * local[0] - right[i] * local[1] + up[i] * local[2]);
  const center = [0, 1, 2].map(i => ((model.mins?.[i] ?? 0) + (model.maxs?.[i] ?? 0)) / 2);
  const top = [center[0], center[1], (model.maxs?.[2] ?? center[2]) + 2];
  const bottom = [center[0], center[1], (model.mins?.[2] ?? center[2]) - 2];
  try {
    const hit = traceModel({ model: index, start: worldPoint(top), end: worldPoint(bottom), origin, angles, mask: 0xffffffff });
    if (!(hit?.startSolid || (hit?.fraction ?? 1) < 1)) return null;
    return { contents: hit.contents ?? 0, surfaceFlags: hit.surfaceFlags ?? 0, material: hit.material ?? '' };
  } catch { return null; }
}

export function keepBrushVisible(entity, { world = null, map = '', traceModel = null, brushModels = world?.brushModels } = {}) {
  const modelIndex = brushModelIndex(entity);
  const materials = modelIndex != null ? brushMaterials(world, modelIndex) : [];
  const named = { classname: entity?.classname ?? (modelIndex != null ? 'script_brushmodel' : ''), ...entity };
  let reason = rejectBrushDraw(named, { materials, contents: named.contents, surfaceFlags: named.surfaceFlags, map });
  if (!reason && traceModel && modelIndex != null) {
    const sample = sampleBrushContents(traceModel, named, brushModels?.[modelIndex]);
    if (sample) reason = rejectBrushDraw(named, { materials, contents: sample.contents, surfaceFlags: sample.surfaceFlags, map });
  }
  return reason == null;
}

function localSurfaces(world) {
  const local = new Set();
  for (const model of world?.brushModels ?? []) {
    if (!model || model.index === 0) continue;
    const start = model.surfaceStart ?? 0;
    for (let id = start; id < start + (model.surfaceCount ?? 0); id++) local.add(id);
  }
  return local;
}

// The render list the adapters and the world batcher actually draw.
export function partitionRenderList({ entities = [], world = null, samples = [], map = '' } = {}) {
  const names = new Map((world?.materials ?? []).map(material => [material.id, material.name ?? '']));
  const local = localSurfaces(world);
  const drawn = [], hidden = [];
  for (const surface of world?.surfaces ?? []) {
    if (local.has(surface.surfaceId)) continue;
    const material = names.get(surface.materialId) ?? surface.material ?? '';
    const reason = drawableSurface(surface, material) ? null : (isToolMaterial(material) ? 'material' : 'contents');
    (reason ? hidden : drawn).push({ kind: 'surface', surfaceId: surface.surfaceId, material, contents: surface.contents ?? null, surfaceFlags: surface.surfaceFlags ?? null, bounds: surface.bounds ?? null, reason });
  }
  for (const entity of entities) {
    const model = brushModelIndex(entity);
    const materials = model != null ? brushMaterials(world, model) : [];
    const sample = (samples ?? []).find(row => row.model === model);
    const reason = rejectBrushDraw(entity, { materials, contents: sample?.contents ?? entity.contents, surfaceFlags: sample?.surfaceFlags ?? entity.surfaceFlags, map });
    const visibleMaterials = materials.filter(name => name && !isToolMaterial(name));
    if (!reason && model == null && !isCurtainVisual(entity) && !TOOL_CLASS.test(String(entity.classname ?? ''))) continue;
    const item = {
      kind: 'brush', model, classname: entity.classname ?? null, targetname: entity.targetname ?? null,
      noteworthy: entity.noteworthy ?? entity.script_noteworthy ?? null,
      material: (reason ? materials : visibleMaterials)[0] ?? '',
      materials: reason ? materials : visibleMaterials,
      contents: sample?.contents ?? entity.contents ?? null,
      surfaceFlags: sample?.surfaceFlags ?? entity.surfaceFlags ?? null,
      reason,
    };
    (reason ? hidden : drawn).push(item);
  }
  return { drawn, hidden };
}
