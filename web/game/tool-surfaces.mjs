// Non-visible tool brushes: occluders, portals, hints, skips, clips, caulk,
// triggers and volumes. Retail draws them only as collision or as compiler
// aids. Kino's GfxWorld still carries a colour map on many of them, so a
// name-only exception (the exact material w/global_black) let the rest back
// into the world batches. The decision is per surface: material family,
// GfxSurface flags, clip surface flags, contents, and the owning entity.

export const GFX_SURFACE_IS_SKY = 0x4;
export const GFX_SURFACE_NO_DRAW = 0x8;
export const GFX_SURFACE_NO_COLOR = 0x40;
// Bits the Wii/T5 GfxSurface flags byte is known to use (OpenAssetTools tail:
// sun shadow, primary-light conflict, sky, no-draw, casts shadow, quantized,
// no colour). A high bit means this byte is not that field.
const GFX_FLAG_MASK = 0x7f;

export const SURF_SKY = 0x4;
export const SURF_NODRAW = 0x80;
export const SURF_CAULK = 0x1000;
export const SURF_PORTAL = 0x80000000;

export const CONTENTS_SOLID = 0x1;
export const CONTENTS_LADDER = 0x8;
export const CONTENTS_GLASS = 0x10;
export const CONTENTS_PLAYERCLIP = 0x10000;
export const CONTENTS_MONSTERCLIP = 0x800000;
export const CONTENTS_BODY = 0x2000000;
export const CONTENTS_ORIGIN = 0x1000000;
export const CONTENTS_TRIGGER = 0x40000000;

const TOOL_LEAF = /^(shadowcaster|caulk(?:_shadow)?|hint|skip|occluder|portal|playerclip|monsterclip|weaponclip|clips?|nodraw|trigger|volume|areaportal|lightgrid|origin|global_black)(?:_|$)/;
const TOOL_SUFFIX = /_(?:nodraw|caulk|occluder|areaportal)$/;

function leafName(name) {
  const parts = String(name ?? '').toLowerCase().split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function segments(name) {
  return String(name ?? '').toLowerCase().split(/[\\/]/).filter(Boolean);
}

// Authored curtain cloth stays drawable even when a neighbouring tool token
// or a no-draw flag sits on the same entity. The curtain clip is a separate
// brush and stays in the skipped set.
export function isCurtainVisualName(text = '') {
  const value = String(text).toLowerCase();
  if (!/curtain|drape/.test(value)) return false;
  if (/\bclip\b|curtains_clip|curtain_clip/.test(value)) return false;
  return true;
}

export function materialToolReason(name = '') {
  const raw = String(name);
  const lower = raw.toLowerCase();
  if (isCurtainVisualName(lower)) return null;
  const parts = segments(lower);
  if (parts.includes('tools')) return 'material';
  const leaf = leafName(lower);
  if (!leaf) return null;
  if (TOOL_LEAF.test(leaf) || TOOL_SUFFIX.test(leaf)) return 'material';
  if (/^global_black(?:_|$)/.test(leaf)) return 'material';
  if (leaf === 'sky' || leaf.startsWith('sky_') || /^wc?\/sky(?:_|\/|$)/.test(lower)) return 'material';
  if (leaf.startsWith('extracam_') || /^wc?\/extracam_/.test(lower)) return 'material';
  if (/^hdrportal_(?:darken|lighten)/.test(leaf) || /^wc?\/hdrportal_(?:darken|lighten)/.test(lower)) return 'material';
  if (leaf === 'shadowcaster' || leaf.startsWith('shadowcaster_') || leaf === 'caulk_shadow') return 'material';
  return null;
}

function roleText(input) {
  return [input.noteworthy, input.script_noteworthy, input.script_string].filter(Boolean).join(' ').toLowerCase();
}

function brushRole(input) {
  const note = roleText(input);
  const target = String(input.targetname ?? '').toLowerCase();
  if (/\bclip\b/.test(note) || /curtains_clip|curtain_clip/.test(target)) return 'clip';
  if (/^(?:occluder|portal|hint|skip|volume|caulk|trigger|areaportal|nodraw|lightgrid)$/.test(note)) return note;
  if (/\b(?:occluder|areaportal|lightgrid|nodraw)\b/.test(note)) return 'tool';
  if (/^(?:occluder|hint|skip|volume|areaportal)(?:_|$)/.test(target) || /_(?:occluder|hint|skip|volume|areaportal)$/.test(target)) return 'tool';
  return null;
}

function gfxReason(flags) {
  const bits = Number(flags) >>> 0;
  if (!bits || bits > 0xff || (bits & ~GFX_FLAG_MASK)) return null;
  if (bits & GFX_SURFACE_NO_DRAW) return 'gfx-nodraw';
  if (bits & GFX_SURFACE_IS_SKY) return 'gfx-sky';
  if (bits & GFX_SURFACE_NO_COLOR) return 'gfx-nocolor';
  return null;
}

function surfaceFlagReason(flags) {
  const bits = Number(flags) >>> 0;
  if (!bits) return null;
  if (bits & SURF_NODRAW) return 'surf-nodraw';
  if (bits & SURF_CAULK) return 'surf-caulk';
  if (bits & SURF_SKY) return 'surf-sky';
  if (bits & SURF_PORTAL) return 'surf-portal';
  return null;
}

function contentsReason(contents) {
  const bits = Number(contents) >>> 0;
  if (!bits) return null;
  if (bits & CONTENTS_TRIGGER) return 'contents-trigger';
  if (bits & CONTENTS_ORIGIN) return 'contents-origin';
  const solidish = bits & (CONTENTS_SOLID | CONTENTS_GLASS | CONTENTS_BODY | CONTENTS_LADDER);
  const clip = bits & (CONTENTS_PLAYERCLIP | CONTENTS_MONSTERCLIP);
  if (clip && !solidish) return 'contents-clip';
  return null;
}

export function toolSurfaceDecision(input = {}) {
  const name = input.name ?? '';
  const identity = [name, input.classname, input.targetname, input.noteworthy, input.script_noteworthy, input.model].filter(Boolean).join(' ');
  if (isCurtainVisualName(identity)) return { skip: false, keep: true, reason: 'curtain' };
  const classname = String(input.classname ?? '');
  if (/^trigger_/.test(classname) || classname === 'info_volume') return { skip: true, keep: false, reason: 'classname' };
  if (brushRole(input)) return { skip: true, keep: false, reason: 'brush-role' };
  const material = materialToolReason(name);
  if (material) return { skip: true, keep: false, reason: material };
  const gfx = gfxReason(input.gfxFlags);
  if (gfx) return { skip: true, keep: false, reason: gfx };
  const surf = surfaceFlagReason(input.surfaceFlags);
  if (surf) return { skip: true, keep: false, reason: surf };
  const contents = contentsReason(input.contents);
  if (contents) return { skip: true, keep: false, reason: contents };
  return { skip: false, keep: false, reason: null };
}

export function partitionDrawableSurfaces(surfaces, { materialName = s => s.materialName ?? s.name ?? '', contextFor = () => ({}) } = {}) {
  const draw = [], skipped = [];
  for (const surface of surfaces) {
    const ctx = contextFor(surface) ?? {};
    const name = materialName(surface) ?? '';
    const decision = toolSurfaceDecision({
      name,
      gfxFlags: surface.gfxFlags ?? ctx.gfxFlags ?? 0,
      surfaceFlags: surface.surfaceFlags ?? ctx.surfaceFlags ?? 0,
      contents: surface.contents ?? ctx.contents ?? 0,
      classname: surface.classname || ctx.classname || '',
      targetname: surface.targetname || ctx.targetname || '',
      noteworthy: surface.noteworthy || surface.script_noteworthy || ctx.noteworthy || ctx.script_noteworthy || '',
      model: surface.model || ctx.model || '',
    });
    const row = { ...decision, name, surface };
    (decision.skip ? skipped : draw).push(row);
  }
  return { draw, skipped };
}

export function skippedSurfaceRecord(row, ctx = {}) {
  const surface = row.surface ?? row;
  return {
    surfaceId: surface.surfaceId ?? null,
    name: row.name ?? '',
    reason: row.reason ?? null,
    bounds: surface.bounds ?? null,
    model: ctx.brushModel ?? surface.modelIndex ?? 0,
    gfxFlags: surface.gfxFlags ?? 0,
    surfaceFlags: surface.surfaceFlags ?? ctx.surfaceFlags ?? 0,
    contents: surface.contents ?? ctx.contents ?? 0,
    classname: ctx.classname ?? surface.classname ?? '',
    targetname: ctx.targetname ?? surface.targetname ?? '',
  };
}
