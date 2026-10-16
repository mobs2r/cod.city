import { MP_MAPS } from './runtime/native-mp-maps.mjs';
import { menuCaps } from './menu-case.mjs';

// Exact source routes only. Artwork availability never grants map/game access.
export const MAP_PREVIEWS = Object.freeze(Object.fromEntries([
  ...MP_MAPS.map(m => [`${m.disc}:${m.map}`, { route:`/api/slice/files/${m.slug}-load`, image:`loadscreen_${m.map}`, disc:m.disc, file:`${m.map}_load.ff` }]),
  ['SC7E52:zombie_theater', { route:'/api/slice/files/kino-load', image:'loadscreen_zombie_theater', disc:'SC7E52', file:'zombie_theater_load.ff' }],
  ['SM8E52:mp_underground', { route:'/api/slice/files/underground-load', image:'loadscreen_mp_underground', disc:'SM8E52', file:'mp_underground_load.ff', mw3:true }],
  ...['asylum','castle','courtyard','dome','hangar','makin','shrine','suburban'].map(m => [`RVYE52:mp_${m}`, { route:'/api/slice/files/waw-mp-ui-mp', image:`loadscreen_mp_${m}`, disc:'RVYE52', file:'ui_mp.ff' }]),
  ['SC7E52:zm_nuketown', { route:'/api/slice/files/nuketown-load', image:'loadscreen_mp_nuked', disc:'SC7E52', file:'mp_nuked_load.ff' }],
]));
export const mapPreview = id => Object.hasOwn(MAP_PREVIEWS, id) ? MAP_PREVIEWS[id] : null;
export const mapThumbnailUrl = id => mapPreview(id) ? '/api/map-thumbnail/' + encodeURIComponent(id) : null;
const escapeHTML = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function mapPreviewMarkup(map, className = '') {
  const url = mapThumbnailUrl(map.id);
  return `<span class="map-art ${className}"><span class="map-art-fallback">Preview unavailable</span>` +
    (url ? `<img src="${url}" alt="${escapeHTML(map.name)} map preview" loading="lazy" decoding="async" draggable="false">` : '') + '</span>';
}
export function mapPickerMarkup(maps, selected) {
  return '<div class="map-picker" aria-label="Map selection">' + maps.map(map =>
    `<button type="button" class="map-card" data-key="map:${escapeHTML(map.id)}" data-map-choice="${escapeHTML(map.id)}" aria-pressed="${map.id === selected}" aria-label="Select ${escapeHTML(map.name)}" ${map.available===false?'disabled':''}>` +
    mapPreviewMarkup(map) + `<span class="map-card-name">${escapeHTML(menuCaps(map.name))}${map.available===false?' · NOT READY':''}</span></button>`).join('') + '</div>';
}
