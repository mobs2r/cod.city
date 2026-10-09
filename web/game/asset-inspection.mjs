import { loadFastfile, sha256Hex } from '../runtime/slice-loader.mjs';
import { findInlineWiiImages, readInlineWiiModel, findWiiWorldHeaders, findWiiSurfaceTable } from '../runtime/t5-assets.mjs';
import { decodeGXTexture } from '../runtime/gx-texture.mjs';
import { decodeWiiStreamModel } from '../runtime/wii-stream-model.mjs';
import { mountRetailModelPreview } from './retail-model-preview.mjs';

// This is deliberately an asset decoder inspection, not a gameplay substitute.
export async function launchAssetInspection(slice, onExit) {
  const root = document.createElement('dialog'); root.className = 'asset-inspection';
  root.innerHTML = `<header><div><small>LOCAL SOURCE ASSET DECODER · NOT GAMEPLAY</small><h1></h1></div><button type="button">BACK</button></header><p class="asset-status" role="status">Loading and decoding your source fastfile…</p><p>Complete map rendering, collision, weapon animation and browser gameplay remain in development. This inspection decodes your original source files in the browser.</p><div class="asset-toolbar"><label>Find texture <input type="search" placeholder="1911, carpet, curtain…"></label><button class="asset-prev">PREVIOUS</button><button class="asset-next">NEXT</button><span class="asset-page"></span></div><div class="asset-grid"></div>`;
  root.querySelector('h1').textContent = slice.map;
  document.body.append(root); root.showModal();
  let disposeModel = () => {};
  const dispose = () => { disposeModel(); root.remove(); onExit(); };
  root.querySelector('header button').onclick = () => root.close(); root.addEventListener('close', dispose, { once: true });
  try {
    const entries = [slice.content[0], ...slice.content.filter(e => e.id === 'common-zombie')];
    const zones = await Promise.all(entries.map(entry => loadFastfile(entry)));
    if (!root.isConnected) return;
    const textures = zones.flatMap((zone, i) => findInlineWiiImages(zone.bytes).map(image => ({ ...image, bytes: zone.bytes, source: entries[i].id })));
    const worlds = findWiiWorldHeaders(zones[0].bytes);
    const table = worlds.length ? findWiiSurfaceTable(zones[0].bytes, worlds[0]) : null;
    if (table) {
      const detail = document.createElement('p'); detail.className = 'retail-world-status';
      detail.textContent = `Original GfxWorld: ${table.surfaces.length.toLocaleString()} surface records, with retail material handles and bounds. ${table.surfaces.filter(s => s.arraysPointer).length.toLocaleString()} have inline GX geometry. Cell remapping, inline geometry decoding and material binding are still required before displaying the authentic map. No substitute arena is being loaded.`;
      root.insertBefore(detail, root.querySelector('.asset-toolbar'));
    }
    const models = zones.length > 1 ? [readInlineWiiModel(zones[1].bytes, 't5_weapon_1911_viewmodel_zm')] : [];
    root.querySelector('.asset-status').textContent = `${textures.length} textures decoded · ${worlds.length ? `${worlds[0].surfaces.toLocaleString()} world surfaces located (not rendered)` : 'world header unresolved'}${models.length ? ` · M1911: ${models[0].numBones} bones, ${models[0].numSurfs} surfaces; streamed geometry unresolved` : ''}`;
    let page = 0;
    const search = root.querySelector('input'), grid = root.querySelector('.asset-grid');
    const render = () => {
      const filtered = textures.filter(image => image.name.toLowerCase().includes(search.value.toLowerCase()));
      const max = Math.max(0, Math.ceil(filtered.length / 24) - 1); page = Math.min(page, max); grid.replaceChildren();
      root.querySelector('.asset-page').textContent = `${page + 1}/${max + 1} · ${filtered.length} textures`;
      root.querySelector('.asset-prev').disabled = page === 0; root.querySelector('.asset-next').disabled = page === max;
      for (const image of filtered.slice(page * 24, (page + 1) * 24)) {
        const figure = document.createElement('figure'), canvas = document.createElement('canvas'), caption = document.createElement('figcaption');
        canvas.width = image.width; canvas.height = image.height;
        const rgba = decodeGXTexture(image.bytes.subarray(image.dataOffset, image.dataOffset + image.dataBytes), image.width, image.height, image.format);
        canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), image.width, image.height), 0, 0);
        caption.textContent = `${image.name}\n${image.width} × ${image.height} · ${image.formatName} · ${image.source}`;
        figure.append(canvas, caption); grid.append(figure);
      }
    };
    search.oninput = () => { page = 0; render(); };
    root.querySelector('.asset-prev').onclick = () => { page--; render(); };
    root.querySelector('.asset-next').onclick = () => { page++; render(); };
    render();
    if (models.length) {
      const entry = slice.content.find(e => e.id === 'common-zombie-pak');
      if (entry) {
        const response = await fetch(entry.route); if (!response.ok) throw new Error(`M1911 stream archive: HTTP ${response.status}`);
        const pak = new Uint8Array(await response.arrayBuffer());
        if (await sha256Hex(pak) !== entry.sha256) throw new Error('M1911 stream archive hash mismatch.');
        const stream = decodeWiiStreamModel(pak, models[0]);
        if (!root.isConnected) return;
        const atlas = textures.find(i => i.name === 'mtl_t5_weapon_m1911_c');
        disposeModel = mountRetailModelPreview(root.querySelector('.asset-toolbar').parentElement, models[0], stream, atlas, zones[1].bytes);
        const section = root.querySelector('.retail-model-preview'); root.insertBefore(section, root.querySelector('.asset-toolbar'));
        root.querySelector('.asset-status').textContent = `${textures.length} textures decoded · ${worlds[0].surfaces.toLocaleString()} world surfaces located (not rendered) · M1911: 5 decoded GX surfaces, ${stream.surfaces.reduce((sum, s) => sum + s.triangleCount, 0).toLocaleString()} triangles. PAK name hash not yet resolved.`;
      }
    }
  } catch (error) { if (root.isConnected) root.querySelector('.asset-status').textContent = `Asset decoding failed: ${error.message}`; }
}
