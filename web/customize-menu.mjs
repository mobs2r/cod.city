import { cityWordmark } from './brand.mjs';
import { readCustomization, saveCustomization, normalizeCustomization, emblemSVG } from './customization.mjs';
import { loadCustomizationCatalog, finishAvailable } from './customization-preview.mjs';
import { sharedArmory } from './game/armory-catalog.mjs';
import { camoUnlocked } from './game/progression.mjs';
import { readProfile } from './profile.mjs';
import { accountRequest } from './illicit-account.mjs';
import { CAPE_COLORS } from './loadout-cape.mjs';
import { GLOVE_STYLES } from './player-gloves.mjs';
import { BACKPACK_CHARMS } from './player-backpack.mjs';
import { HEAD_COSMETICS } from './cosmetics/heads/catalog.mjs';
import { KAYKIT_SKINS } from './cosmetics/kaykit/catalog.mjs';
import { CROSSHAIRS, applyCrosshair, crosshairById } from './crosshairs.mjs';
import { OPERATOR_EMOTES } from './operator-emotes.mjs';
import { readEmoteWheel, saveEmoteWheel } from './game/emote-wheel.mjs';
import { mountEmblemEditor } from './emblem/emblem-editor.mjs';
import { mountCustomizeScene } from './customize-scene.mjs';
import { stageCaption } from './customize-favorites.mjs';
import { customizeSections, composeCustomizeSections, detectCustomizePlugins, pluginOwns, SKIN_TONE_PRESETS } from './customize-sections.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const CAPE_LABELS = { none: 'No cape', crimson: 'Crimson', midnight: 'Midnight', neon: 'Neon', money: 'Money', gilded: 'Gilded', 'lava-lamp': 'Lava lamp', ectoplasm: 'Ectoplasm', 'black-budget': 'Black budget', 'developer-spectrum': 'Spectrum' };
const COLOR_SWATCHES = ['#3d6ea5', '#a84b3a', '#d7c27a', '#7d9a72', '#c46b4a', '#8ea4b8', '#202820'];

function cvarText(storage, name) {
  try {
    const saved = JSON.parse(storage?.getItem('cod.city.cvars.v1') ?? 'null');
    const bag = saved?.cvars && typeof saved.cvars === 'object' ? saved.cvars : saved;
    return typeof bag?.[name] === 'string' ? bag[name] : '';
  } catch { return ''; }
}

function writeLookCvar(storage, name, text) {
  if (!storage?.getItem || !storage?.setItem) return;
  try {
    const raw = storage.getItem('cod.city.cvars.v1');
    let saved = {};
    try { saved = raw ? JSON.parse(raw) : {}; } catch { saved = {}; }
    const bag = saved?.cvars && typeof saved.cvars === 'object' ? { ...saved.cvars } : {};
    bag[name] = text;
    const aliases = saved?.aliases && typeof saved.aliases === 'object' ? saved.aliases : {};
    storage.setItem('cod.city.cvars.v1', JSON.stringify({ cvars: bag, aliases }));
  } catch { /* The customize blob still holds the choice. */ }
}

function patchCustomization(current, partial = {}) {
  return normalizeCustomization({
    ...current, ...partial,
    cape: partial.cape ? { ...current.cape, ...partial.cape } : current.cape,
    playercard: partial.playercard ? { ...current.playercard, ...partial.playercard } : current.playercard,
    accessoryColors: partial.accessoryColors ? { ...current.accessoryColors, ...partial.accessoryColors } : current.accessoryColors,
    weaponSkins: partial.weaponSkins ? { ...current.weaponSkins, ...partial.weaponSkins } : current.weaponSkins,
  });
}

export function mountCustomizationMenu(parent, storage, onClose = () => {}, { profile = null, maps = [] } = {}) {
  const doc = parent.ownerDocument;
  const events = new AbortController();
  let disposed = false, catalog = null, plugins = {}, locker = null, shownWeapon = null, weaponTouched = false;
  let value = readCustomization(storage);
  let category = 'character';
  let panelAbort = null;
  parent.innerHTML = `<div class="customize-menu">
    <header class="customize-head"><div class="customize-brand">${cityWordmark()}</div><div><h1>CUSTOMiZE</h1><p class="customize-stage-caption" role="status"></p></div></header>
    <div class="customize-stage"><canvas class="customize-view"></canvas><div class="customize-crosshair" aria-hidden="true"><canvas class="customize-crosshair-draw" width="96" height="96"></canvas><img class="customize-crosshair-image" alt="" hidden></div></div>
    <nav class="customize-cats" aria-label="Customize categories"></nav>
    <div class="customize-panel"></div>
    <footer class="customize-foot"><button type="button" class="city-button" data-customize-back data-back data-sfx="back">Back</button><p>Drag the preview to orbit. Scroll to zoom. Arrows orbit when the preview is focused. A gamepad or Wii pointer uses the same focus.</p></footer>
  </div>`;
  const root = parent.querySelector('.customize-menu');
  const caption = parent.querySelector('.customize-stage-caption');
  const cats = parent.querySelector('.customize-cats');
  const panel = parent.querySelector('.customize-panel');
  const view = parent.querySelector('.customize-view');
  const scene = mountCustomizeScene(view, { storage, profile, maps, appearance: value, mode: 'menu', onCaption: text => { if (!disposed) caption.textContent = text; } });
  scene.ready.then(stage => {
    if (disposed || weaponTouched) return;
    if (stage?.weapon?.id) shownWeapon = stage.weapon.id;
    const select = panel.querySelector('[data-field="weapon"]');
    if (select && shownWeapon) select.value = shownWeapon;
    if (stage) caption.textContent = stageCaption(stage);
  });

  function heldWeapon() { return shownWeapon || scene.stage?.weapon?.id || value.weapon; }
  function pushLook() { scene.setLook({ appearance: value, weaponId: heldWeapon() }); }
  function save(partial) {
    value = patchCustomization(value, partial);
    try { value = saveCustomization(storage, value); } catch { /* This session keeps the change in memory. */ }
    if (Object.hasOwn(partial, 'playerColor') && plugins.playerColor?.writeStoredPlayerColor) plugins.playerColor.writeStoredPlayerColor(storage, value.playerColor);
    if (Object.hasOwn(partial, 'skinTone') && plugins.skinTone) writeLookCvar(storage, 'cl_skintone', value.skinTone || '');
    if (Object.hasOwn(partial, 'head') && plugins.skinTone) writeLookCvar(storage, 'cl_head', value.head || 'outfit');
    if (partial.crosshair) { try { applyCrosshair(doc, storage); } catch { /* The preview still shows the choice. */ } }
    pushLook();
    paintCrosshair();
  }

  function paintCrosshair() {
    const draw = parent.querySelector('.customize-crosshair-draw');
    const image = parent.querySelector('.customize-crosshair-image');
    const paint = plugins.crosshairDraw?.paintCrosshair;
    const load = plugins.crosshairStyle?.loadCrosshairState;
    if (paint && load) {
      try {
        const state = load(storage);
        paint(draw, state.style, { profiles: state.profiles, width: 96, height: 96, crisp: true });
        image.hidden = true;
        draw.hidden = false;
        return;
      } catch { /* Fall through to the saved classic or image crosshair. */ }
    }
    const choice = crosshairById(value.crosshair);
    if (choice.route) { image.src = choice.route; image.hidden = false; draw.hidden = true; return; }
    image.hidden = true;
    draw.hidden = false;
    const ctx = draw.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 96, 96);
    ctx.strokeStyle = '#f4fff4';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(48, 30); ctx.lineTo(48, 42); ctx.moveTo(48, 54); ctx.lineTo(48, 66);
    ctx.moveTo(30, 48); ctx.lineTo(42, 48); ctx.moveTo(54, 48); ctx.lineTo(66, 48);
    ctx.stroke();
  }

  function buttons(group, items, selected) {
    return `<div class="customize-choices">${items.map(item => `<button type="button" data-group="${escape(group)}" data-id="${escape(item.id)}" aria-pressed="${item.id === selected}" ${item.disabled ? 'disabled' : ''}>${item.swatch ? `<i class="customize-swatch" style="background:${escape(item.swatch)}"></i>` : ''}<span>${escape(item.name)}</span></button>`).join('')}</div>`;
  }

  function waiting() { return '<p class="customize-wait" data-waiting>Loading your locker…</p>'; }

  function operativeHeads() {
    const bodies = (catalog?.players ?? []).filter(entry => entry.id === 'c_usa_cia_mp_body_standard' || entry.id === 'c_rus_spet_mp_body_standard');
    const extra = (catalog?.heads ?? []).filter(entry => entry.kind !== 'hat' && entry.kind !== 'hair');
    return [...bodies, ...extra];
  }
  function hats() {
    const fromCatalog = (catalog?.heads ?? []).filter(entry => entry.kind === 'hat' || entry.kind === 'hair');
    const known = new Set(fromCatalog.map(entry => entry.id));
    return [...fromCatalog, ...HEAD_COSMETICS.filter(entry => !known.has(entry.id))];
  }

  const builtins = [
    { id: 'character', title: 'Character', order: 10, mount: mountCharacter },
    { id: 'outfit', title: 'Outfit', order: 20, mount: mountOutfit },
    { id: 'weapon', title: 'Weapon', order: 30, mount: mountWeapon },
    { id: 'emotes', title: 'Emotes', order: 40, mount: mountEmotes },
    { id: 'crosshair', title: 'Crosshair', order: 50, mount: mountCrosshair },
    { id: 'card', title: 'Calling card', order: 60, mount: mountCard },
  ];

  function sections() { return composeCustomizeSections(builtins, plugins); }

  function renderCats() {
    const list = sections();
    if (!list.some(section => section.id === category)) category = list[0]?.id || 'character';
    cats.innerHTML = list.map(section => `<button type="button" data-customize-category="${escape(section.id)}" aria-pressed="${section.id === category}">${escape(section.title)}</button>`).join('');
  }

  function renderPanel() {
    panelAbort?.abort();
    panelAbort = new AbortController();
    const section = sections().find(item => item.id === category) || sections()[0];
    panel.innerHTML = '';
    if (!section) return;
    const builtin = builtins.find(item => item.id === section.id && item.mount === section.mount);
    const host = builtin ? panel : panel.appendChild(Object.assign(doc.createElement('div'), { className: 'customize-scroll' }));
    const dispose = section.mount(host, api);
    if (typeof dispose === 'function') panelAbort.signal.addEventListener('abort', dispose, { once: true });
  }

  const api = {
    storage, get signal() { return panelAbort?.signal; },
    get catalog() { return catalog; }, get plugins() { return plugins; },
    get appearance() { return value; }, get stage() { return scene.stage; }, scene,
    update(partial) { save(partial); },
    playEmote(id) { scene.playEmote(id); },
    setCategory(id) { if (!sections().some(section => section.id === id)) return; category = id; renderCats(); renderPanel(); cats.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true }); },
  };

  function mountCharacter(host) {
    if (!catalog) { host.innerHTML = waiting(); return; }
    const heads = operativeHeads();
    const tonePresets = plugins.skinTone?.SKIN_PRESETS?.length ? [{ id: '', name: 'Original', color: '#ffffff' }, ...plugins.skinTone.SKIN_PRESETS.map(item => ({ id: item.hex, name: item.name, color: item.hex }))] : SKIN_TONE_PRESETS;
    const tone = plugins.skinTone && pluginOwns(plugins, 'skinTone') ? '' : `<fieldset><legend>Skin tone</legend><div class="customize-choices">${tonePresets.map(item => `<button type="button" data-group="skin" data-id="${escape(item.id)}" aria-pressed="${(value.skinTone || '') === item.id}"><i class="customize-swatch" style="background:${escape(item.color)}"></i><span>${escape(item.name)}</span></button>`).join('')}</div></fieldset>`;
    const colorOwned = plugins.playerColor && pluginOwns(plugins, 'playerColor');
    const color = colorOwned ? '' : `<fieldset><legend>Player colour</legend><div class="customize-choices"><button type="button" data-group="player-color" data-id="" aria-pressed="${!value.playerColor}">Original</button>${COLOR_SWATCHES.map(hex => `<button type="button" data-group="player-color" data-id="${hex}" aria-pressed="${value.playerColor === hex}" aria-label="${hex}"><i class="customize-swatch" style="background:${hex}"></i></button>`).join('')}<label class="customize-custom-color">Custom<input type="color" data-field="player-color" value="${value.playerColor || '#d7c27a'}" aria-label="Custom player colour"></label></div></fieldset>`;
    const eyes = /^c_ger_zombie_head[1-4]$/.test(value.head) ? `<label>Zombie eye glow<input type="color" data-field="eyes" value="${escape(value.zombieEyeColor)}"></label>` : '';
    host.innerHTML = `<div class="customize-scroll"><label>Head<select data-field="head"><option value="outfit">CIA operative</option>${heads.map(head => `<option value="${escape(head.id)}">${escape(head.name)}</option>`).join('')}</select></label>${eyes}${tone}${color}</div>`;
    const head = host.querySelector('[data-field="head"]');
    if (head && [...head.options].some(option => option.value === value.head)) head.value = value.head;
  }

  function mountOutfit(host) {
    const capes = [{ id: 'none', name: CAPE_LABELS.none }, ...Object.keys(CAPE_COLORS).map(id => ({ id, name: CAPE_LABELS[id] || id }))];
    const owned = (locker?.items ?? []).filter(item => item.slot === 'cape' && item.game_id && !capes.some(cape => cape.id === item.game_id));
    const uniforms = [{ id: 'default', name: 'CIA operative' }, ...KAYKIT_SKINS.map(item => ({ id: item.id, name: item.name }))];
    const gloves = [{ id: 'outfit', name: 'CIA gloves' }, ...GLOVE_STYLES.filter(item => !catalog || catalog.players?.some(player => player.id === item.id)).map(item => ({ id: item.id, name: item.name }))];
    const charms = [{ id: 'none', name: 'No charm' }, ...BACKPACK_CHARMS.map(item => ({ id: item.id, name: item.name }))];
    host.innerHTML = `<div class="customize-scroll"><fieldset><legend>Uniform</legend>${buttons('uniform', uniforms, value.operatorSkin)}</fieldset><fieldset><legend>Gloves</legend>${buttons('gloves', gloves, value.gloves)}</fieldset><fieldset><legend>Hat</legend>${buttons('hat', [{ id: 'outfit', name: 'No hat' }, ...hats().map(item => ({ id: item.id, name: item.name }))], value.head)}</fieldset><fieldset><legend>Cape</legend>${buttons('cape', [...capes, ...owned.map(item => ({ id: item.game_id, name: item.name }))], value.cape.style)}</fieldset><fieldset><legend>Charm</legend>${buttons('charm', charms, value.charm)}</fieldset></div>`;
  }

  function mountWeapon(host) {
    if (!catalog) { host.innerHTML = waiting(); return; }
    const armory = sharedArmory(catalog.weapons ?? []);
    const gun = heldWeapon();
    const entry = catalog.weapons?.find(item => item.id === gun);
    const finishes = [{ id: 'standard', name: 'Standard' }, ...(catalog.finishes ?? []).filter(item => item.id !== 'standard' && finishAvailable(entry, item))];
    const profileNow = readProfile(storage);
    const options = armory.map(item => `<option value="${escape(item.entry.id)}">${escape(item.name)}</option>`).join('');
    host.innerHTML = `<div class="customize-scroll"><label>Weapon<select data-field="weapon">${options}</select></label><fieldset><legend>Camo</legend><div class="customize-choices">${finishes.map(item => { const open = camoUnlocked(profileNow, gun, item.id); return `<button type="button" data-group="finish" data-id="${escape(item.id)}" aria-pressed="${(value.weaponSkins[gun] ?? 'standard') === item.id}" ${open ? '' : 'disabled'}><span>${escape(item.name || item.id)}</span></button>`; }).join('')}</div></fieldset><button type="button" data-group="goto" data-id="card">Edit emblem</button><div class="customize-emblem-preview">${emblemSVG(value, catalog.images ?? [], 'weapon-card')}</div></div>`;
    const select = host.querySelector('[data-field="weapon"]');
    if (select && [...select.options].some(option => option.value === gun)) select.value = gun;
  }

  function mountEmotes(host) {
    const wheel = readEmoteWheel(storage);
    const options = OPERATOR_EMOTES.map(item => `<option value="${escape(item.id)}">${escape(item.name)}</option>`).join('');
    host.innerHTML = `<div class="customize-scroll"><div class="customize-choices">${OPERATOR_EMOTES.map(item => `<button type="button" data-group="emote" data-id="${escape(item.id)}">${escape(item.name)}</button>`).join('')}</div><fieldset><legend>Emote wheel</legend>${wheel.map((id, index) => `<label>Slot ${index + 1}<select data-field="wheel" data-slot="${index}">${options}</select></label>`).join('')}</fieldset></div>`;
    host.querySelectorAll('[data-field="wheel"]').forEach(select => { select.value = wheel[Number(select.dataset.slot)] || select.value; });
  }

  function mountCrosshair(host) {
    const editor = plugins.crosshairEditor?.mountCrosshairEditor;
    if (typeof editor === 'function') {
      host.innerHTML = '<div class="customize-scroll customize-crosshair-editor"></div>';
      try {
        editor(host.querySelector('.customize-crosshair-editor'), storage, { onLegacy: id => save({ crosshair: id }) });
      } catch { host.innerHTML = legacyCrosshairs(); }
      return;
    }
    host.innerHTML = legacyCrosshairs();
  }

  function legacyCrosshairs() {
    return `<div class="customize-scroll"><div class="customize-choices customize-crosshair-grid">${CROSSHAIRS.map(item => `<button type="button" data-group="crosshair" data-id="${escape(item.id)}" aria-pressed="${value.crosshair === item.id}" aria-label="${escape(item.name)}">${item.route ? `<img src="${escape(item.route)}" alt="">` : '<span>+</span>'}</button>`).join('')}</div></div>`;
  }

  let cardLimit = 24;
  function mountCard(host) {
    if (!catalog) { host.innerHTML = waiting(); return; }
    const cards = (catalog.images ?? []).filter(item => item.kind === 'playercard');
    const shown = cards.slice(0, cardLimit);
    host.innerHTML = `<div class="customize-scroll"><div class="customize-card-fields"><label>Display name<input data-field="card-name" maxlength="24" value="${escape(value.playercard.name)}" autocomplete="off"></label><label>Clan tag<input data-field="card-clan" maxlength="4" value="${escape(value.playercard.clan)}" autocomplete="off"></label></div><div class="customize-choices">${shown.map(item => `<button type="button" data-group="card" data-id="${escape(item.id)}" aria-pressed="${value.playercard.background === item.id}"><img src="${escape(item.route)}" alt=""><span>${escape(item.name || item.id)}</span></button>`).join('')}${cards.length > cardLimit ? '<button type="button" data-group="more-cards" data-id="more">More…</button>' : ''}</div><div class="customize-emblem-host"></div></div>`;
    const emblemHost = host.querySelector('.customize-emblem-host');
    try {
      mountEmblemEditor(emblemHost, { emblem: value.emblem, assets: catalog.images ?? [], storage, signal: panelAbort.signal, onChange: emblem => save({ emblem }) });
    } catch { emblemHost.textContent = 'Emblem editor unavailable.'; }
  }

  function choose(group, id) {
    if (group === 'skin') save({ skinTone: id || null });
    else if (group === 'player-color') save({ playerColor: id || null });
    else if (group === 'uniform') save({ operatorSkin: id });
    else if (group === 'gloves') save({ gloves: id });
    else if (group === 'hat') save({ head: id });
    else if (group === 'cape') { save({ cape: { style: id } }); void equipCape(id); }
    else if (group === 'charm') save({ charm: id });
    else if (group === 'finish') {
      weaponTouched = true;
      shownWeapon = heldWeapon();
      save({ weapon: shownWeapon, skin: id, weaponSkins: { [shownWeapon]: id } });
    } else if (group === 'emote') scene.playEmote(id);
    else if (group === 'crosshair') save({ crosshair: id });
    else if (group === 'card') save({ playercard: { background: id } });
    else if (group === 'more-cards') { cardLimit += 24; renderPanel(); return; }
    else if (group === 'goto') { api.setCategory(id); return; }
    panel.querySelectorAll('[data-group]').forEach(button => {
      if (button.dataset.group === group) button.setAttribute('aria-pressed', String(button.dataset.id === String(id)));
    });
  }

  async function equipCape(id) {
    const item = locker?.items?.find(entry => entry.slot === 'cape' && entry.game_id === id);
    if (!locker || (id !== 'none' && !item)) return;
    try {
      const data = await accountRequest('equip', { slot: 'cape', instance_id: id === 'none' ? null : item.instance_id });
      if (disposed || !data?.locker) return;
      locker = data.locker;
    } catch { /* The local cape still shows on the preview. */ }
  }

  cats.addEventListener('click', event => {
    const button = event.target.closest('[data-customize-category]');
    if (!button) return;
    category = button.dataset.customizeCategory;
    renderCats();
    renderPanel();
  }, { signal: events.signal });
  panel.addEventListener('click', event => {
    const button = event.target.closest('button[data-group]');
    if (!button || button.disabled) return;
    choose(button.dataset.group, button.dataset.id);
  }, { signal: events.signal });
  panel.addEventListener('change', event => {
    const field = event.target.dataset.field;
    if (field === 'head') save({ head: event.target.value });
    else if (field === 'weapon') {
      weaponTouched = true;
      shownWeapon = event.target.value;
      const skin = value.weaponSkins[shownWeapon] ?? 'standard';
      save({ weapon: shownWeapon, skin });
      renderPanel();
    } else if (field === 'wheel') {
      const next = [...panel.querySelectorAll('[data-field="wheel"]')].map(select => select.value);
      saveEmoteWheel(storage, next);
    }
  }, { signal: events.signal });
  panel.addEventListener('input', event => {
    const field = event.target.dataset.field;
    if (field === 'player-color') save({ playerColor: event.target.value });
    else if (field === 'eyes') save({ zombieEyeColor: event.target.value });
    else if (field === 'card-name') save({ playercard: { name: event.target.value } });
    else if (field === 'card-clan') save({ playercard: { clan: event.target.value } });
    if (field === 'player-color') panel.querySelectorAll('[data-group="player-color"]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.id === event.target.value)));
  }, { signal: events.signal });
  parent.querySelector('[data-customize-back]').addEventListener('click', () => onClose(), { signal: events.signal });

  renderCats();
  renderPanel();
  paintCrosshair();
  cats.querySelector('button')?.focus({ preventScroll: true });

  detectCustomizePlugins().then(found => {
    if (disposed) return;
    plugins = found;
    scene.setPlugins(found);
    const stored = found.playerColor?.readStoredPlayerColor?.(storage);
    if (stored && !value.playerColor) value = patchCustomization(value, { playerColor: stored });
    const tone = found.skinTone?.skinToneHex?.(cvarText(storage, 'cl_skintone'));
    if (tone && !value.skinTone) value = patchCustomization(value, { skinTone: tone });
    const head = cvarText(storage, 'cl_head');
    if (found.skinTone && head && head !== 'outfit') value = patchCustomization(value, { head });
    pushLook();
    renderCats();
    renderPanel();
    paintCrosshair();
  }).catch(() => {});
  loadCustomizationCatalog().then(next => {
    if (disposed) return;
    catalog = next;
    if (panel.querySelector('[data-waiting]')) renderPanel();
  }).catch(() => { if (!disposed && panel.querySelector('[data-waiting]')) panel.querySelector('[data-waiting]').textContent = 'Could not load the locker.'; });
  fetch('/api/account', { credentials: 'same-origin', cache: 'no-store', signal: events.signal }).then(response => response.ok ? response.json() : null).then(data => {
    if (disposed || !data?.locker) return;
    locker = data.locker;
    if (category === 'outfit') renderPanel();
  }).catch(() => {});
  const clock = { seen: 0 };
  const timer = setInterval(() => {
    const revision = plugins.crosshairStyle?.crosshairRevision?.();
    if (revision == null || revision === clock.seen) return;
    clock.seen = revision;
    paintCrosshair();
  }, 400);

  return function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(timer);
    panelAbort?.abort();
    events.abort();
    scene.dispose();
  };
}
