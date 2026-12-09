// Hold-to-open match menu. +menu / -menu is the console action (Greywater binds
// that name). Items are presentation and the same gated console commands.
import { OPERATOR_EMOTES } from '../operator-emotes.mjs';
import { emoteWheelPages, wheelSlotFromAngle } from './emote-wheel.mjs';
import { cheatsOpen, viewAllowed } from './console-commands.mjs';
import { requestMatchAdmin } from './match-admin-client.mjs';

const CLIP_NAMES = ['off', 'filled', 'wire'];

export function menuKeyLabel(code) {
  const text = String(code || 'KeyM');
  if (/^Key[A-Z]$/.test(text)) return text.slice(3);
  if (/^Digit[0-9]$/.test(text)) return text.slice(5);
  return text;
}

function emoteName(id) {
  return OPERATOR_EMOTES.find(emote => emote.id === id)?.name || id;
}

function cleanName(player) {
  return String(player?.name || player?.id || 'player').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 32) || 'player';
}

export function contextMenuModel({ values = {}, gate = {}, players = [], thirdPerson = false, viewAllowed = true, slots, page = 0, keyLabel = 'M' } = {}) {
  const gateSafe = { publicMatch: !!gate.publicMatch, admin: !!gate.admin, host: gate.host !== false };
export function contextMenuModel({ values = {}, gate = {}, players = [], thirdPerson = false, slots, page = 0, keyLabel = 'M' } = {}) {
  const gateSafe = { publicMatch: !!gate.publicMatch, admin: !!gate.admin, host: gate.host !== false, ranked: !!gate.ranked, thirdPersonAllowed: gate.thirdPersonAllowed === true };
  const cheats = cheatsOpen(gateSafe, values);
  const view = viewAllowed(gateSafe, values);
  const canSwitch = !(gateSafe.publicMatch && !gateSafe.admin);
  const pages = emoteWheelPages(slots);
  const pageCount = Math.max(1, pages.length);
  const pageIndex = ((Number(page) || 0) % pageCount + pageCount) % pageCount;
  const emotes = (pages[pageIndex] ?? []).map(id => ({ id: `emote:${id}`, emote: id, label: emoteName(id) }));
  const actions = [];
  const client = (id, label, command) => actions.push({ id, group: 'Client', label, command });
  client('cl_showfps', `FPS counter ${values.cl_showfps ? 'ON' : 'OFF'}`, 'toggle cl_showfps');
  client('net_graph', `Net graph ${Number(values.net_graph) || 0}`, 'toggle net_graph 0 1 2 3');
  client('r_drawviewmodel', `Viewmodel ${values.r_drawviewmodel === 0 ? 'hidden' : 'shown'}`, 'toggle r_drawviewmodel');
  client('cl_righthand', values.cl_righthand === 0 ? 'Left hand' : 'Right hand', 'toggle cl_righthand');
  if (viewAllowed) {
    client('view_toggle', thirdPerson ? 'First person (F5)' : 'Third person (F5)', 'view_toggle');
    if (thirdPerson) client('shoulder_swap', 'Swap shoulder (F6)', 'shoulder_swap');
  }
  const fov = Number.isFinite(Number(values.viewmodel_fov)) ? Number(values.viewmodel_fov) : 68;
  client('viewmodel_fov_down', `Viewmodel FOV ${fov} −`, `viewmodel_fov ${Math.max(40, Math.round(fov - 5))}`);
  client('viewmodel_fov_up', `Viewmodel FOV ${fov} +`, `viewmodel_fov ${Math.min(90, Math.round(fov + 5))}`);
  if (view) {
    actions.push({ id: 'thirdperson', group: 'View', label: thirdPerson ? 'First person' : 'Third person', command: thirdPerson ? 'firstperson' : 'thirdperson' });
    if (thirdPerson) actions.push({ id: 'shoulder', group: 'View', label: Number(values.cl_thirdperson_shoulder) === 1 ? 'Right shoulder' : 'Left shoulder', command: 'shoulder' });
  }
  if (canSwitch || cheats) {
    if (canSwitch) actions.push({ id: 'sv_cheats', group: 'Cheats', label: `Cheats ${Number(values.sv_cheats) === 1 ? 'ON' : 'OFF'}`, command: `sv_cheats ${Number(values.sv_cheats) === 1 ? 0 : 1}` });
    if (cheats) {
      const clip = Math.max(0, Math.min(2, Math.round(Number(values.cl_draw_clipbrushes) || 0)));
      actions.push({ id: 'cl_draw_clipbrushes', group: 'Cheats', label: `Clip brushes · ${CLIP_NAMES[clip]}`, command: `cl_draw_clipbrushes ${(clip + 1) % 3}` });
      actions.push({ id: 'noclip', group: 'Cheats', label: 'Noclip', command: 'noclip' });
      actions.push({ id: 'god', group: 'Cheats', label: 'God', command: 'god' });
      actions.push({ id: 'notarget', group: 'Cheats', label: 'Notarget', command: 'notarget' });
    }
  }
  if (gateSafe.admin) {
    actions.push({ id: 'players', group: 'Admin', label: 'Players', admin: { action: 'players', arg: '' } });
    for (const player of players.filter(item => item && !item.you).slice(0, 8)) {
      const name = cleanName(player);
      const id = String(player.id || name);
      actions.push({ id: `kick:${id}`, group: 'Admin', label: `Kick ${name}`, admin: { action: 'kick', arg: name } });
      actions.push({ id: `ban:${id}`, group: 'Admin', label: `Ban ${name}`, admin: { action: 'ban', arg: name } });
    }
  }
  return { page: pageIndex, pageCount, keyLabel, emotes, actions };
}

export function applyContextItem(item, { exec = () => {}, admin = requestMatchAdmin, emote = () => {} } = {}) {
  if (!item) return false;
  if (item.emote) { emote(item.emote); return true; }
  if (item.admin?.action) { admin(item.admin.action, item.admin.arg ?? ''); return true; }
  if (item.command) { exec(item.command); return true; }
  return false;
}

export function mountHoldMenu(parent, { onPage } = {}) {
  const doc = parent.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'hold-menu';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Hold menu');
  parent.append(root);
  let model = null, hovered = null, open = false;
  const itemById = id => model?.emotes.find(item => item.id === id) || model?.actions.find(item => item.id === id) || null;
  const paintActive = () => {
    for (const button of root.querySelectorAll('button[data-id]')) button.setAttribute('aria-current', button.dataset.id === hovered ? 'true' : 'false');
  };
  const arm = id => { hovered = id; paintActive(); };
  function paint() {
    const keep = hovered;
    root.replaceChildren();
    if (!model) return;
    const panel = doc.createElement('div');
    panel.className = 'hold-menu-panel';
    const wheel = doc.createElement('div');
    wheel.className = 'hold-radial';
    wheel.setAttribute('role', 'menu');
    wheel.setAttribute('aria-label', 'Emotes');
    model.emotes.forEach((item, index) => {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'hold-emote';
      button.dataset.id = item.id;
      button.textContent = item.label;
      const turns = index / Math.max(1, model.emotes.length);
      button.style.left = `${50 + Math.sin(turns * Math.PI * 2) * 34}%`;
      button.style.top = `${50 - Math.cos(turns * Math.PI * 2) * 34}%`;
      button.onpointerenter = () => arm(item.id);
      button.onpointerdown = event => { event.preventDefault(); arm(item.id); };
      wheel.append(button);
    });
    if (model.pageCount > 1) {
      const nav = doc.createElement('div');
      nav.className = 'hold-pages';
      const prev = doc.createElement('button');
      prev.type = 'button';
      prev.className = 'hold-page';
      prev.textContent = '‹';
      prev.setAttribute('aria-label', 'Previous emote page');
      prev.onpointerdown = event => { event.preventDefault(); event.stopPropagation(); hovered = null; onPage?.(-1); };
      const label = doc.createElement('span');
      label.textContent = `${model.page + 1}/${model.pageCount}`;
      const next = doc.createElement('button');
      next.type = 'button';
      next.className = 'hold-page';
      next.textContent = '›';
      next.setAttribute('aria-label', 'Next emote page');
      next.onpointerdown = event => { event.preventDefault(); event.stopPropagation(); hovered = null; onPage?.(1); };
      nav.append(prev, label, next);
      wheel.append(nav);
    }
    const list = doc.createElement('div');
    list.className = 'hold-actions';
    list.setAttribute('role', 'menu');
    list.setAttribute('aria-label', 'Match actions');
    let group = '';
    for (const item of model.actions) {
      if (item.group !== group) {
        group = item.group;
        const heading = doc.createElement('p');
        heading.className = 'hold-group';
        heading.textContent = group;
        list.append(heading);
      }
      const button = doc.createElement('button');
      button.type = 'button';
      button.dataset.id = item.id;
      button.textContent = item.label;
      button.onpointerenter = () => arm(item.id);
      button.onpointerdown = event => { event.preventDefault(); arm(item.id); };
      list.append(button);
    }
    const hint = doc.createElement('p');
    hint.className = 'hold-hint';
    hint.textContent = `Hold ${model.keyLabel} · release to use · middle mouse · Wii Home`;
    panel.append(wheel, list);
    root.append(panel, hint);
    hovered = itemById(keep) ? keep : null;
    paintActive();
  }
  root.addEventListener('pointerdown', event => event.stopPropagation());
  root.addEventListener('wheel', event => {
    if (!open || !(model?.pageCount > 1)) return;
    event.preventDefault();
    event.stopPropagation();
    onPage?.(event.deltaY > 0 ? 1 : -1);
  }, { passive: false });
  return {
    element: root,
    get open() { return open; },
    show(next) { model = next; open = true; root.hidden = false; hovered = null; paint(); },
    update(next) { model = next; if (open) paint(); },
    hide() { open = false; root.hidden = true; hovered = null; },
    hoveredItem() { return itemById(hovered); },
    aim(dx, dy) {
      if (!open || !model?.emotes.length) return;
      const index = wheelSlotFromAngle(dx, dy, model.emotes.length);
      arm(model.emotes[index]?.id ?? null);
    },
    move(step) {
      if (!open || !model) return;
      const ids = [...model.emotes, ...model.actions].map(item => item.id);
      if (!ids.length) return;
      const at = ids.indexOf(hovered);
      arm(at < 0 ? (step < 0 ? ids.at(-1) : ids[0]) : ids[(at + step + ids.length) % ids.length]);
    },
    dispose() { root.remove(); },
  };
}
