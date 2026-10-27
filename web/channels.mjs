export const SLOT_COUNT = 12;
export const CHANNEL_IDS = ['multiplayer', 'zombies', 'survival', 'director', 'coop', 'customize', 'info', 'licenses'];
export const LAYOUT_KEY = 'codtendo.channels.v1';
export const MIN_PAGE_COUNT = 4;

export function channelGeometry(width, height) {
  const columns = Math.max(2,Math.min(8,Math.ceil((Number(width)||700)/350)));
  const tileHeight = Math.max(70,((Number(width)||700)-(columns-1)*16)/columns/1.92);
  // Fit the shelf to the actual available height. Rounding lets tiles become
  // slightly shorter instead of leaving almost an entire unused row below.
  const rows = Math.max(1,Math.min(6,Math.round((Math.max(160,Number(height)||600)-56+16)/(tileHeight+16))));
  return {columns,rows,capacity:columns*rows};
}

export function normalizeLayout(value, count = SLOT_COUNT) {
  const seen = new Set();
  const slots = Array.from({ length: Math.max(SLOT_COUNT,Math.min(4096,Number(count)||SLOT_COUNT)) }, (_, index) => {
    const id = Array.isArray(value) ? value[index] : null;
    if (!CHANNEL_IDS.includes(id) || seen.has(id)) return null;
    seen.add(id);
    return id;
  });
  for (const id of CHANNEL_IDS) {
    if (!seen.has(id)) slots[slots.indexOf(null)] = id;
  }
  return slots;
}

export function moveChannel(slots, from, to) {
  const next = [...slots];
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= next.length || to >= next.length || !next[from] || next[to]) return next;
  next[to] = next[from];
  next[from] = null;
  return next;
}

export function nextChannelSlot(slot, key, columns, count = SLOT_COUNT) {
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(slot) || slot < 0 || slot >= count || !Number.isInteger(columns) || columns < 1) return slot;
  columns = Math.min(columns, count);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowLeft') return slot % columns ? slot - 1 : slot;
  if (key === 'ArrowRight') return slot % columns < columns - 1 && slot + 1 < count ? slot + 1 : slot;
  if (key === 'ArrowUp') return slot >= columns ? slot - columns : slot;
  if (key === 'ArrowDown') return slot + columns < count ? slot + columns : slot;
  return slot;
}

// Keep a channel's identity when its position changes, or the same empty slot.
// An invalid slot means focus was outside the grid and must stay there.
export function channelFocusSlot(slots, slot, id = null) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= slots.length) return null;
  const moved = id ? slots.indexOf(id) : -1;
  return moved >= 0 ? moved : slot;
}

export function mountChannels(container, { open, art, announce, accessible = () => true, lockedLabel = () => 'Sign in to unlock', onSfx = () => {}, swallowClick = () => {} }) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(LAYOUT_KEY)); } catch {}
  let slots = normalizeLayout(saved,Math.max(72,Array.isArray(saved)?saved.length:0));
  let page = 0,geometry = {columns:4,rows:3,capacity:12}, arrive = true, arriveTimer = 0;
  const pager = container.ownerDocument.createElement('nav');
  pager.className = 'channel-page-nav'; pager.setAttribute('aria-label','Channel pages');
  container.after(pager);
  let drag = null;
  let keyboardSource = null;
  let suppressClick = false;
  let modeData = [];

  function persist() {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(slots)); }
    catch { announce('Channel moved. Storage is unavailable; this layout will last until the page closes.'); }
  }

  function finishMove(from, to) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= slots.length || !slots[from]) return false;
    const id = slots[from];
    if (from === to || slots[to] || to < 0 || to >= slots.length) return false;
    slots = moveChannel(slots, from, to);
    announce(`${modeData.find(mode => mode.id === id)?.nav} moved to slot ${to + 1}.`);
    persist();
    return true;
  }

  function render(modes = modeData) {
    const active = container.ownerDocument.activeElement;
    const focused = container.contains(active) ? active.closest('[data-slot]') : null;
    const focusedPage = pager.contains(active) ? active.closest('[data-channel-page]')?.dataset.channelPage : null;
    const focusSlot = channelFocusSlot(slots, Number(focused?.dataset.slot), focused?.dataset.mode);
    clearDrag();
    modeData = modes;
    const playArrive = arrive;
    // A status or resize refresh must not replay the intro under the pointer.
    container.classList.remove('is-arriving');
    clearTimeout(arriveTimer);
    const start = page*geometry.capacity;
    container.innerHTML = slots.slice(start,start+geometry.capacity).map((id, offset) => {
      const slot = start+offset;
      const mode = modes.find(item => item.id === id);
      if (!mode) return `<button class="channel channel-empty" data-slot="${slot}"${keyboardSource !== null ? ' data-sfx="drop"' : ''} aria-label="Empty channel slot ${slot + 1}${keyboardSource !== null ? '. Press Enter or Space to place the picked-up channel.' : ''}" aria-describedby="channel-help"><span class="empty-screen" aria-hidden="true"></span></button>`;
      const locked = !accessible(id);
      return `<button class="channel${keyboardSource === slot ? ' is-picked-up' : ''}${locked ? ' is-locked' : ''}" data-slot="${slot}" data-mode="${id}" data-tone="${mode.tone}" data-sfx="${locked ? 'error' : 'maximize'}" aria-label="${locked ? lockedLabel(id) : 'Open'} ${mode.title}" aria-describedby="channel-help"><span class="channel-art">${art(mode)}</span>${locked ? '<span class="channel-lock" aria-hidden="true"><svg viewBox="0 0 24 28"><path d="M6 11V7a6 6 0 0 1 12 0v4"/><rect x="3" y="11" width="18" height="15" rx="3"/><path d="M12 16v5"/></svg></span>' : ''}</button>`;
    }).join('');
    const pages = Math.ceil(slots.length/geometry.capacity);
    const chevron = direction => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${direction==='left'?'M14 6l-6 6 6 6':'M10 6l6 6-6 6'}"/></svg>`;
    pager.innerHTML = `<button data-channel-page="${page-1}" data-sfx="scroll" aria-label="Previous channel page" ${page===0?'disabled':''}>${chevron('left')}</button><div class="channel-page-dots">`+
      Array.from({length:pages},(_,index)=>`<button data-channel-page="${index}" data-sfx="scroll" aria-label="Channel page ${index+1}" ${index===page?'aria-current="page"':''}><span aria-hidden="true"></span></button>`).join('')+
      `</div><button data-channel-page="${page+1}" data-sfx="scroll" aria-label="Next channel page" ${page===pages-1?'disabled':''}>${chevron('right')}</button>`;
    container.querySelectorAll(':scope > .channel').forEach((node, index) => node.style.setProperty('--tile-i', String(index)));
    if (playArrive) {
      const count = container.querySelectorAll(':scope > .channel').length;
      void container.offsetWidth;
      container.classList.add('is-arriving');
      // Last staggered tile (520ms intro + 46ms step) has to finish before the class drops.
      arriveTimer = setTimeout(() => { if (container.isConnected) container.classList.remove('is-arriving'); }, 560 + Math.max(0, count - 1) * 46);
      arrive = false;
    }
    if (focusSlot !== null) container.querySelector(`[data-slot="${focusSlot}"]`)?.focus({ preventScroll: true });
    else if(focusedPage!==null)(pager.querySelector(`[data-channel-page="${focusedPage}"]:not(:disabled)`)??pager.querySelector('[aria-current]'))?.focus({preventScroll:true});
  }

  function goPage(next,focusGrid=false,silent=false) {
    if(!Number.isInteger(next)||next<0||next>=Math.ceil(slots.length/geometry.capacity)||next===page)return;
    page=next; arrive = true; render();announce(`Channel page ${page+1}.`);
    if(!silent)onSfx('scroll');
    if(focusGrid)container.querySelector('[data-slot]')?.focus({preventScroll:true});
    else pager.querySelector(`[data-channel-page="${page}"][aria-current]`)?.focus({preventScroll:true});
  }
  pager.addEventListener('click',event=>{
    const button=event.target.closest('[data-channel-page]');
    if(button&&!button.disabled)goPage(Number(button.dataset.channelPage),false,true);
  });
  pager.addEventListener('keydown',event=>{
    if(event.key==='PageDown'||event.key==='PageUp'){event.preventDefault();goPage(page+(event.key==='PageDown'?1:-1));event.stopPropagation();}
    if(event.key==='Escape'&&keyboardSource!==null){event.preventDefault();page=Math.floor(keyboardSource/geometry.capacity);const source=keyboardSource;keyboardSource=null;render();container.querySelector(`[data-slot="${source}"]`)?.focus();announce('Move cancelled.');}
  });

  function resize() {
    const stage=container.parentElement,style=getComputedStyle(stage);
    const height=stage.clientHeight-parseFloat(style.paddingTop||0)-parseFloat(style.paddingBottom||0);
    const next=channelGeometry(container.clientWidth,height);
    if(next.capacity===geometry.capacity&&next.columns===geometry.columns)return;
    const anchor=page*geometry.capacity;
    geometry=next;container.style.setProperty('--channel-columns',geometry.columns);container.style.setProperty('--channel-rows',geometry.rows);
    // Discard only unused trailing slots when refitting. Resizing repeatedly
    // must not accumulate empty pages or discard a channel placed far away.
    const lastOccupied=slots.findLastIndex(Boolean);
    const length=Math.ceil(Math.max(lastOccupied+1,geometry.capacity*MIN_PAGE_COUNT)/geometry.capacity)*geometry.capacity;
    slots.length=Math.min(slots.length,length);
    while(slots.length<length)slots.push(null);
    page=Math.min(Math.floor(anchor/geometry.capacity),Math.ceil(slots.length/geometry.capacity)-1);
    render();
  }

  function clearDrag() {
    if (!drag) return;
    drag.ghost?.remove();
    container.querySelectorAll('.is-dragging,.drop-target').forEach(el => el.classList.remove('is-dragging', 'drop-target'));
    document.body.classList.remove('moving-channel');
    drag = null;
  }

  container.addEventListener('pointerdown', event => {
    const button = event.target.closest('[data-slot]');
    if (event.button !== 0 || !button?.dataset.mode || keyboardSource !== null) return;
    drag = { from: Number(button.dataset.slot), pointerId: event.pointerId, x: event.clientX, y: event.clientY, button, ghost: null, to: -1, captured: false };
  });

  container.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.ghost && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 9) return;
    if (!drag.ghost) {
      if (!drag.captured) {
        drag.captured = true;
        try { drag.button.setPointerCapture(event.pointerId); } catch { /* the move still ends on pointerup */ }
      }
      const rect = drag.button.getBoundingClientRect();
      drag.ghost = drag.button.cloneNode(true);
      drag.ghost.removeAttribute('aria-describedby');
      drag.ghost.setAttribute('aria-hidden', 'true');
      drag.ghost.tabIndex = -1;
      drag.ghost.className = 'channel channel-ghost';
      Object.assign(drag.ghost.style, { width: `${rect.width}px`, height: `${rect.height}px` });
      document.body.append(drag.ghost);
      drag.button.classList.add('is-dragging');
      document.body.classList.add('moving-channel');
      drag.soundPage = null;
      onSfx('scroll');
    }
    Object.assign(drag.ghost.style, { left: `${event.clientX}px`, top: `${event.clientY}px` });
    container.querySelectorAll('.drop-target').forEach(el => el.classList.remove('drop-target'));
    const hit = document.elementFromPoint(event.clientX,event.clientY);
    const target = hit?.closest('[data-slot]');
    const pageButton=hit?.closest('[data-channel-page]');
    drag.pageTarget=pageButton&&!pageButton.disabled?Number(pageButton.dataset.channelPage):null;
    if (drag.ghost && drag.pageTarget !== drag.soundPage) { drag.soundPage = drag.pageTarget ?? null; if (Number.isInteger(drag.pageTarget)) onSfx('scroll'); }
    drag.to = target && container.contains(target) ? Number(target.dataset.slot) : -1;
    if (drag.to >= 0 && !slots[drag.to]) target.classList.add('drop-target');
  });

  container.addEventListener('pointerup', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.ghost) { clearDrag(); return; }
    swallowClick();
    const { from, pageTarget } = drag;
    let to=drag.to;
    if(pageTarget!==null&&Number.isInteger(pageTarget)&&pageTarget>=0&&pageTarget<Math.ceil(slots.length/geometry.capacity)){
      const start=pageTarget*geometry.capacity;
      to=slots.findIndex((id,index)=>index>=start&&index<start+geometry.capacity&&!id);
      if(to>=0)page=pageTarget;
    }
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    clearDrag();
    const moved = finishMove(from, to);
    if (moved) onSfx('drop');
    render();
    container.querySelector(`[data-slot="${moved ? to : from}"]`)?.focus();
  });
  container.addEventListener('pointercancel', clearDrag);
  container.addEventListener('lostpointercapture', clearDrag);
  // A click never captures the pointer, so a release outside the tile still clears the press.
  addEventListener('pointerup', event => {
    if (!drag || drag.captured || event.pointerId !== drag.pointerId || drag.ghost) return;
    clearDrag();
  });
  addEventListener('pointercancel', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    clearDrag();
  });
  addEventListener('blur', clearDrag);

  container.addEventListener('click', event => {
    const button = event.target.closest('[data-slot]');
    if (suppressClick || !button) return;
    if (keyboardSource !== null) {
      const target = Number(button.dataset.slot);
      if (finishMove(keyboardSource, target)) {
        keyboardSource = null;
        onSfx('drop');
        render();
        container.querySelector(`[data-slot="${target}"]`).focus();
      } else announce('Choose an empty channel slot, or press Escape to cancel.');
      return;
    }
    if (button.dataset.mode) open(modeData.findIndex(mode => mode.id === button.dataset.mode));
    else announce('Empty slot. Drag a channel here, or pick up a channel with Space, select this slot with arrows or Home/End, and place it with Enter or Space.');
  });

  container.addEventListener('keydown', event => {
    const button = event.target.closest('[data-slot]');
    if (!button) return;
    const slot = Number(button.dataset.slot);
    if (event.repeat && ['Enter', ' ', 'Escape'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); return; }
    if (event.key === 'Escape') {
      const source = keyboardSource ?? (drag?.ghost ? drag.from : null);
      clearDrag();
      if (source === null) return;
      event.preventDefault(); keyboardSource = null;page=Math.floor(source/geometry.capacity); render();
      container.querySelector(`[data-slot="${source}"]`).focus();
      announce('Move cancelled.');
    } else if ((event.key === 'Enter' || event.key === ' ') && keyboardSource !== null) {
      event.preventDefault();
      if (finishMove(keyboardSource, slot)) {
        keyboardSource = null; onSfx('drop'); render(); container.querySelector(`[data-slot="${slot}"]`).focus();
      } else announce('Choose an empty channel slot, or press Escape to cancel.');
    } else if (event.key === ' ' && keyboardSource === null && button.dataset.mode) {
      event.preventDefault();
      keyboardSource = slot;
      onSfx('scroll');
      render(); container.querySelector(`[data-slot="${slot}"]`).focus();
      announce('Channel picked up. Use arrows to select a slot, Page Up or Page Down to change pages, then Enter or Space to place. Escape cancels.');
    } else if(event.key==='PageDown'||event.key==='PageUp'){
      event.preventDefault();goPage(page+(event.key==='PageDown'?1:-1),true);
    } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const columns = geometry.columns;
      const next = page*geometry.capacity+nextChannelSlot(slot-page*geometry.capacity,event.key,columns,geometry.capacity);
      container.querySelector(`[data-slot="${next}"]`).focus();
    }
    event.stopPropagation();
  });

  if(typeof ResizeObserver==='function')new ResizeObserver(resize).observe(container.parentElement);
  addEventListener('resize',resize);resize();
  return { render,goPage,get page(){return page;} };
}
