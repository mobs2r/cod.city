// Clip and playerclip overlays. Source r_drawclipbrushes: 0 off, 1 translucent,
// 2 wire. A brush is drawn when it is collision-only (no surfaces), named as a
// clip, or a point inside it reports playerclip / clip contents.

export const CONTENTS_SOLID = 0x1;
export const CONTENTS_PLAYERCLIP = 0x10000;
export const CONTENTS_LADDER = 0x8;
export const CONTENTS_BODY = 0x2000000;
// The extra bit inside MASK_PLAYERSOLID (0x2810011) besides solid, glass, playerclip and body.
export const CONTENTS_MONSTERCLIP = 0x800000;

const CLIP_NAME = /\b(playerclip|monsterclip|weaponclip|clip)\b/i;

export function clipKind({ surfaceCount = 0, name = '', contents = 0, tool = false } = {}) {
  const named = CLIP_NAME.test(String(name));
  const invisible = !(surfaceCount > 0);
  if (contents & CONTENTS_LADDER) return 'ladder';
  if ((contents & CONTENTS_PLAYERCLIP) && !(contents & CONTENTS_SOLID)) return 'playerclip';
  if (contents & CONTENTS_PLAYERCLIP) return 'playerclip';
  if (contents & CONTENTS_MONSTERCLIP) return 'monsterclip';
  if (named && /player/i.test(name)) return 'playerclip';
  if (named && /monster/i.test(name)) return 'monsterclip';
  if ((invisible || named) && (contents & CONTENTS_SOLID || named)) return 'clip';
  if (invisible && contents) return 'clip';
  // A tool brush can still carry surfaces. The mesh is skipped; the overlay
  // keeps the volume so r_drawclipbrushes can show it.
  if (tool) return 'clip';
  return null;
}

export function clipTint(kind) {
  if (kind === 'playerclip') return 0x4aa3ff;
  if (kind === 'monsterclip') return 0x3ddc97;
  if (kind === 'ladder') return 0xf0d060;
  return 0xff8a3d;
}

function finiteBox(mins, maxs) {
  return Array.isArray(mins) && Array.isArray(maxs) && mins.length === 3 && maxs.length === 3
    && mins.every((n, i) => Number.isFinite(n) && Number.isFinite(maxs[i]) && n <= maxs[i] + 0.01)
    && mins.some((n, i) => maxs[i] - n > 0.5);
}

function placed(mins, origin) {
  return mins.map((n, i) => n + (origin?.[i] ?? 0));
}

function boxVolume(mins, maxs) {
  return [0, 1, 2].reduce((n, i) => n * Math.max(0, maxs[i] - mins[i]), 1);
}

// Skipped tool surfaces become overlay samples. World surfaces (model 0) use
// their own bounds. A surfaced brush model contributes one box at the entity.
export function toolOverlaySamples(skipped = [], { brushModels = [], entities = [] } = {}) {
  const samples = [];
  const models = new Set();
  const world = [];
  for (const row of skipped) {
    const model = row.model ?? 0;
    if (model > 0) { models.add(model); continue; }
    const bounds = row.bounds;
    if (!bounds || bounds.length < 6) continue;
    const mins = bounds.slice(0, 3), maxs = bounds.slice(3, 6);
    if (!finiteBox(mins, maxs)) continue;
    world.push({
      model: 0, tool: true, surfaceCount: 1,
      name: row.name || row.targetname || row.reason || 'tool',
      contents: row.contents ?? 0, mins, maxs,
    });
  }
  world.sort((a, b) => boxVolume(b.mins, b.maxs) - boxVolume(a.mins, a.maxs));
  samples.push(...world.slice(0, 400));
  for (const model of models) {
    const brush = brushModels[model] ?? brushModels.find?.(entry => entry?.index === model);
    const entity = entities.find(entry => {
      const index = Number.isInteger(entry.model) ? entry.model : /^\*(\d+)$/.test(entry.model ?? '') ? Number(String(entry.model).slice(1)) : null;
      return index === model;
    });
    const origin = entity?.origin ?? [0, 0, 0];
    const mins = placed(brush?.mins ?? [0, 0, 0], origin);
    const maxs = placed(brush?.maxs ?? [0, 0, 0], origin);
    const name = [entity?.targetname, entity?.script_noteworthy, entity?.noteworthy, entity?.classname].filter(Boolean).join(' ');
    samples.push({ model, tool: true, surfaceCount: brush?.surfaceCount ?? 1, name: name || 'tool', contents: 0, mins, maxs });
  }
  return samples;
}

// Entity brush models that are clips, plus any world box the caller already classified.
export function clipOverlayBoxes({ brushModels = [], entities = [], samples = [] } = {}) {
  const boxes = [];
  const byModel = new Map();
  const toolModels = new Set(samples.filter(sample => sample.tool && sample.model > 0).map(sample => sample.model));
  for (const entity of entities) {
    const model = Number.isInteger(entity.model) ? entity.model : /^\*(\d+)$/.test(entity.model ?? '') ? Number(entity.model.slice(1)) : null;
    if (!model) continue;
    if (!byModel.has(model)) byModel.set(model, []);
    byModel.get(model).push(entity);
  }
  for (const model of brushModels) {
    if (!model || model.index === 0) continue;
    const owners = byModel.get(model.index) ?? [null];
    for (const entity of owners) {
      const origin = entity?.origin ?? [0, 0, 0];
      const mins = placed(model.mins ?? [0, 0, 0], origin);
      const maxs = placed(model.maxs ?? [0, 0, 0], origin);
      const name = [entity?.targetname, entity?.script_noteworthy, entity?.noteworthy, entity?.classname].filter(Boolean).join(' ');
      const sample = samples.find(row => row.model === model.index);
      const kind = clipKind({ surfaceCount: model.surfaceCount ?? 0, name, contents: sample?.contents ?? 0, tool: toolModels.has(model.index) || !!sample?.tool });
      if (!kind || !finiteBox(mins, maxs)) continue;
      boxes.push({ model: model.index, kind, mins, maxs, color: clipTint(kind) });
    }
  }
  for (const sample of samples) {
    if (sample.model > 0 && boxes.some(box => box.model === sample.model)) continue;
    if (!finiteBox(sample.mins, sample.maxs)) continue;
    const kind = clipKind({ surfaceCount: sample.surfaceCount ?? 0, name: sample.name ?? '', contents: sample.contents ?? 0, tool: !!sample.tool });
    if (!kind) continue;
    boxes.push({ model: sample.model ?? null, kind, mins: sample.mins.slice(), maxs: sample.maxs.slice(), color: clipTint(kind) });
  }
  return boxes;
}
