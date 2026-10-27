import { PAD_GLYPHS } from './ui/prompts/catalog.mjs';

// Standard mapping puts the bottom face button on index 0. Switch prints B there,
// PlayStation prints cross, Xbox prints A. An unrecognized pad keeps the Xbox labels.
export function padFamilyFromId(id = '') {
  const text = String(id || '');
  if (/dualsense|playstation\s*5|\bps5\b/i.test(text)) return 'playstation';
  if (/dualshock|playstation|\bps4\b|054c|wireless controller/i.test(text)) return 'playstation4';
  if (/switch|nintendo|057e/i.test(text)) return 'switch';
  if (/xbox|xinput|x-box|045e/i.test(text)) return 'xbox';
  if (text) return 'xbox';
  return 'keyboard';
}

const SLOTS = ['a', 'b', 'plus', 'minus'];

export function applyPadFamily(doc, family) {
  const body = doc?.body;
  if (!body) return 'keyboard';
  if (!body.dataset) body.dataset = {};
  const name = family === 'wii' ? 'wii' : PAD_GLYPHS[family] ? family : 'keyboard';
  body.dataset.padFamily = name;
  const root = doc.documentElement;
  const glyphs = PAD_GLYPHS[name];
  if (root?.style?.setProperty) for (const slot of SLOTS) {
    const variable = '--pad-glyph-' + slot;
    if (glyphs?.[slot]) root.style.setProperty(variable, `url("${glyphs[slot]}")`);
    else root.style.removeProperty(variable);
  }
  return name;
}
