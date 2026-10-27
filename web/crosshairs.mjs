import { KENNEY_CROSSHAIRS } from './ui/crosshairs/catalog.mjs';
import { readCustomization, saveCustomization } from './customization.mjs';

export const CLASSIC_CROSSHAIR = Object.freeze({ id: 'classic', name: 'Classic', route: '' });
export const CROSSHAIRS = Object.freeze([CLASSIC_CROSSHAIR, ...KENNEY_CROSSHAIRS.map(item => Object.freeze(item))]);
const byId = new Map(CROSSHAIRS.map(item => [item.id, item]));
export const crosshairById = id => byId.get(id) || CLASSIC_CROSSHAIR;

export function readCrosshair(storage) {
  return crosshairById(readCustomization(storage).crosshair);
}

export function writeCrosshair(storage, id) {
  const current = readCustomization(storage);
  return saveCustomization(storage, { ...current, crosshair: crosshairById(id).id });
}

// The procedural bars stay the default. An image choice hides those bars.
export function applyCrosshair(doc = globalThis.document, storage = globalThis.localStorage) {
  if (!doc?.documentElement) return CLASSIC_CROSSHAIR;
  const choice = readCrosshair(storage);
  doc.documentElement.dataset.cityCrosshair = choice.id;
  if (choice.route) doc.documentElement.style.setProperty('--city-crosshair', `url("${choice.route}")`);
  else doc.documentElement.style.removeProperty('--city-crosshair');
  if (doc.head && !doc.querySelector('link[data-city-crosshair]')) {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('./crosshair.css', import.meta.url).href;
    link.dataset.cityCrosshair = '';
    doc.head.append(link);
  }
  return choice;
}
