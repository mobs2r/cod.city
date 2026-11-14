// Bare-skin tint shared by the first-person hands and the third-person body.
// Gloves, sleeves, and glove-fill shells stay on their own materials.
import { GLOVE_MATERIAL } from '../player-gloves.mjs';

export const SKIN_PRESETS = Object.freeze([
  { id: 'porcelain', name: 'Porcelain', hex: '#f3d4c2' },
  { id: 'fair', name: 'Fair', hex: '#efc2a0' },
  { id: 'light', name: 'Light', hex: '#e0ac80' },
  { id: 'medium', name: 'Medium', hex: '#c68642' },
  { id: 'olive', name: 'Olive', hex: '#b08460' },
  { id: 'tan', name: 'Tan', hex: '#8d5524' },
  { id: 'brown', name: 'Brown', hex: '#6b4423' },
  { id: 'deep', name: 'Deep', hex: '#4a3124' },
  { id: 'rich', name: 'Rich', hex: '#3b2418' },
  { id: 'ebony', name: 'Ebony', hex: '#2a1a12' },
].map(Object.freeze));

const SKIN_WORD = /skin|flesh|face|bare/;
const ARM_WORD = /(?:^|[_\s/])(?:arm|forearm|wrist)(?:$|[_\s/\d])/;
const GLOVE_WORD = /glove|sleeve|gauntlet/;
const targets = new Set();

// #rrggbb, a preset id, or a 24-bit integer. Empty and default clear the tint.
// 0 is black, not a clear. Invalid input returns undefined.
export function skinToneHex(value) {
  if (value == null || value === '' || value === 'default' || value === 'original') return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff) return '#' + value.toString(16).padStart(6, '0');
  const text = String(value).trim().toLowerCase();
  if (text === 'default' || text === 'original') return null;
  const preset = SKIN_PRESETS.find(row => row.id === text || row.hex === text);
  if (preset) return preset.hex;
  const body = text.startsWith('#') ? text.slice(1) : text.startsWith('0x') ? text.slice(2) : text;
  if (/^[0-9a-f]{6}$/.test(body) && (text.startsWith('#') || text.startsWith('0x') || /^[0-9a-f]{6}$/.test(text))) return '#' + body;
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    if (Number.isInteger(n) && n >= 0 && n <= 0xffffff) return '#' + n.toString(16).padStart(6, '0');
  }
  return undefined;
}

export function packSkinTone(value) {
  const hex = skinToneHex(value);
  if (!hex) return null;
  return Number.parseInt(hex.slice(1), 16);
}

function surfaceText(surface) {
  return `${surface?.material ?? ''} ${surface?.name ?? ''} ${surface?.texture ?? ''} ${surface?.mask ?? ''}`.toLowerCase();
}

// part === 'skin' is the face (and bare hands) after the geometric split.
// The CIA face shares the camo atlas name with the jacket, so a camo-only
// reject would miss it. Glove shells and clothing parts never qualify.
export function isSkinSurface(surface) {
  if (!surface || surface.gloveFill) return false;
  if (surface.part === 'gloves' || surface.part === 'uniform' || surface.part === 'hood' || surface.part === 'helmet' || surface.part === 'gear' || surface.part === 'eyes') return false;
  const name = surfaceText(surface);
  const material = String(surface.material ?? '');
  if (surface.retailHand) {
    if (GLOVE_WORD.test(name) || GLOVE_MATERIAL.test(material) || /cloth|uniform|camo|gear/.test(name)) return false;
    return SKIN_WORD.test(name) || ARM_WORD.test(name);
  }
  if (surface.part === 'skin') {
    if (GLOVE_WORD.test(name) && !SKIN_WORD.test(name)) return false;
    return true;
  }
  if (!name.trim()) return false;
  if (GLOVE_MATERIAL.test(material) || GLOVE_WORD.test(name)) return false;
  return SKIN_WORD.test(name);
}

// Keep pores and shadows. The tint pulls the albedo toward the chosen tone
// without replacing the texture.
export function configureSkinTone(THREE, material) {
  const uniforms = { skinTone: { value: new THREE.Color('#ffffff') }, skinAmount: { value: 0 } };
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey?.bind(material);
  material.onBeforeCompile = shader => {
    previous?.(shader);
    Object.assign(shader.uniforms, uniforms);
    if (!shader.fragmentShader.includes('uniform vec3 skinTone')) shader.fragmentShader = `uniform vec3 skinTone;\nuniform float skinAmount;\n${shader.fragmentShader}`;
    if (!shader.fragmentShader.includes('skinLit')) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float skinLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
      vec3 skinLit = skinTone * (0.42 + skinLuma * 0.95);
      diffuseColor.rgb = mix(diffuseColor.rgb, skinLit, skinAmount * 0.68);`);
    }
  };
  material.customProgramCacheKey = () => `cod-city-skin-tone-v1:${previousKey?.() ?? ''}`;
  const apply = tone => {
    const hex = skinToneHex(tone);
    if (!hex) { uniforms.skinAmount.value = 0; return; }
    uniforms.skinTone.value.set(hex);
    uniforms.skinAmount.value = 1;
  };
  material.userData.applySkinTone = apply;
  return apply;
}

export function applySkinTone(root, tone) {
  if (root?.userData?.zombie === true || root?.userData?.kind === 'zombie') return;
  root?.traverse?.(node => {
    const list = node.material ? (Array.isArray(node.material) ? node.material : [node.material]) : [];
    for (const material of list) material?.userData?.applySkinTone?.(tone);
  });
  root?.userData?.setSkinTone?.(tone);
}

export function registerSkinTarget(fn) {
  if (typeof fn !== 'function') return () => {};
  targets.add(fn);
  return () => targets.delete(fn);
}

export function notifySkinTargets(tone) {
  for (const fn of targets) fn(tone);
}
