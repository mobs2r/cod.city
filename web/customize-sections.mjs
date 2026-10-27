const sections = new Map();
const ID = /^[a-z0-9-]{1,40}$/;

export const SKIN_TONE_PRESETS = Object.freeze([
  Object.freeze({ id: '', name: 'Original', color: '#ffffff' }),
  Object.freeze({ id: '#f3d2b5', name: 'Fair', color: '#f3d2b5' }),
  Object.freeze({ id: '#e0b08a', name: 'Light', color: '#e0b08a' }),
  Object.freeze({ id: '#c68642', name: 'Medium', color: '#c68642' }),
  Object.freeze({ id: '#8d5524', name: 'Tan', color: '#8d5524' }),
  Object.freeze({ id: '#5c3317', name: 'Deep', color: '#5c3317' }),
  Object.freeze({ id: '#3b2213', name: 'Dark', color: '#3b2213' }),
]);

export const customizeSections = Object.freeze({
  register(section) {
    const id = String(section?.id ?? '');
    if (!ID.test(id)) throw new Error('Invalid customize section id');
    if (typeof section.mount !== 'function') throw new Error('Customize section needs mount()');
    const entry = Object.freeze({
      id,
      title: String(section.title || id).slice(0, 40),
      order: Number.isFinite(section.order) ? section.order : 100,
      mount: section.mount,
    });
    sections.set(id, entry);
    return () => { if (sections.get(id) === entry) sections.delete(id); };
  },
  list() {
    return [...sections.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  },
  clear() { sections.clear(); },
});

const PLUGIN_FILES = Object.freeze([
  ['playerColor', 'game/' + 'player-color.mjs'],
  ['crosshairEditor', 'crosshair-editor.mjs'],
  ['crosshairDraw', 'game/' + 'crosshair-draw.mjs'],
  ['crosshairStyle', 'game/' + 'crosshair-style.mjs'],
  ['skinTone', 'game/' + 'skin-tone.mjs'],
  ['cape', 'game/' + 'cape-physics.mjs'],
  ['capeRoot', 'cape-physics.mjs'],
]);

async function optionalModule(relative) {
  try {
    const href = new URL(relative, import.meta.url).href;
    return await import(href);
  } catch {
    return null;
  }
}

export async function detectCustomizePlugins() {
  const found = {};
  for (const [key, relative] of PLUGIN_FILES) found[key] = await optionalModule('./' + relative);
  if (!found.cape && found.capeRoot) found.cape = found.capeRoot;
  return found;
}

function accept(section) {
  return section && ID.test(String(section.id ?? '')) && typeof section.mount === 'function' ? section : null;
}

export function composeCustomizeSections(builtins = [], plugins = {}) {
  const extras = [];
  for (const mod of Object.values(plugins ?? {})) {
    const section = accept(mod?.customizeSection);
    if (section) extras.push(section);
  }
  const byId = new Map();
  for (const section of [...builtins, ...extras, ...customizeSections.list()]) {
    const ok = accept(section);
    if (ok) byId.set(ok.id, ok);
  }
  return [...byId.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || String(a.id).localeCompare(String(b.id)));
}

export function pluginOwns(plugins, key) {
  const section = plugins?.[key]?.customizeSection;
  return !!(section && accept(section));
}
