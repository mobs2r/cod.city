// Emblem data and editing operations. Pure functions over {background, layers};
// layer 0 is the bottom of the stack. Selections are arrays of layer indices.
import { EMBLEM_SHAPES } from './emblem-shapes.mjs';
import { acceptEmblemArt } from '../social/emblem-art.mjs';

export const MAX_EMBLEM_LAYERS = 64;
export const EMBLEM_SLOT_COUNT = 8;
export const EMBLEM_SLOTS_KEY = 'cod.city.emblem-slots.v1';
export const DEFAULT_BACKGROUND = '#102319';
export const EMBLEM_PALETTE = Object.freeze([
  '#ffffff', '#c9cfc4', '#8a9188', '#4b514a', '#1d211c', '#000000',
  '#7a0d0d', '#c41e1e', '#ff5a36', '#ff9a1f', '#ffd23a', '#fff4a3',
  '#20361f', '#3f6b2f', '#7fb04a', '#a4d8bd', '#1f6f63', '#48c1b5',
  '#0d2547', '#1f5bb5', '#5ba8ff', '#3b1f5e', '#8a3fd1', '#e66bd0',
  '#4a2f1a', '#8b5a2b', '#c99a5b', '#e8d3a8', '#b08d2e', '#f2c14e',
]);

const color = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
const number = (value, fallback, min, max) => typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const assetId = value => typeof value === 'string' && /^[a-z0-9_-]{1,140}$/i.test(value) ? value : '';

export function normalizeLayer(layer) {
  return {
    shape: EMBLEM_SHAPES.includes(layer?.shape) ? layer.shape : 'circle', color: color(layer?.color, '#a4d8bd'),
    name: typeof layer?.name === 'string' ? layer.name.replace(/[<>]/g, '').slice(0, 32) : '',
    x: number(layer?.x, 50, -50, 150), y: number(layer?.y, 50, -50, 150), size: number(layer?.size, 30, 2, 150), rotation: number(layer?.rotation, 0, -180, 180),
    asset: assetId(layer?.asset), opacity: number(layer?.opacity, 1, 0, 1), stretchX: number(layer?.stretchX, 1, .1, 3), stretchY: number(layer?.stretchY, 1, .1, 3),
    flipX: layer?.flipX === true, flipY: layer?.flipY === true, hidden: layer?.hidden === true, tint: layer?.tint === true, locked: layer?.locked === true,
    group: Number.isInteger(layer?.group) && layer.group > 0 && layer.group < 1000 ? layer.group : 0,
  };
}
export function normalizeEmblem(emblem) {
  const layers = (Array.isArray(emblem?.layers) ? emblem.layers : []).slice(0, MAX_EMBLEM_LAYERS).filter(layer => layer && typeof layer === 'object').map(normalizeLayer);
  // A group of one is just a layer.
  const counts = new Map(); for (const l of layers) if (l.group) counts.set(l.group, (counts.get(l.group) || 0) + 1);
  for (const l of layers) if (counts.get(l.group) < 2) l.group = 0;
  const art = acceptEmblemArt(emblem?.art);
  return { background: color(emblem?.background, DEFAULT_BACKGROUND), ...(art ? { art } : {}), layers };
}

const wrapAngle = a => ((a + 180) % 360 + 360) % 360 - 180;
const unique = list => [...new Set(list)].filter(Number.isInteger).sort((a, b) => a - b);
const clone = emblem => ({ background: emblem.background, ...(emblem.art ? { art: emblem.art } : {}), layers: emblem.layers.map(l => ({ ...l })) });

// Clicking a grouped layer selects its whole group, like linked layers.
export function expandSelection(emblem, selection) {
  const groups = new Set(selection.map(i => emblem.layers[i]?.group).filter(Boolean));
  return unique([...selection, ...emblem.layers.flatMap((l, i) => groups.has(l.group) ? [i] : [])]).filter(i => i < emblem.layers.length);
}
const editable = (emblem, selection) => unique(selection).filter(i => emblem.layers[i] && !emblem.layers[i].locked);

export function addLayer(emblem, layer) {
  if (emblem.layers.length >= MAX_EMBLEM_LAYERS) return { emblem, selection: [] };
  const next = clone(emblem); next.layers.push(normalizeLayer({ x: 50, y: 50, size: 40, ...layer }));
  return { emblem: next, selection: [next.layers.length - 1] };
}
export function removeLayers(emblem, selection) {
  const drop = new Set(editable(emblem, selection)), next = clone(emblem);
  next.layers = next.layers.filter((_, i) => !drop.has(i));
  return { emblem: normalizeEmblem(next), selection: drop.size && next.layers.length ? [Math.min(Math.min(...drop), next.layers.length - 1)] : [] };
}
export function duplicateLayers(emblem, selection, offset = 4) {
  const picked = unique(selection).filter(i => emblem.layers[i]), room = MAX_EMBLEM_LAYERS - emblem.layers.length;
  if (!picked.length || picked.length > room) return { emblem, selection };
  const next = clone(emblem), groupMap = new Map(); let nextGroup = Math.max(0, ...emblem.layers.map(l => l.group)) + 1;
  const copies = picked.map(i => {
    const l = { ...emblem.layers[i], x: emblem.layers[i].x + offset, y: emblem.layers[i].y + offset, locked: false };
    if (l.group) { if (!groupMap.has(l.group)) groupMap.set(l.group, nextGroup++); l.group = groupMap.get(l.group); }
    return l;
  });
  const at = picked.at(-1) + 1; next.layers.splice(at, 0, ...copies);
  return { emblem: normalizeEmblem(next), selection: copies.map((_, i) => at + i) };
}
// delta +1 moves toward the top of the stack. 'top' / 'bottom' jump to the end.
export function moveLayers(emblem, selection, delta) {
  const picked = editable(emblem, selection); if (!picked.length) return { emblem, selection };
  const set = new Set(picked), rest = emblem.layers.filter((_, i) => !set.has(i)), moving = picked.map(i => emblem.layers[i]);
  let at;
  if (delta === 'top') at = rest.length; else if (delta === 'bottom') at = 0;
  else at = Math.max(0, Math.min(rest.length, (delta > 0 ? picked.at(-1) - picked.length + 1 : picked[0]) + delta));
  const layers = [...rest.slice(0, at), ...moving, ...rest.slice(at)].map(l => ({ ...l }));
  return { emblem: { background: emblem.background, ...(emblem.art ? { art: emblem.art } : {}), layers }, selection: moving.map((_, i) => at + i) };
}
export function groupLayers(emblem, selection) {
  const picked = editable(emblem, selection); if (picked.length < 2) return { emblem, selection };
  const next = clone(emblem), id = Math.max(0, ...emblem.layers.map(l => l.group)) + 1;
  for (const i of picked) next.layers[i].group = id;
  return { emblem: normalizeEmblem(next), selection: picked };
}
export function ungroupLayers(emblem, selection) {
  const next = clone(emblem); for (const i of editable(emblem, selection)) next.layers[i].group = 0;
  return { emblem: next, selection };
}
export function setLayerProperty(emblem, selection, key, value) {
  const next = clone(emblem);
  for (const i of key === 'locked' || key === 'hidden' ? unique(selection) : editable(emblem, selection)) next.layers[i] = normalizeLayer({ ...next.layers[i], [key]: value });
  return { emblem: next, selection };
}
export function selectionBounds(emblem, selection) {
  const layers = unique(selection).map(i => emblem.layers[i]).filter(Boolean);
  if (!layers.length) return null;
  const xs = layers.flatMap(l => [l.x - l.size * l.stretchX / 2, l.x + l.size * l.stretchX / 2]), ys = layers.flatMap(l => [l.y - l.size * l.stretchY / 2, l.y + l.size * l.stretchY / 2]);
  const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  return { ...box, x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2, width: box.right - box.left, height: box.bottom - box.top };
}
// Moves, scales, rotates or mirrors every selected layer about the selection centre.
export function transformLayers(emblem, selection, { dx = 0, dy = 0, scale = 1, rotate = 0, flipX = false, flipY = false } = {}, origin = selectionBounds(emblem, selection)) {
  const picked = editable(emblem, selection); if (!picked.length || !origin) return { emblem, selection };
  const next = clone(emblem), rad = rotate * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  for (const i of picked) {
    const l = next.layers[i]; let ox = l.x - origin.x, oy = l.y - origin.y;
    if (flipX) { ox = -ox; l.flipX = !l.flipX; l.rotation = -l.rotation; }
    if (flipY) { oy = -oy; l.flipY = !l.flipY; l.rotation = -l.rotation; }
    [ox, oy] = [(ox * cos - oy * sin) * scale, (ox * sin + oy * cos) * scale];
    l.x = origin.x + ox + dx; l.y = origin.y + oy + dy; l.size *= scale; l.rotation = wrapAngle(l.rotation + rotate);
    next.layers[i] = normalizeLayer(l);
  }
  return { emblem: next, selection };
}
export function centerLayers(emblem, selection) {
  const box = selectionBounds(emblem, editable(emblem, selection));
  return box ? transformLayers(emblem, selection, { dx: 50 - box.x, dy: 50 - box.y }) : { emblem, selection };
}
export function snap(value, step) { return step > 0 ? Math.round(value / step) * step : value; }

export class EmblemHistory {
  constructor(limit = 100) { this.limit = limit; this.undoStack = []; this.redoStack = []; }
  record(emblem) { this.undoStack.push(JSON.stringify(emblem)); if (this.undoStack.length > this.limit) this.undoStack.shift(); this.redoStack.length = 0; }
  undo(current) { if (!this.undoStack.length) return null; this.redoStack.push(JSON.stringify(current)); return normalizeEmblem(JSON.parse(this.undoStack.pop())); }
  redo(current) { if (!this.redoStack.length) return null; this.undoStack.push(JSON.stringify(current)); return normalizeEmblem(JSON.parse(this.redoStack.pop())); }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
}

export function readEmblemSlots(storage) {
  let raw; try { raw = JSON.parse(storage?.getItem(EMBLEM_SLOTS_KEY)); } catch { raw = null; }
  return Array.from({ length: EMBLEM_SLOT_COUNT }, (_, i) => {
    const slot = Array.isArray(raw) ? raw[i] : null;
    return slot && typeof slot === 'object' && slot.emblem ? { name: typeof slot.name === 'string' ? slot.name.replace(/[^a-z0-9 _.-]/gi, '').slice(0, 20) || 'Emblem ' + (i + 1) : 'Emblem ' + (i + 1), savedAt: Number.isFinite(slot.savedAt) ? slot.savedAt : 0, emblem: normalizeEmblem(slot.emblem) } : null;
  });
}
export function writeEmblemSlot(storage, index, emblem, name, now = Date.now()) {
  if (!Number.isInteger(index) || index < 0 || index >= EMBLEM_SLOT_COUNT) throw RangeError('Unknown emblem slot');
  const slots = readEmblemSlots(storage);
  slots[index] = emblem ? { name: String(name || 'Emblem ' + (index + 1)).replace(/[^a-z0-9 _.-]/gi, '').slice(0, 20), savedAt: now, emblem: normalizeEmblem(emblem) } : null;
  storage?.setItem(EMBLEM_SLOTS_KEY, JSON.stringify(slots));
  return slots;
}
