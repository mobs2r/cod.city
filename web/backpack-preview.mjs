import { mountPlayerPreview } from './player-preview.mjs';
import { resolveLoadoutPreview } from './loadout-preview-state.mjs';
import { mountLoadoutCape } from './loadout-cape.mjs';
import {normalizeCustomization} from './customization.mjs';
const canvas = document.querySelector('canvas'), status = document.querySelector('[role=status]');
const assetFetch = (route, options) => fetch('/api/backpack-preview/file?route=' + encodeURIComponent(route), { credentials: 'same-origin', ...options });
let rig, generation = 0, cape, capeFrame = 0;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const catalog = await fetch('/api/backpack-preview/catalog', { credentials: 'same-origin' }).then(r => { if (!r.ok) throw Error('Preview unavailable'); return r.json(); }).catch(() => null);
async function draw() {
  const n = ++generation; cancelAnimationFrame(capeFrame); cape?.dispose(); rig?.dispose(); canvas.dataset.ready = 'false'; status.hidden = false; status.textContent = 'Loading 3D preview…';
  if (!catalog) { status.textContent = '3D preview unavailable'; canvas.hidden = true; return; }
  try {
    const ids = new URLSearchParams(location.hash.slice(1));
    const selection = Object.fromEntries(['model','head','hood', 'gloves', 'cape', 'weapon', 'finish'].map(name => [name, /^[a-z0-9_-]{1,140}$/i.test(ids.get(name) || '') ? ids.get(name) : '']));
    if(!selection.head&&selection.model&&selection.model!=='c_usa_cia_mp_body_camo')selection.head=selection.model;
    const { entry, gloves, weapon, finish } = resolveLoadoutPreview(catalog, selection);
    const hasCape = !!selection.cape && selection.cape !== 'none';
    let appearance={};const colors=ids.get('appearance');if(colors&&colors.length<=2048)try{appearance=normalizeCustomization(JSON.parse(colors));}catch{}
    const nextRig = await mountPlayerPreview(canvas, entry, status, () => generation === n, {...appearance,hood:true}, { head:[...catalog.players,...(catalog.heads??[])].find(h=>h.id===selection.head),gloves, weapon, finish, hideBackpack:hasCape, fetchImpl: assetFetch });
    if (n !== generation) { nextRig.dispose(); return; } rig = nextRig;
    if (selection.cape && selection.cape !== 'none') {
      const THREE = await import('./vendor/three/three.module.js');
      if (n !== generation) return;
      cape = mountLoadoutCape(THREE, rig, selection.cape);
      const animate = time => { if (n !== generation) return; cape?.update(reducedMotion.matches ? 0 : time / 1000); capeFrame = requestAnimationFrame(animate); }; capeFrame = requestAnimationFrame(animate);
    }
    canvas.dataset.model = entry.id; canvas.dataset.finish = finish.id; canvas.dataset.cape = selection.cape || 'none'; canvas.dataset.backpackTrianglesRemoved = String(rig.backpackTrianglesRemoved);
    canvas.dataset.ready = 'true';
  } catch (error) { if (n !== generation) return; canvas.dataset.ready = 'false'; status.hidden = false; status.textContent = error.message; }
}
document.querySelector('button').onclick = draw;
addEventListener('hashchange', draw);
addEventListener('pagehide', () => { generation++; cancelAnimationFrame(capeFrame); cape?.dispose(); rig?.dispose(); });
draw();
