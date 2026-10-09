import { DIRECTOR_RULES } from './ai/director-core.mjs';
import { SECTOR_ITEMS, SECTOR_PERKS } from './director-campaign.mjs';
const titles = { zombie: 'Zombie', quad: 'Crawler', dog: 'Hellhound', easy: 'Recruit', regular: 'Soldier', hardened: 'Hardened soldier', veteran: 'Veteran', elite: 'Elite', martyrdom: 'Demolition', chemical: 'Chemical soldier', claymore_guy: 'Mine-layer', dog_reg: 'Attack dog', dog_splode: 'Explosive dog', jug_regular: 'Juggernaut', jug_riotshield: 'Riot juggernaut', jug_explosive: 'Explosive juggernaut', claymore: 'Claymore', betty: 'Bouncing Betty', chopper: 'Attack helicopter', mysterybox: 'Mystery Box' };
const reasons = { budget: 'Not enough credits', invalid_position: 'Choose a walkable point farther from survivors', cooldown: 'Unit is cooling down', limit: 'Deployment limit reached', not_ready: 'Deployment is available during assault only', capacity: 'Sector power capacity exceeded', no_power: 'Activate sector power first', too_far: 'Move closer to the hub', already_owned: 'Already owned', phase: 'Upgrades are available between rounds', locked: 'Unlock this sector first', invalid: 'Request rejected' };
export const directorReason = reason => reasons[reason] ?? 'Request rejected';
export function directorCamera(nodes, canvas) {
  const lo = [0, 1, 2].map(i => Math.min(...nodes.map(p => p[i]))), hi = [0, 1, 2].map(i => Math.max(...nodes.map(p => p[i])));
  const ground = nodes.map(p=>p[2]).sort((a,b)=>a-b)[Math.floor(nodes.length/2)];
  const initial = { center: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, ground], span: Math.max(700, hi[1] - lo[1] + 300, (hi[0] - lo[0] + 300) / Math.max(.5, canvas.clientWidth / canvas.clientHeight)), cut: ground + 110 };
  initial.span = Math.max(initial.span, (hi[0]-lo[0]+300) / Math.max(.5,(canvas.clientWidth-320)/canvas.clientHeight));
  initial.center[0] -= 160 * initial.span / Math.max(1,canvas.clientHeight);
  const view = structuredClone(initial);
  return {
    view, reset() { Object.assign(view, structuredClone(initial)); },
    point(x, y) { const rect = canvas.getBoundingClientRect(), aspect = rect.width / Math.max(1, rect.height); return [view.center[0] + (x / rect.width - .5) * view.span * aspect, view.center[1] + (.5 - y / rect.height) * view.span, view.cut - 100]; },
    project(p) { return { x: .5 + (p[0] - view.center[0]) / (view.span * canvas.clientWidth / Math.max(1, canvas.clientHeight)), y: .5 - (p[1] - view.center[1]) / view.span }; },
  };
}
export function mountDirectorUI({ canvas, root, ai, players = () => [], voice = null }) {
  const events = new AbortController(), camera = directorCamera(ai.navigation, canvas), keys = new Set();
  let selected = ai.availableUnits[0]?.id ?? 'regular', sequence = 0, yaw = 0, drag = null, noticeUntil = 0, showSites = false;
  const panel = document.createElement('section'); panel.className = 'director-console'; panel.setAttribute('aria-label', 'Director controls');
  panel.innerHTML = `<header><small>TACTICAL CONTROL</small><h2>DiRECTOR</h2><div><b data-round></b><span data-phase></span></div><strong data-budget></strong><span data-count></span></header><div class="director-units" role="group" aria-label="Deploy units"></div><footer><button data-upgrade>Upgrade selected unit</button><button data-ready>Begin assault</button><button data-reset>Frame map</button><button data-follow>Find survivors</button><label>Cutaway height <input aria-label="Cutaway height" type="range" min="32" max="900" value="110" step="16"></label><button data-sites aria-pressed="false">Show deployment sites</button><button data-voice ${voice ? '' : 'disabled'}>Enable wall PA</button><p data-status role="status">Select a unit, then click the map. Drag to pan · wheel to zoom · Q/E rotate.</p></footer>`;
  const markers = document.createElement('div'); markers.className = 'director-map-labels'; markers.setAttribute('aria-hidden', 'true');
  const sites = document.createElement('div'); sites.className = 'director-deployment-sites'; sites.hidden = true; markers.append(sites);
  const navigation = ai.navigation;
  for (const origin of navigation) { const site = document.createElement('span'); site.className = 'director-site'; sites.append(site); }
  root.append(panel, markers); root.classList.add('is-director');
  const buttons = new Map();
  for (const unit of ai.availableUnits) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.unit = unit.id; b.innerHTML = `<span></span><b>${unit.cost}</b>`; b.firstElementChild.textContent = titles[unit.id] ?? unit.id;
    b.addEventListener('click', () => { selected = unit.id; update(); }, { signal: events.signal }); panel.querySelector('.director-units').append(b); buttons.set(unit.id, b);
  }
  const message = value => { panel.querySelector('[data-status]').textContent = value; noticeUntil = performance.now() + 5000; };
  const listen = (el, event, fn, options = {}) => el.addEventListener(event, fn, { ...options, signal: events.signal });
  listen(panel.querySelector('[data-upgrade]'), 'click', () => { const r = ai.action({ req: `u${++sequence}`, action: 'upgrade', item: selected }); message(r.ok ? 'Unit upgraded for future deployments' : directorReason(r.reason)); update(); });
  listen(panel.querySelector('[data-ready]'), 'click', () => { const r = ai.action({ req: `r${++sequence}`, action: 'ready' }); if (!r.ok) message(directorReason(r.reason)); });
  listen(panel.querySelector('[data-reset]'), 'click', () => camera.reset());
  listen(panel.querySelector('[data-follow]'), 'click', () => { const p = players().find(p => !p.downed); if (p) { camera.view.center = p.position.slice(); camera.view.cut = p.position[2] + 110; } });
  listen(panel.querySelector('[data-sites]'), 'click', e => { showSites = !showSites; sites.hidden = !showSites; e.target.setAttribute('aria-pressed', String(showSites)); e.target.textContent = showSites ? 'Hide deployment sites' : 'Show deployment sites'; });
  const baseZ = camera.view.center[2];
  listen(panel.querySelector('input'), 'input', e => { camera.view.cut = baseZ + Number(e.target.value); });
  listen(panel.querySelector('[data-voice]'), 'click', async e => { e.target.disabled = true; try { if (voice.enabled) { voice.stop(); e.target.textContent = 'Enable wall PA'; } else { await voice.start(); e.target.textContent = 'Mute wall PA'; } } catch (error) { message(`PA unavailable: ${error.message}`); } finally { e.target.disabled = false; } });
  listen(canvas, 'contextmenu', e => e.preventDefault());
  listen(canvas, 'pointerdown', e => { canvas.focus(); drag = { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, moved: false, button: e.button }; canvas.setPointerCapture(e.pointerId); });
  listen(canvas, 'pointermove', e => {
    if (!drag) return;
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 5) drag.moved = true;
    if (drag.moved) { camera.view.center[0] -= (e.clientX - drag.x) * camera.view.span / Math.max(1, canvas.clientHeight); camera.view.center[1] += (e.clientY - drag.y) * camera.view.span / Math.max(1, canvas.clientHeight); }
    drag.x = e.clientX; drag.y = e.clientY;
  });
  listen(canvas, 'pointerup', e => {
    if (drag && !drag.moved && drag.button === 0) {
      const r = canvas.getBoundingClientRect(), origin = camera.point(e.clientX - r.left, e.clientY - r.top), spec = DIRECTOR_RULES.kinds[selected];
      const kind = spec.kind === 'box' ? 'mysterybox' : spec.kind === 'trap' ? 'trap' : selected.startsWith('jug_') ? 'juggernaut' : selected.startsWith('dog') ? 'dog' : selected === 'chopper' ? 'chopper' : ['zombie', 'quad'].includes(spec.kind) ? 'zombie' : 'soldier';
      const result = ai.request({ req: `p${++sequence}`, kind, classname: selected, origin, yaw, cost: spec.cost });
      message(result.ok ? `${titles[selected]} deployed · −${result.cost}` : directorReason(result.reason)); update();
    }
    drag = null;
  });
  listen(canvas, 'pointercancel', () => { drag = null; });
  listen(canvas, 'wheel', e => { e.preventDefault(); camera.view.span = Math.min(12000, Math.max(500, camera.view.span * Math.exp(Math.max(-100, Math.min(100, e.deltaY)) * .002))); }, { passive: false });
  listen(window, 'keydown', e => { if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return; const k = e.key.toLowerCase(); if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { keys.add(k); e.preventDefault(); } });
  listen(window, 'keyup', e => keys.delete(e.key.toLowerCase())); listen(window, 'blur', () => keys.clear());
  function update() {
    const state = ai.state, c = state.campaign; if (!c) return;
    panel.querySelector('[data-round]').textContent = `ROUND ${c.round} / 10`;
    panel.querySelector('[data-phase]').textContent = `${c.phase.toUpperCase()}${c.phase === 'cleanup' ? '' : ` · ${c.remaining}s`}`;
    panel.querySelector('[data-budget]').textContent = `${c.credits.toLocaleString()} CREDITS`;
    panel.querySelector('[data-count]').textContent = `${state.survival.actors.filter(a => a.state !== 'dead' && !a.friendly).length + (state.zombies?.alive ?? 0)} / ${c.maxAlive} units · next grant ${c.grant}`;
    for (const [id, b] of buttons) { b.setAttribute('aria-pressed', String(id === selected)); b.classList.toggle('unaffordable', c.credits < DIRECTOR_RULES.kinds[id].cost); const l = c.upgrades[id] ?? 0; b.firstElementChild.textContent = `${titles[id] ?? id}${l ? ` · ${l}` : ''}`; }
    panel.querySelector('[data-ready]').disabled = c.phase !== 'preparation' || !players().length; panel.querySelector('[data-upgrade]').disabled = !['preparation', 'recovery'].includes(c.phase) || ['trap','box'].includes(DIRECTOR_RULES.kinds[selected].kind);
    if (noticeUntil < performance.now()) panel.querySelector('[data-status]').textContent = `${titles[selected]} · facing ${Math.round(yaw)}° · ${c.phase === 'assault' ? 'Click a walkable point at least 400 units from survivors' : 'Prepare upgrades; deploy during assault'}`;
    const labels = [...c.sectors.map(s => ({ id: s.id, pos: s.origin, text: `${s.name} · ${s.powered ? `${s.used}/${s.capacity} POWER` : 'OFFLINE'}`, type: 'sector' })), ...players().map(p => ({ id: p.id, pos: p.position, text: `${p.name ?? 'Survivor'}${p.downed ? ' · DOWN' : ''}`, type: 'player' })), ...[...state.survival.actors,...(state.zombies?.actors ?? [])].filter(a=>a.state!=='dead').map(a=>({id:`unit:${a.handle ?? a.id}:${a.kind}`,pos:a.pos,text:'',title:`${a.friendly?'Friendly':'Hostile'} ${a.ref??a.kind} · ${a.health} HP`,type:a.friendly?'friendly':'hostile'}))];
    const present = new Set(labels.map(l => l.id)); for (const el of [...markers.children]) if (el !== sites && !present.has(el.dataset.id)) el.remove();
    if (showSites) navigation.forEach((origin, i) => { const p = camera.project(origin), el = sites.children[i]; el.hidden = origin[2] > camera.view.cut || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1; el.style.left = `${p.x * 100}%`; el.style.top = `${p.y * 100}%`; });
    for (const l of labels) { let el = [...markers.children].find(e => e.dataset.id === l.id); if (!el) { el = document.createElement('span'); el.dataset.id = l.id; el.className = `director-label ${l.type}`; markers.append(el); } const p = camera.project(l.pos); el.textContent = l.text; el.title=l.title??l.text; el.style.left = `${p.x * 100}%`; el.style.top = `${p.y * 100}%`; el.hidden = p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1; }
  }
  return { camera: camera.view, step(dt) { const v = camera.view, speed = v.span * dt * .6; v.center[0] += ((keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0)) * speed; v.center[1] += ((keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0)) * speed; yaw = (yaw + ((keys.has('e') ? 1 : 0) - (keys.has('q') ? 1 : 0)) * dt * 90 + 360) % 360; update(); }, dispose() { events.abort(); panel.remove(); markers.remove(); root.classList.remove('is-director'); } };
}

export function mountSectorMenu({ root, sector, wallet, request, close }) {
  const panel = document.createElement('section'); panel.className = 'sector-terminal'; panel.setAttribute('aria-label', 'Sector power hub');
  panel.innerHTML = '<header><h2></h2><p></p></header><div data-actions></div><p role="status"></p><button data-close>Return to game</button>';
  panel.querySelector('h2').textContent = sector.name;
  panel.querySelector('header p').textContent = `${wallet?.points ?? 0} POINTS · ${sector.powered ? `${sector.used}/${sector.capacity} POWER · LEVEL ${sector.level}` : 'POWER OFFLINE'}`;
  const rows = [];
  if (!sector.opened) rows.push(['unlock', null, 'Unlock sector', 750 + Number(sector.id.split('_')[1]) * 250]);
  else if (!sector.powered) rows.push(['power', null, 'Activate power', sector.activated ? 0 : 1000]);
  else {
    rows.push(['shutdown', null, 'Shut down sector power', 0]);
    if (sector.level < 3) rows.push(['upgrade', null, 'Upgrade capacity +4', 1500 + sector.level * 1000]);
    for (const [id, spec] of Object.entries(SECTOR_ITEMS)) if (sector.installations.filter(i => i.kind === id).length < spec.limit) rows.push(['install', id, `${spec.name} · ${spec.power} power`, spec.cost]);
    for (const [id, spec] of Object.entries(SECTOR_PERKS)) if (sector.installations.some(i => i.kind === id) && !wallet?.perks.includes(id)) rows.push(['perk', id, `Drink ${spec.name}`, spec.cost]);
    for (const i of sector.installations) if (i.owner === wallet?.id) rows.push(['salvage', i.id, `Dismantle ${SECTOR_ITEMS[i.kind].name}`, 0]);
  }
  for (const [action, item, text, cost] of rows) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = `${text} — ${cost || 'FREE'}`; b.disabled = cost > (wallet?.points ?? 0);
    b.dataset.affordable = String(!b.disabled);
    b.onclick = async () => { for (const el of panel.querySelectorAll('[data-actions] button')) el.disabled = true; try { const r = await request({ action, ...(item ? { item } : {}), sector: sector.id }); panel.querySelector('[role=status]').textContent = r.ok ? 'Purchase complete' : directorReason(r.reason); if (r.ok) close(); } catch { panel.querySelector('[role=status]').textContent = 'Host did not answer. Close and try again.'; } finally { for (const el of panel.querySelectorAll('[data-actions] button')) el.disabled = el.dataset.affordable !== 'true'; } };
    panel.querySelector('[data-actions]').append(b);
  }
  const escape = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }; panel.addEventListener('keydown', escape);
  panel.querySelector('[data-close]').onclick = close; root.append(panel); panel.querySelector('[data-close]').focus(); return { dispose() { panel.remove(); } };
}
