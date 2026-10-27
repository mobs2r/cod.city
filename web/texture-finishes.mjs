import { TEXTURE_FINISHES as RAW } from './finishes/catalog.mjs';
import { sha256Hex } from './runtime/slice-loader.mjs';

export const TEXTURE_FINISHES = Object.freeze(RAW.map(finish => Object.freeze({
  id: finish.id, name: finish.name, palette: Object.freeze(finish.palette), fallback: finish.fallback,
  tiling: finish.tiling, metalness: finish.metalness, maps: finish.maps, source: finish.source, library: finish.library,
  available: true, textured: true,
})));
const byId = new Map(TEXTURE_FINISHES.map(finish => [finish.id, finish]));
export const textureFinish = id => byId.get(String(id || '')) || null;

export function createFlatFinishTexture(THREE, hex = '#6b6258') {
  const value = Number.parseInt(String(hex).replace('#', ''), 16);
  const data = new Uint8Array([(value >> 16) & 255, (value >> 8) & 255, value & 255, 255]);
  const texture = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  texture.userData.cityTiling = 1;
  return texture;
}

function solidMap(THREE, amount) {
  const byte = Math.max(0, Math.min(255, Math.round((Number.isFinite(amount) ? amount : .35) * 255)));
  const texture = new THREE.DataTexture(new Uint8Array([byte, byte, byte, 255]), 1, 1, THREE.RGBAFormat);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

async function mapTexture(THREE, asset, color, fetchImpl) {
  const response = await fetchImpl(asset.route);
  if (!response.ok) throw Error('Finish map unavailable');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (await sha256Hex(bytes) !== asset.sha256) throw Error('Finish map hash mismatch');
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
  const texture = new THREE.Texture(bitmap);
  texture.userData.bitmap = bitmap;
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.flipY = false;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

// Colour-only finishes never come through here. A failed map drops the whole
// set back to one flat colour so the gun still paints.
export async function loadTextureFinish(THREE, finish, fetchImpl = fetch) {
  const opened = [];
  const close = () => { for (const texture of opened) { texture.userData?.bitmap?.close?.(); texture.dispose(); } };
  try {
    const color = await mapTexture(THREE, finish.maps.color, true, fetchImpl); opened.push(color);
    color.userData.cityTiling = finish.tiling || 1;
    const normal = await mapTexture(THREE, finish.maps.normal, false, fetchImpl); opened.push(normal);
    const roughness = await mapTexture(THREE, finish.maps.roughness, false, fetchImpl); opened.push(roughness);
    const metalness = finish.maps.metalness ? await mapTexture(THREE, finish.maps.metalness, false, fetchImpl) : solidMap(THREE, finish.metalness);
    opened.push(metalness);
    return { color, pbr: { normal, roughness, metalness }, resources: opened };
  } catch {
    close();
    const color = createFlatFinishTexture(THREE, finish.fallback || finish.palette?.[1]);
    return { color, pbr: null, resources: [color] };
  }
}
