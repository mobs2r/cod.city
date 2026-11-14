// Layered emblem editor: up to 64 layers, vector + Wii disc decals, linked
// groups, transform handles, undo/redo and save slots. Everything works with a
// pointer and one button (Wiimote IR + A), mouse, touch or keyboard.
import { EMBLEM_SHAPE_LIBRARY, EMBLEM_SHAPE_GROUPS, EMBLEM_GLYPHS, shapeMarkup, shapeLabel } from './emblem-shapes.mjs';
import { renderEmblem, layerMarkup } from './emblem-render.mjs';
import {
  MAX_EMBLEM_LAYERS, EMBLEM_PALETTE, normalizeEmblem, expandSelection, addLayer, removeLayers, duplicateLayers, moveLayers, groupLayers, ungroupLayers,
  setLayerProperty, selectionBounds, transformLayers, centerLayers, snap, EmblemHistory, readEmblemSlots, writeEmblemSlot,
} from './emblem-model.mjs';
import { emblemArtFromBytes } from '../social/emblem-art.mjs';

export const DECAL_CATEGORIES = Object.freeze([['icons', 'Icons'], ['medals', 'Medals'], ['perks', 'Perks'], ['killstreaks', 'Streaks'], ['prestige', 'Prestige'], ['factions', 'Factions'], ['flags', 'Flags']]);
const escape = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const decalLabel = a => a.label || a.name.replace(/^(iw5_)?card(title|icon)_|^rank_/, '').replaceAll('_', ' ');
const glyphShape = g => 'glyph-' + g.codePointAt(0).toString(16);
let clipboard = [];

// Old catalogue entries (cardicon_*/rank_prestige_*) have no category: they join Icons/Prestige
// unless a categorised decal with the same art name already covers them.
export function decalsByCategory(images = []) {
  const emblems = images.filter(i => i.kind === 'emblem'), named = new Set(emblems.filter(i => i.category).map(i => i.name));
  const groups = Object.fromEntries(DECAL_CATEGORIES.map(([id]) => [id, []]));
  for (const image of emblems) {
    if (!image.category && named.has(image.name)) continue;
    const category = image.category ?? (/prestige/.test(image.name) ? 'prestige' : 'icons');
    groups[category]?.push(image);
  }
  return groups;
}

const ICON = {
  up: 'M12 5 L19 13 H14 V19 H10 V13 H5 Z', down: 'M12 19 L5 11 H10 V5 H14 V11 H19 Z', top: 'M5 4 H19 V6.5 H5 Z M12 8 L19 15 H14 V20 H10 V15 H5 Z', bottom: 'M5 17.5 H19 V20 H5 Z M12 16 L5 9 H10 V4 H14 V9 H19 Z',
  copy: 'M8 3 H19 V16 H16 V6 H8 Z M4 8 H14 V21 H4 Z', trash: 'M5 6 H19 L17.5 21 H6.5 Z M9 3 H15 V5 H9 Z', link: 'M9 8 H6 A4 4 0 0 0 6 16 H9 V14 H6 A2 2 0 0 1 6 10 H9 Z M15 8 H18 A4 4 0 0 1 18 16 H15 V14 H18 A2 2 0 0 0 18 10 H15 Z M8 11 H16 V13 H8 Z',
  unlink: 'M9 8 H6 A4 4 0 0 0 6 16 H9 V14 H6 A2 2 0 0 1 6 10 H9 Z M15 8 H18 A4 4 0 0 1 18 16 H15 V14 H18 A2 2 0 0 0 18 10 H15 Z', multi: 'M3 3 H12 V12 H3 Z M12 12 H21 V21 H12 Z',
  undo: 'M9 5 L3 10 L9 15 V12 C14 12 17 13 19 18 C19 11 15 8 9 8 Z', redo: 'M15 5 L21 10 L15 15 V12 C10 12 7 13 5 18 C5 11 9 8 15 8 Z',
  rotl: 'M12 4 A8 8 0 1 0 20 12 H17.5 A5.5 5.5 0 1 1 12 6.5 V9.5 L7 5.25 L12 1 Z', rotr: 'M12 4 A8 8 0 1 1 4 12 H6.5 A5.5 5.5 0 1 0 12 6.5 V9.5 L17 5.25 L12 1 Z',
  smaller: 'M5 11 H19 V13 H5 Z', bigger: 'M11 5 H13 V11 H19 V13 H13 V19 H11 V13 H5 V11 H11 Z', flipx: 'M11 3 H13 V21 H11 Z M9 6 V18 L2 18 Z M15 6 V18 L22 18 Z', flipy: 'M3 11 V13 H21 V11 Z M6 9 H18 L18 2 Z M6 15 H18 L18 22 Z',
  left: 'M15 5 L8 12 L15 19 Z', right: 'M9 5 L16 12 L9 19 Z', nup: 'M5 15 L12 8 L19 15 Z', ndown: 'M5 9 L12 16 L19 9 Z', center: 'M11 2 H13 V22 H11 Z M2 11 H22 V13 H2 Z M12 8 A4 4 0 1 1 11.99 8 Z',
  grid: 'M3 3 H21 V21 H3 Z M5 5 V9 H9 V5 Z M11 5 V9 H13 V5 Z M15 5 V9 H19 V5 Z M5 11 V13 H9 V11 Z M11 11 V13 H13 V11 Z M15 11 V13 H19 V11 Z M5 15 V19 H9 V15 Z M11 15 V19 H13 V15 Z M15 15 V19 H19 V15 Z',
  snap: 'M6 3 H10 V12 A2 2 0 0 0 14 12 V3 H18 V12 A6 6 0 0 1 6 12 Z', eye: 'M12 6 C17 6 21 12 21 12 C21 12 17 18 12 18 C7 18 3 12 3 12 C3 12 7 6 12 6 Z M12 9 A3 3 0 1 0 12.01 9 Z', lock: 'M7 10 V7 A5 5 0 0 1 17 7 V10 H19 V21 H5 V10 Z M9.5 10 H14.5 V7 A2.5 2.5 0 0 0 9.5 7 Z',
  dup: 'M8 3 H19 V14 H8 Z M5 7 H6.5 V15.5 H15 V17 H5 Z M12.75 5.5 H14.25 V7.75 H16.5 V9.25 H14.25 V11.5 H12.75 V9.25 H10.5 V7.75 H12.75 Z',
  paste: 'M8 3 H16 V6 H8 Z M5 5 H7 V8 H17 V5 H19 V21 H5 Z',
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="${ICON[name]}"/></svg>`;
const button = (action, label, name, extra = '') => `<button type="button" data-ee="${action}" aria-label="${label}" title="${label}"${extra}>${icon(name)}</button>`;

export function mountEmblemEditor(host, { emblem, assets = [], storage = globalThis.localStorage, onChange = () => {}, signal } = {}) {
  ensureStyles(host.ownerDocument);
  let value = normalizeEmblem(emblem), selection = value.layers.length ? [value.layers.length - 1] : [], multi = false, grid = true, snapping = false;
  let category = 'basic', side = 'add', images = assets, drag = null;
  const history = new EmblemHistory(100), doc = host.ownerDocument, $ = s => host.querySelector(s);
  const events = new AbortController(), on = (node, type, fn, opts = {}) => node.addEventListener(type, fn, { signal: events.signal, ...opts });
  signal?.addEventListener('abort', () => events.abort());

  host.innerHTML = `<div class="ee">
  <aside class="ee-layers" aria-label="Layers"><header><h2>LAYERS</h2><span id="ee-count"></span></header><ol id="ee-layer-list" role="listbox" aria-multiselectable="true" aria-label="Emblem layers, top first"></ol>
    <div class="ee-tools">${button('up', 'Move up', 'up')}${button('down', 'Move down', 'down')}${button('top', 'Bring to front', 'top')}${button('bottom', 'Send to back', 'bottom')}${button('duplicate', 'Duplicate', 'dup')}${button('delete', 'Delete', 'trash')}${button('link', 'Link layers', 'link')}${button('unlink', 'Unlink', 'unlink')}${button('copy', 'Copy', 'copy')}${button('paste', 'Paste', 'paste')}${button('multi', 'Select several', 'multi', ' aria-pressed="false"')}</div></aside>
  <section class="ee-workspace">
    <div class="ee-tools ee-top">${button('undo', 'Undo', 'undo')}${button('redo', 'Redo', 'redo')}<span class="ee-gap"></span>${button('grid', 'Grid', 'grid', ' aria-pressed="true"')}${button('snap', 'Snap to grid', 'snap', ' aria-pressed="false"')}${button('center', 'Center selection', 'center')}<label class="ee-bg" title="Background colour"><span>BG</span><input type="color" id="ee-background" aria-label="Background colour"></label></div>
    <div class="ee-tools ee-art"><label class="ee-text ee-import">Upload image<input id="ee-art" type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Upload emblem image"></label><button type="button" id="ee-clear-art" class="ee-text">Clear image</button><span id="ee-art-note" role="status"></span></div>
    <div class="ee-stage-wrap"><div id="ee-stage" class="ee-stage" tabindex="0" data-pad-keys role="application" aria-label="Emblem canvas. Drag to move, corner handle scales, top handle rotates, arrow keys nudge."></div></div>
    <div class="ee-tools ee-transform">${button('rotl', 'Rotate left 15°', 'rotl')}${button('rotr', 'Rotate right 15°', 'rotr')}${button('smaller', 'Smaller', 'smaller')}${button('bigger', 'Bigger', 'bigger')}${button('flipx', 'Flip horizontal', 'flipx')}${button('flipy', 'Flip vertical', 'flipy')}<span class="ee-gap"></span>${button('nudge-left', 'Nudge left', 'left')}${button('nudge-up', 'Nudge up', 'nup')}${button('nudge-down', 'Nudge down', 'ndown')}${button('nudge-right', 'Nudge right', 'right')}</div>
    <div id="ee-inspector" class="ee-inspector"></div>
  </section>
  <aside class="ee-library"><nav class="ee-side-tabs" aria-label="Library"><button type="button" data-side="add" aria-pressed="true">ADD LAYER</button><button type="button" data-side="slots" aria-pressed="false">SAVED</button></nav>
    <div data-side-panel="add"><nav id="ee-categories" class="ee-chips" aria-label="Decal categories"></nav><div id="ee-decals" class="ee-decals"></div></div>
    <div data-side-panel="slots" hidden><div id="ee-slots" class="ee-slots"></div><div class="ee-tools"><button type="button" data-ee="export" class="ee-text">Export</button><label class="ee-text ee-import">Import<input id="ee-import" type="file" accept="application/json,.json" aria-label="Import emblem JSON"></label></div></div>
  </aside></div>`;

  const commit = (result, record = true) => {
    if (record) history.record(value);
    value = normalizeEmblem(result.emblem); selection = (result.selection ?? selection).filter(i => i < value.layers.length);
    onChange(value); render();
  };
  const selected = () => selection.map(i => value.layers[i]).filter(Boolean);
  const pick = (index, additive = multi) => {
    const group = expandSelection(value, [index]);
    if (additive) selection = group.every(i => selection.includes(i)) ? selection.filter(i => !group.includes(i)) : [...new Set([...selection, ...group])].sort((a, b) => a - b);
    else selection = group;
    render();
  };

  function renderStage() {
    const stage = $('#ee-stage'), box = selection.length ? selectionBounds(value, selection) : null;
    let overlay = '';
    if (box) {
      const one = selection.length === 1 && value.layers[selection[0]], locked = selected().every(l => l.locked);
      const frame = one ? { x: one.x, y: one.y, w: one.size * one.stretchX, h: one.size * one.stretchY, r: one.rotation } : { x: box.x, y: box.y, w: box.width, h: box.height, r: 0 };
      overlay = `<g class="ee-selection${locked ? ' is-locked' : ''}" transform="translate(${frame.x} ${frame.y}) rotate(${frame.r})"><rect x="${-frame.w / 2}" y="${-frame.h / 2}" width="${frame.w}" height="${frame.h}"/>`
        + (locked ? '' : `<line x1="0" y1="${-frame.h / 2}" x2="0" y2="${-frame.h / 2 - 7}"/><circle class="ee-handle" data-handle="rotate" cx="0" cy="${-frame.h / 2 - 7}" r="3.2"/><rect class="ee-handle" data-handle="scale" x="${frame.w / 2 - 3}" y="${frame.h / 2 - 3}" width="6" height="6"/>`) + '</g>';
    }
    const gridLines = grid ? '<g class="ee-grid">' + Array.from({ length: 9 }, (_, i) => `<line x1="${(i + 1) * 10}" y1="0" x2="${(i + 1) * 10}" y2="100"/><line x1="0" y1="${(i + 1) * 10}" x2="100" y2="${(i + 1) * 10}"/>`).join('') + '<line class="ee-axis" x1="50" y1="0" x2="50" y2="100"/><line class="ee-axis" x1="0" y1="50" x2="100" y2="50"/></g>' : '';
    stage.innerHTML = renderEmblem(value, images, 'ee') + `<svg class="ee-overlay" viewBox="0 0 100 100" aria-hidden="true">${gridLines}${overlay}</svg>`;
  }
  function renderLayers() {
    $('#ee-count').textContent = value.layers.length + '/' + MAX_EMBLEM_LAYERS;
    const list = $('#ee-layer-list');
    list.innerHTML = value.layers.map((l, i) => i).reverse().map(i => {
      const l = value.layers[i], name = l.asset ? decalLabel(images.find(a => a.id === l.asset) ?? { name: 'Missing decal' }) : shapeLabel(l.shape);
      const thumb = `<svg viewBox="${l.x - l.size * .75} ${l.y - l.size * .75} ${l.size * 1.5} ${l.size * 1.5}" aria-hidden="true">${layerMarkup({ ...l, hidden: false }, i, images, 'ee-thumb')}</svg>`;
      return `<li role="option" data-layer="${i}" aria-selected="${selection.includes(i)}"${l.group ? ` data-group="${l.group % 6}"` : ''}${l.hidden ? ' data-hidden' : ''}><button type="button" class="ee-layer-pick" data-pick="${i}"><span class="ee-thumb">${thumb}</span><span class="ee-layer-name">${String(i + 1).padStart(2, '0')} ${escape(name)}</span>${l.group ? '<i class="ee-link-mark" aria-label="Linked">' + icon('link') + '</i>' : ''}</button>`
        + `<button type="button" class="ee-mini" data-toggle="hidden" data-index="${i}" aria-pressed="${!l.hidden}" aria-label="${l.hidden ? 'Show' : 'Hide'} layer ${i + 1}">${icon('eye')}</button><button type="button" class="ee-mini" data-toggle="locked" data-index="${i}" aria-pressed="${l.locked}" aria-label="${l.locked ? 'Unlock' : 'Lock'} layer ${i + 1}">${icon('lock')}</button></li>`;
    }).join('') || '<li class="ee-empty">Pick a shape, a decal, or upload an image.</li>';
  }
  function renderInspector() {
    const layers = selected(), first = layers[0], el = $('#ee-inspector');
    if (!first) { el.innerHTML = '<p class="ee-hint">Select a layer to colour and shape it.</p>'; return; }
    const sliders = [['opacity', 'Opacity', 0, 1, .01], ['stretchX', 'Width', .1, 3, .01], ['stretchY', 'Height', .1, 3, .01], ['rotation', 'Rotate', -180, 180, 1]];
    el.innerHTML = `<div class="ee-swatches" role="radiogroup" aria-label="Colour">${EMBLEM_PALETTE.map(c => `<button type="button" role="radio" data-color="${c}" style="--swatch:${c}" aria-checked="${first.color === c}" aria-label="Colour ${c}"></button>`).join('')}<label class="ee-custom-color" title="Custom colour"><input type="color" data-field="color" value="${first.color}" aria-label="Custom colour"></label></div>`
      + `<div class="ee-sliders">${sliders.map(([k, t, min, max, step]) => `<label><span>${t}</span><input type="range" data-field="${k}" min="${min}" max="${max}" step="${step}" value="${first[k]}"></label>`).join('')}</div>`
      + (layers.some(l => l.asset) ? `<label class="ee-check"><input type="checkbox" data-field="tint" ${first.tint ? 'checked' : ''}> Use layer colour on decal</label>` : '');
  }
  function renderLibrary() {
    const decals = decalsByCategory(images), cats = [...EMBLEM_SHAPE_GROUPS, ['letters', 'Letters'], ...DECAL_CATEGORIES.filter(([id]) => decals[id].length)];
    $('#ee-categories').innerHTML = cats.map(([id, name]) => `<button type="button" data-category="${id}" aria-pressed="${category === id}">${name}</button>`).join('');
    const full = value.layers.length >= MAX_EMBLEM_LAYERS ? ' disabled' : '';
    let tiles;
    if (category === 'letters') tiles = EMBLEM_GLYPHS.map(g => `<button type="button" data-add-shape="${glyphShape(g)}" aria-label="Add letter ${escape(g)}"${full}><svg viewBox="-.6 -.6 1.2 1.2" fill="#dbe9cd" aria-hidden="true">${shapeMarkup(glyphShape(g), 'lib-' + g.codePointAt(0), '#dbe9cd')}</svg></button>`);
    else if (EMBLEM_SHAPE_GROUPS.some(([id]) => id === category)) tiles = Object.entries(EMBLEM_SHAPE_LIBRARY).filter(([, s]) => s.group === category).map(([id, s]) => `<button type="button" data-add-shape="${id}" aria-label="Add ${escape(s.name)}" title="${escape(s.name)}"${full}>${s.image ? `<img src="${escape(s.image)}" alt="" loading="lazy">` : `<svg viewBox="-.6 -.6 1.2 1.2" fill="#dbe9cd" aria-hidden="true">${shapeMarkup(id, 'lib-' + id, '#dbe9cd')}</svg>`}</button>`);
    else tiles = (decals[category] ?? []).map(a => `<button type="button" data-add-asset="${escape(a.id)}" aria-label="Add ${escape(decalLabel(a))}" title="${escape(decalLabel(a))}"${full}><img src="${escape(a.route)}" alt="" loading="lazy"${a.mask ? ' class="is-mask"' : ''}></button>`);
    $('#ee-decals').innerHTML = tiles.join('') + (DECAL_CATEGORIES.some(([id]) => decals[id].length) || images.length ? '' : '<p class="ee-hint">Disc decals appear here once your Wii discs are loaded.</p>');
  }
  function renderSlots() {
    const slots = readEmblemSlots(storage);
    $('#ee-slots').innerHTML = slots.map((slot, i) => `<div class="ee-slot${slot ? '' : ' is-empty'}"><span class="ee-slot-art">${slot ? renderEmblem(slot.emblem, images, 'slot' + i) : '<b>' + (i + 1) + '</b>'}</span><span class="ee-slot-name">${slot ? escape(slot.name) : 'Empty slot'}</span><span class="ee-slot-actions"><button type="button" data-slot-save="${i}">Save</button>${slot ? `<button type="button" data-slot-load="${i}">Load</button><button type="button" data-slot-clear="${i}" aria-label="Clear slot ${i + 1}">×</button>` : ''}</span></div>`).join('');
  }
  function renderTools() {
    const has = selection.length > 0, editable = selected().some(l => !l.locked), full = value.layers.length >= MAX_EMBLEM_LAYERS;
    const state = { undo: !history.canUndo, redo: !history.canRedo, up: !editable || Math.max(...selection) >= value.layers.length - 1, down: !editable || Math.min(...selection) <= 0, top: !editable, bottom: !editable,
      duplicate: !has || full, delete: !editable, link: selection.length < 2 || !editable, unlink: !selected().some(l => l.group), copy: !has, paste: !clipboard.length || full, center: !editable };
    for (const node of host.querySelectorAll('[data-ee]')) {
      const a = node.dataset.ee;
      if (a in state) node.disabled = state[a];
      else if (/^(rot|smaller|bigger|flip|nudge)/.test(a)) node.disabled = !editable;
    }
    $('[data-ee=multi]').setAttribute('aria-pressed', multi); $('[data-ee=grid]').setAttribute('aria-pressed', grid); $('[data-ee=snap]').setAttribute('aria-pressed', snapping);
    $('#ee-background').value = value.background;
    const note = $('#ee-art-note');
    if (note && !note.dataset.hold) note.textContent = value.art ? 'Custom image on. Drawn layers stay on top.' : 'PNG, JPEG, GIF, or WebP. Up to 256×256 and 32 KB.';
  }
  function render() { renderStage(); renderLayers(); renderInspector(); renderLibrary(); renderTools(); if (side === 'slots') renderSlots(); }

  const transform = change => { if (selected().some(l => !l.locked)) commit(transformLayers(value, selection, change)); };
  const actions = {
    up: () => commit(moveLayers(value, selection, 1)), down: () => commit(moveLayers(value, selection, -1)), top: () => commit(moveLayers(value, selection, 'top')), bottom: () => commit(moveLayers(value, selection, 'bottom')),
    duplicate: () => commit(duplicateLayers(value, selection)), delete: () => commit(removeLayers(value, selection)), link: () => commit(groupLayers(value, selection)), unlink: () => commit(ungroupLayers(value, selection)),
    multi: () => { multi = !multi; renderTools(); }, grid: () => { grid = !grid; renderStage(); renderTools(); }, snap: () => { snapping = !snapping; renderTools(); },
    center: () => commit(centerLayers(value, selection)), undo: () => { const v = history.undo(value); if (v) { value = v; selection = selection.filter(i => i < v.layers.length); onChange(value); render(); } },
    redo: () => { const v = history.redo(value); if (v) { value = v; selection = selection.filter(i => i < v.layers.length); onChange(value); render(); } },
    rotl: () => transform({ rotate: -15 }), rotr: () => transform({ rotate: 15 }), smaller: () => transform({ scale: 1 / 1.1 }), bigger: () => transform({ scale: 1.1 }), flipx: () => transform({ flipX: true }), flipy: () => transform({ flipY: true }),
    'nudge-left': () => transform({ dx: -1 }), 'nudge-right': () => transform({ dx: 1 }), 'nudge-up': () => transform({ dy: -1 }), 'nudge-down': () => transform({ dy: 1 }),
    copy: () => { clipboard = selected().map(l => ({ ...l, group: 0 })); renderTools(); },
    paste: () => { if (!clipboard.length || value.layers.length + clipboard.length > MAX_EMBLEM_LAYERS) return; const start = value.layers.length; commit({ emblem: { ...value, layers: [...value.layers, ...clipboard.map(l => ({ ...l, x: l.x + 4, y: l.y + 4, locked: false }))] }, selection: clipboard.map((_, i) => start + i) }); },
    export: () => { const url = URL.createObjectURL(new Blob([JSON.stringify({ schema: 1, emblem: value }, null, 2)], { type: 'application/json' })), a = doc.createElement('a'); a.href = url; a.download = 'cod-city-emblem.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); },
  };

  on(host, 'click', e => {
    const t = e.target.closest('button'); if (!t || t.disabled || !host.contains(t)) return;
    if (t.dataset.ee) { actions[t.dataset.ee]?.(); return; }
    if (t.dataset.pick) { pick(Number(t.dataset.pick), multi || e.ctrlKey || e.metaKey || e.shiftKey); return; }
    if (t.dataset.toggle) { const i = Number(t.dataset.index); commit(setLayerProperty(value, [i], t.dataset.toggle, !value.layers[i][t.dataset.toggle])); return; }
    if (t.dataset.color) { commit(setLayerProperty(value, selection, 'color', t.dataset.color)); return; }
    if (t.dataset.category) { category = t.dataset.category; renderLibrary(); return; }
    if (t.dataset.addShape) { const ink = EMBLEM_SHAPE_LIBRARY[t.dataset.addShape]?.ink; commit(addLayer(value, { shape: t.dataset.addShape, color: ink || selected()[0]?.color || '#a4d8bd' })); return; }
    if (t.dataset.addAsset) { const a = images.find(i => i.id === t.dataset.addAsset); commit(addLayer(value, { asset: t.dataset.addAsset, tint: !!a?.mask, color: a?.mask ? '#a4d8bd' : '#ffffff' })); return; }
    if (t.dataset.side) { side = t.dataset.side; host.querySelectorAll('[data-side]').forEach(b => b.setAttribute('aria-pressed', b === t)); host.querySelectorAll('[data-side-panel]').forEach(p => p.hidden = p.dataset.sidePanel !== side); if (side === 'slots') renderSlots(); return; }
    if (t.dataset.slotSave) { writeEmblemSlot(storage, Number(t.dataset.slotSave), value); renderSlots(); return; }
    if (t.dataset.slotLoad) { const slot = readEmblemSlots(storage)[Number(t.dataset.slotLoad)]; if (slot) commit({ emblem: slot.emblem, selection: [] }); return; }
    if (t.dataset.slotClear) { writeEmblemSlot(storage, Number(t.dataset.slotClear), null); renderSlots(); }
  });
  // Sliders record one undo step per gesture, not per tick.
  let sliding = false;
  on(host, 'input', e => {
    const field = e.target.dataset?.field; if (!field) return;
    if (e.target.id === 'ee-background') return;
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'color' ? e.target.value : Number(e.target.value);
    if (!sliding) history.record(value); sliding = e.target.type === 'range';
    const result = setLayerProperty(value, selection, field, v); value = normalizeEmblem(result.emblem); onChange(value); renderStage(); renderTools();
    if (e.target.type !== 'range') { sliding = false; renderInspector(); renderLayers(); }
  });
  on(host, 'change', e => { if (e.target.type === 'range') { sliding = false; renderLayers(); } });
  on($('#ee-background'), 'input', e => { history.record(value); value = { ...value, background: e.target.value }; onChange(value); renderStage(); });
  on($('#ee-clear-art'), 'click', () => { const note = $('#ee-art-note'); if (note) delete note.dataset.hold; commit({ emblem: { ...value, art: '' }, selection }); });
  on($('#ee-art'), 'change', async e => {
    const file = e.target.files?.[0]; e.target.value = '';
    const note = $('#ee-art-note');
    if (!file) return;
    try {
      if (file.size > 48 * 1024) throw Error('That image is over 32 KB.');
      const art = emblemArtFromBytes(new Uint8Array(await file.arrayBuffer()));
      if (!art) throw Error('Use a PNG, JPEG, GIF, or WebP up to 256×256 and 32 KB.');
      if (note) { note.dataset.hold = '1'; note.textContent = 'Custom image added. Drawn layers stay on top.'; }
      commit({ emblem: { ...value, art }, selection });
    } catch (error) {
      if (note) { note.dataset.hold = '1'; note.textContent = error?.message || 'That image was rejected.'; }
    }
  });
  on($('#ee-import'), 'change', async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try { if (file.size > 256 * 1024) throw Error(); const data = JSON.parse(await file.text()); if (data.schema !== 1 || !Array.isArray(data.emblem?.layers)) throw Error(); commit({ emblem: data.emblem, selection: [] }); }
    catch { host.dispatchEvent(new CustomEvent('emblem-feedback', { bubbles: true, detail: 'Not an emblem file · JSON only, 256 KB max' })); }
  });

  // Canvas: drag to move, handles to scale/rotate. Pointer capture keeps a held
  // Wiimote A button tracking even when the pointer leaves the canvas.
  const stage = $('#ee-stage');
  const point = e => { const r = stage.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * 100, y: (e.clientY - r.top) / r.height * 100 }; };
  on(stage, 'pointerdown', e => {
    if (e.button > 0) return;
    const handle = e.target.closest?.('[data-handle]')?.dataset.handle, hit = e.target.closest?.('[data-emblem-layer]');
    if (!handle) {
      if (!hit) { if (!multi) { selection = []; render(); } return; }
      const index = Number(hit.dataset.emblemLayer), additive = multi || e.ctrlKey || e.metaKey || e.shiftKey;
      if (!selection.includes(index) || additive) pick(index, additive);
    }
    if (!selected().some(l => !l.locked)) return;
    const box = selectionBounds(value, selection), start = point(e);
    drag = { mode: handle ?? 'move', start, origin: box, base: value, recorded: false, angle: Math.atan2(start.y - box.y, start.x - box.x), dist: Math.hypot(start.x - box.x, start.y - box.y) || 1 };
    stage.setPointerCapture(e.pointerId); stage.focus({ preventScroll: true }); e.preventDefault();
  });
  on(stage, 'pointermove', e => {
    if (!drag) return;
    const p = point(e); let change;
    if (drag.mode === 'move') { let dx = p.x - drag.start.x, dy = p.y - drag.start.y; if (snapping) { dx = snap(drag.origin.x + dx, 2.5) - drag.origin.x; dy = snap(drag.origin.y + dy, 2.5) - drag.origin.y; } change = { dx, dy }; }
    if (drag.mode === 'scale') change = { scale: Math.max(.05, Math.hypot(p.x - drag.origin.x, p.y - drag.origin.y) / drag.dist) };
    if (drag.mode === 'rotate') { let r = (Math.atan2(p.y - drag.origin.y, p.x - drag.origin.x) - drag.angle) * 180 / Math.PI; if (snapping || e.shiftKey) r = snap(r, 15); change = { rotate: r }; }
    if (!drag.recorded) { history.record(drag.base); drag.recorded = true; }
    value = normalizeEmblem(transformLayers(drag.base, selection, change, drag.origin).emblem); onChange(value); renderStage();
  });
  const end = () => { if (!drag) return; const moved = drag.recorded; drag = null; if (moved) { renderLayers(); renderInspector(); renderTools(); } };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(stage, type, end);
  on(stage, 'wheel', e => { if (!selected().some(l => !l.locked)) return; e.preventDefault(); transform({ scale: e.deltaY < 0 ? 1.05 : 1 / 1.05 }); }, { passive: false });
  on(host, 'keydown', e => {
    if (e.target.matches('input')) return;
    const key = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    const run = name => { e.preventDefault(); actions[name](); };
    if (mod && key === 'z') return run(e.shiftKey ? 'redo' : 'undo');
    if (mod && key === 'y') return run('redo');
    if (mod && key === 'd') return run('duplicate');
    if (mod && key === 'c') return run('copy');
    if (mod && key === 'v') return run('paste');
    if (mod && key === 'g') return run(e.shiftKey ? 'unlink' : 'link');
    if (mod && key === 'a') { e.preventDefault(); selection = value.layers.map((_, i) => i); render(); return; }
    if (e.target !== stage) return;
    const step = e.shiftKey ? 5 : 1, nudge = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key];
    // With nothing editable selected, arrows fall through so the d-pad can leave the canvas.
    if (nudge && selected().some(l => !l.locked)) { e.preventDefault(); transform({ dx: nudge[0], dy: nudge[1] }); return; }
    if (key === 'delete' || key === 'backspace') return run('delete');
    if (key === '[' || key === 'q') return run('rotl');
    if (key === ']' || key === 'e') return run('rotr');
    if (key === '-' || key === '_') return run('smaller');
    if (key === '+' || key === '=') return run('bigger');
    if (key === 'h') return run('flipx');
    if (key === 'v') return run('flipy');
    if (key === 'pageup') return run('up');
    if (key === 'pagedown') return run('down');
    if (key === 'escape' && selection.length) { e.preventDefault(); e.stopPropagation(); selection = []; render(); }
  });

  render();
  return {
    get emblem() { return value; },
    setAssets(list) { images = Array.isArray(list) ? list : []; render(); },
    setEmblem(next) { history.record(value); value = normalizeEmblem(next); selection = []; render(); },
    dispose() { events.abort(); host.innerHTML = ''; },
  };
}

function ensureStyles(doc) {
  if (!doc || doc.querySelector('link[data-emblem-editor]')) return;
  const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./emblem-editor.css', import.meta.url).href; link.dataset.emblemEditor = '';
  doc.head.append(link);
}
