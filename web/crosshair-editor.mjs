// Crosshair settings: live preview, sliders, presets, and share codes.
import { paintCrosshair } from './game/crosshair-draw.mjs';
import {
  CROSSHAIR_PRESETS, WEAPON_CLASSES, builtinShape, builtinShapeIndex, encodeCrosshair, loadCrosshairState,
  normalizeStyle, planCrosshairImport, presetById, saveCrosshairState,
} from './game/crosshair-style.mjs';
import { publishStoredCrosshair } from './game/crosshair-sync.mjs';
import { KENNEY_CROSSHAIRS } from './ui/crosshairs/catalog.mjs';

const SLIDERS = [
  ['size', 'Length', 0, 20, 0.1],
  ['gap', 'Gap', -10, 20, 0.1],
  ['thickness', 'Thickness', 0.5, 6, 0.1],
  ['outlineThickness', 'Outline', 0.5, 3, 0.1],
  ['alpha', 'Alpha', 0, 1, 0.01],
  ['rotation', 'Rotation', 0, 359, 1],
  ['dotSize', 'Dot size', 0.5, 8, 0.1],
  ['circleRadius', 'Circle radius', 0, 40, 1],
  ['circleThickness', 'Circle thickness', 0.5, 8, 0.1],
  ['sniperWidth', 'Sniper scope width', 0, 5, 0.1],
  ['lenTop', 'Top length', 0, 30, 0.1],
  ['lenBottom', 'Bottom length', 0, 30, 0.1],
  ['lenLeft', 'Left length', 0, 30, 0.1],
  ['lenRight', 'Right length', 0, 30, 0.1],
  ['offTop', 'Top offset', -20, 30, 0.1],
  ['offBottom', 'Bottom offset', -20, 30, 0.1],
  ['offLeft', 'Left offset', -20, 30, 0.1],
  ['offRight', 'Right offset', -20, 30, 0.1],
];
const TOGGLES = [
  ['dot', 'Centre dot'],
  ['t', 'T-shape'],
  ['outline', 'Outline'],
  ['useAlpha', 'Use alpha'],
  ['gapWeapon', 'Per-class gap (cosmetic)'],
  ['recoil', 'Recoil kick (cosmetic)'],
  ['friendly', 'Friendly warning'],
  ['hideAds', 'Hide while aiming'],
  ['split', 'Independent lines'],
  ['circle', 'Circle'],
  ['rainbow', 'Rainbow'],
  ['pulse', 'Pulse'],
];
const STYLES = ['Static default', 'Static', 'Classic', 'Dynamic (cosmetic)', 'Built-in image'];
const DOTS = ['Square', 'Circle', 'Diamond', 'Plus'];

function publishable(state) {
  return encodeCrosshair(state.style, state.profiles) || '';
}

export function mountCrosshairEditor(host, storage, { onLegacy } = {}) {
  if (!host) return { setShape() {}, dispose() {} };
  const doc = host.ownerDocument;
  let state = loadCrosshairState(storage);
  let editing = 'base';
  let theme = 'dark';
  let legacy = state.style.style === 4 ? builtinShape(state.style.shape).id : 'classic';
  let frame = 0;
  host.classList.add('xh-editor');
  host.innerHTML = `<div class="xh-preview"><canvas data-xh-preview width="280" height="160" aria-label="Crosshair preview"></canvas><button type="button" data-xh-theme>Dark background</button></div>
    <p class="xh-note">Dynamic movement, recoil and the per-class gap only nudge the drawing. Shots still land in the centre. Hip fire is unchanged.</p>
    <div class="xh-presets" role="group" aria-label="Presets">${CROSSHAIR_PRESETS.map(preset => `<button type="button" data-preset="${preset.id}">${preset.name}</button>`).join('')}</div>
    <label>Style<select data-xh="style">${STYLES.map((name, i) => `<option value="${i}">${name}</option>`).join('')}</select></label>
    <label>Colour preset<select data-xh="color"><option value="0">Red</option><option value="1">Green</option><option value="2">Yellow</option><option value="3">Blue</option><option value="4">Cyan</option><option value="5">Custom</option></select></label>
    <label>Custom colour<input type="color" data-xh-color value="#f5f0e4"></label>
    <label>Dot shape<select data-xh="dotShape">${DOTS.map((name, i) => `<option value="${i}">${name}</option>`).join('')}</select></label>
    <label>On hit<select data-xh="hit"><option value="0">Off</option><option value="1">Flash</option><option value="2">Expand</option></select></label>
    <label>On kill<select data-xh="kill"><option value="0">Off</option><option value="1">Flash</option><option value="2">Expand</option></select></label>
    <label>Hit colour<input type="color" data-xh-hit value="#ff4040"></label>
    <div class="xh-sliders">${SLIDERS.map(([key, label, min, max, step]) => `<label>${label}<input type="range" data-slider="${key}" min="${min}" max="${max}" step="${step}"><output data-out="${key}"></output></label>`).join('')}</div>
    <div class="xh-toggles">${TOGGLES.map(([key, label]) => `<label><input type="checkbox" data-toggle="${key}">${label}</label>`).join('')}</div>
    <label>Weapon profile<select data-xh-profile><option value="base">Base (every gun)</option>${WEAPON_CLASSES.map(name => `<option value="${name}">${name}</option>`).join('')}</select></label>
    <p class="xh-note" data-xh-profile-note></p>
    <button type="button" data-xh-clear-profile>Use the base crosshair for this class</button>
    <fieldset class="xh-shapes"><legend>Built-in shapes</legend><div class="xh-shape-grid"><button type="button" data-shape="classic" aria-label="Classic bars">+</button>${KENNEY_CROSSHAIRS.map(item => `<button type="button" data-shape="${item.id}" aria-label="${item.name}"><img src="${item.route}" alt=""></button>`).join('')}</div></fieldset>
    <label>Share code<textarea data-xh-code rows="2" spellcheck="false" placeholder="CX1-… or cl_crosshairsize 2; cl_crosshairgap -1"></textarea></label>
    <div class="xh-actions"><button type="button" data-xh-import>Import</button><button type="button" data-xh-export>Export</button><button type="button" data-xh-clipboard>Copy code</button></div>
    <p class="xh-note" data-xh-status role="status"></p>`;
  const canvas = host.querySelector('[data-xh-preview]');
  const status = host.querySelector('[data-xh-status]');
  const codeBox = host.querySelector('[data-xh-code]');
  const note = host.querySelector('[data-xh-profile-note]');
  const view = () => editing === 'base' ? state.style : (state.profiles[editing] || state.style);
  function paint(now = 0) {
    const look = view();
    paintCrosshair(canvas, look, { width: 280, height: 160, background: theme, now, crisp: false, weaponClass: editing === 'base' ? '' : editing });
    const moving = look.rainbow === 1 || look.pulse === 1;
    if (moving && !frame) frame = doc.defaultView?.requestAnimationFrame(t => { frame = 0; paint(t); }) || 0;
    if (!moving && frame) { doc.defaultView?.cancelAnimationFrame(frame); frame = 0; }
  }
  function persist() {
    state.style = normalizeStyle(state.style);
    saveCrosshairState(storage, state.style, state.profiles, loadCrosshairState(storage).undo);
    publishStoredCrosshair(storage);
    const id = state.style.style === 4 ? builtinShape(state.style.shape).id : 'classic';
    if (id !== legacy) { legacy = id; onLegacy?.(id); }
    sync();
  }
  function write(key, value) {
    if (editing !== 'base' && !state.profiles[editing]) state.profiles[editing] = { ...state.style };
    const obj = editing === 'base' ? state.style : state.profiles[editing];
    obj[key] = value;
    const next = normalizeStyle(obj);
    if (editing === 'base') state.style = next;
    else state.profiles[editing] = next;
    persist();
  }
  function sync() {
    const look = view();
    host.querySelectorAll('[data-slider]').forEach(input => { input.value = look[input.dataset.slider]; const out = host.querySelector(`[data-out="${input.dataset.slider}"]`); if (out) out.textContent = input.value; });
    host.querySelectorAll('[data-toggle]').forEach(input => { input.checked = look[input.dataset.toggle] === 1; });
    host.querySelectorAll('[data-xh]').forEach(input => { input.value = String(look[input.dataset.xh]); });
    const hex = n => Math.round(n).toString(16).padStart(2, '0');
    host.querySelector('[data-xh-color]').value = `#${hex(look.r)}${hex(look.g)}${hex(look.b)}`;
    host.querySelector('[data-xh-hit]').value = `#${hex(look.hitR)}${hex(look.hitG)}${hex(look.hitB)}`;
    host.querySelector('[data-xh-theme]').textContent = theme === 'dark' ? 'Light background' : 'Dark background';
    const code = publishable(state);
    if (doc.activeElement !== codeBox) codeBox.value = code;
    note.textContent = editing === 'base' ? 'This look is used for every weapon without its own profile.' : (state.profiles[editing] ? `Saved profile for ${editing}.` : `${editing} still uses the base crosshair.`);
    host.querySelectorAll('[data-shape]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.shape === (state.style.style === 4 ? builtinShape(state.style.shape).id : 'classic'))));
    host.querySelectorAll('[data-preset]').forEach(button => button.setAttribute('aria-pressed', 'false'));
    paint();
  }
  host.addEventListener('input', event => {
    const slider = event.target.dataset?.slider;
    const toggle = event.target.dataset?.toggle;
    const select = event.target.dataset?.xh;
    if (slider) write(slider, Number(event.target.value));
    else if (toggle) write(toggle, event.target.checked ? 1 : 0);
    else if (select) write(select, Number(event.target.value));
    else if (event.target.matches('[data-xh-color]')) {
      const hex = event.target.value;
      write('color', 5);
      state.style = editing === 'base' ? state.style : state.style;
      const obj = editing === 'base' ? state.style : state.profiles[editing];
      if (!obj) return;
      obj.r = parseInt(hex.slice(1, 3), 16); obj.g = parseInt(hex.slice(3, 5), 16); obj.b = parseInt(hex.slice(5, 7), 16); obj.color = 5;
      if (editing === 'base') state.style = normalizeStyle(obj); else state.profiles[editing] = normalizeStyle(obj);
      persist();
    } else if (event.target.matches('[data-xh-hit]')) {
      const hex = event.target.value;
      const obj = editing === 'base' ? state.style : (state.profiles[editing] || (state.profiles[editing] = { ...state.style }));
      obj.hitR = parseInt(hex.slice(1, 3), 16); obj.hitG = parseInt(hex.slice(3, 5), 16); obj.hitB = parseInt(hex.slice(5, 7), 16);
      if (editing === 'base') state.style = normalizeStyle(obj); else state.profiles[editing] = normalizeStyle(obj);
      persist();
    }
  });
  host.querySelector('[data-xh-profile]').addEventListener('change', event => { editing = event.target.value; sync(); });
  host.querySelector('[data-xh-clear-profile]').addEventListener('click', () => {
    if (editing === 'base') { status.textContent = 'The base crosshair is the fallback. Pick a weapon class to clear its profile.'; return; }
    state.profiles[editing] = null; persist(); status.textContent = `${editing} uses the base crosshair.`;
  });
  host.querySelector('[data-xh-theme]').addEventListener('click', () => { theme = theme === 'dark' ? 'light' : 'dark'; sync(); });
  host.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => {
    const preset = presetById(button.dataset.preset);
    if (editing === 'base') state.style = { ...preset.style };
    else state.profiles[editing] = { ...preset.style };
    persist(); status.textContent = `${preset.name} applied.`;
  }));
  host.querySelectorAll('[data-shape]').forEach(button => button.addEventListener('click', () => setShape(button.dataset.shape)));
  host.querySelector('[data-xh-export]').addEventListener('click', () => { codeBox.value = publishable(state); status.textContent = codeBox.value ? 'Share code ready.' : 'That crosshair is too large to share. Clear a weapon profile and try again.'; });
  host.querySelector('[data-xh-import]').addEventListener('click', () => {
    const current = loadCrosshairState(storage);
    const plan = planCrosshairImport(current.style, current.profiles, codeBox.value);
    if (!plan) { status.textContent = 'Paste a CX1- code or a list of cl_crosshair commands.'; return; }
    state = { style: plan.style, profiles: plan.profiles, undo: plan.undo };
    saveCrosshairState(storage, state.style, state.profiles, plan.undo);
    publishStoredCrosshair(storage, { immediate: true });
    legacy = state.style.style === 4 ? builtinShape(state.style.shape).id : 'classic';
    onLegacy?.(legacy);
    sync(); status.textContent = 'Imported. The previous crosshair is kept for crosshair_undo.';
  });
  host.querySelector('[data-xh-clipboard]').addEventListener('click', async () => {
    const code = publishable(state);
    if (!code) { status.textContent = 'Nothing to copy yet.'; return; }
    try { await doc.defaultView?.navigator?.clipboard?.writeText(code); status.textContent = 'Copied the share code.'; }
    catch { codeBox.focus(); codeBox.select(); status.textContent = 'Select the code and copy it.'; }
  });
  function setShape(id) {
    const index = builtinShapeIndex(id);
    if (editing !== 'base' && !state.profiles[editing]) state.profiles[editing] = { ...state.style };
    const obj = editing === 'base' ? state.style : state.profiles[editing];
    obj.shape = index;
    obj.style = index ? 4 : 0;
    if (!index && editing === 'base') state.style = { ...presetById('default').style };
    else if (editing === 'base') state.style = normalizeStyle(obj);
    else state.profiles[editing] = normalizeStyle(obj);
    persist();
    status.textContent = index ? `${builtinShape(index).name} selected.` : 'Classic bars selected.';
  }
  sync();
  return { setShape, dispose() { if (frame) doc.defaultView?.cancelAnimationFrame(frame); host.replaceChildren(); } };
}

export { publishable as publishableCode };
