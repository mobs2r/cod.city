import { prestigeArtwork, prestigeStage } from './prestige-track.mjs';
import { MAX_RANK } from './profile.mjs';
import { mergeLockerCustomization, readCustomization, saveCustomization } from './customization.mjs';
import { lockerPreviewSelection } from './loadout-preview-state.mjs';
import {loadCustomizationCatalog} from './customization-preview.mjs';
import {createEditorAssetFetch} from './editor-assets.mjs';
import {mountWeaponThumbnails} from './weapon-thumbnails.mjs';
const escape = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const rarity = r => ({ Common:'#c2d1c9', Uncommon:'#83c9ba', Rare:'#80b3ff', Epic:'#c49bff', Legendary:'#f2ba79', Mythical:'#f48eb2', Shiny:'#f7eaa3' }[r] ?? '#c2d1c9');
export function lockerWeaponThumbnail(item){
 const match=/^weapon[:.]([a-z0-9_-]{1,140})$/i.exec(item.slot??'');
 return match?`<canvas data-weapon-thumbnail data-weapon="${escape(match[1])}" data-finish="${escape(item.finish||'standard')}" aria-label="${escape(item.name)} on its gun model" style="width:100%;height:110px;object-fit:contain"></canvas>`:'';
}

export function mountLockerMenu(host, { storage, onProgress = () => {} } = {}) {
  const controller = new AbortController(); let alive = true, busy = false, locker, images = [], finishes = [], note = '', previewWeapon = null,catalog=null,thumbnails=()=>{};
  const call = async (path, body) => {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      ...(body ? { method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify(body) } : {}) });
    const data = await response.json(); if (!response.ok) throw Error(data.error || 'Sign in through Omerta Chat to open your inventory.'); return data;
  };
  const sync = value => { locker = value; onProgress(value.progress); saveCustomization(storage, mergeLockerCustomization(readCustomization(storage), value.customization)); };
  function render() {
    if (!alive) return;
    const p = locker.progress, level = Math.min(MAX_RANK, Number.isSafeInteger(p.level) && p.level >= 1 ? p.level : 1), stage = prestigeArtwork(images, p.prestige, level), next = prestigeStage(p.prestige + 1);
    const preview = new URLSearchParams(lockerPreviewSelection({...locker,customization:mergeLockerCustomization(readCustomization(storage),locker.customization)}, previewWeapon || readCustomization(storage).weapon));
    thumbnails();
    const thumbnail = lockerWeaponThumbnail;
    host.innerHTML = `<div style="display:grid;grid-template-columns:minmax(180px,260px) minmax(0,1fr);gap:16px"><div><iframe src="/web/backpack-preview.html#${escape(preview)}" title="3D equipped loadout. Drag to rotate, scroll to zoom." style="width:100%;height:340px;border:0" referrerpolicy="no-referrer"></iframe><select class="city-button" data-preview-weapon aria-label="Preview weapon">${(locker.weapons || []).map(w => `<option value="${escape(w.id)}" ${w.id === preview.get('weapon') ? 'selected' : ''}>${escape(w.name)}</option>`).join('')}</select></div><div class="locker-career">${stage.route ? `<img src="${stage.route}" alt="Rank insignia">` : '<span class="locker-monogram" aria-hidden="true">✦</span>'}<div><small>PRESTIGE ${p.prestige} · RANK ${level}/${MAX_RANK}</small><h2>${escape(stage.label)}</h2><p>${stage.route ? 'Original insignia from your mounted game files.' : 'Original insignia artwork is not available in this asset pack.'}</p></div></div></div>
      <p>All weapons available from the start. One owned cosmetic per level earned in verified matches.</p>
      <div class="locker-prestige"><strong>Next: ${escape(next.label)}</strong><p>At rank ${MAX_RANK}: restart at rank 1 and receive one guaranteed Rare-or-better weapon skin or player model. Keep every item and all weapon access.</p><button class="city-button" data-prestige ${!p.prestige_available || busy ? 'disabled' : ''}>${p.prestige_available ? 'Enter prestige…' : 'Reach rank ' + MAX_RANK + ' to prestige'}</button><div data-confirm hidden><p>This resets your displayed rank, not your lifetime record or inventory.</p><button class="city-button" data-confirm-prestige>Confirm prestige</button><button class="city-button" data-cancel>Cancel</button></div></div>
      <h2>OMERTA INVENTORY <small>${locker.items.length} ITEMS</small></h2><p class="locker-note" role="status">${escape(note)}</p><div class="locker-grid">${locker.items.map(item => `<article class="locker-item" style="--rarity:${rarity(item.rarity)}">${thumbnail(item)}<small>${escape(item.rarity)} · ${escape(item.slot)}</small><h3>${escape(item.name)}</h3><button class="city-button" data-equip="${escape(item.instance_id)}" ${busy ? 'disabled' : ''}>${item.equipped ? 'Unequip' : 'Equip'}</button></article>`).join('') || '<p>Your inventory is empty. Earn your next level in a verified match for a drop. Local preview XP does not mint items.</p>'}</div>`;
    host.querySelector('[data-preview-weapon]').onchange = event => { previewWeapon = event.target.value; render(); };
    if(catalog)thumbnails=mountWeaponThumbnails(host,{catalog,fetchImpl:createEditorAssetFetch({preview:()=>catalog.previewFeed})});
    host.querySelector('[data-prestige]').onclick = () => { host.querySelector('[data-confirm]').hidden = false; };
    host.querySelector('[data-cancel]').onclick = () => { host.querySelector('[data-confirm]').hidden = true; };
    host.querySelector('[data-confirm-prestige]').onclick = () => mutate(async () => { const r = await call('/api/account/prestige', { expected_prestige:p.prestige }); note = `Prestige ${r.progress.prestige}: ${r.reward.name} awarded to your Omerta inventory.`; });
    host.querySelectorAll('[data-equip]').forEach(button => button.onclick = () => mutate(async () => { const item = locker.items.find(i => i.instance_id === button.dataset.equip); await call('/api/account/equip', { slot:item.slot, instance_id:item.equipped ? null : item.instance_id }); note = item.equipped ? 'Item unequipped.' : `${item.name} equipped for your next match.`; }));
  }
  async function refresh() { const data = await call('/api/account'); sync(data.locker); render(); }
  async function mutate(fn) { if (busy) return; busy = true; render(); try { await fn(); await refresh(); } catch (error) { note = error.message; } finally { busy = false; render(); } }
  host.textContent = 'Connecting to your Omerta inventory…';
  Promise.all([call('/api/account'),loadCustomizationCatalog().catch(()=>null)]).then(([data,assets]) => { if (!alive) return;catalog=assets;images=assets?.images??[];finishes=assets?.finishes??[];sync(data.locker);render(); }).catch(error => { if (alive) host.textContent = error.message; });
  return () => { alive = false;thumbnails();controller.abort(); };
}
