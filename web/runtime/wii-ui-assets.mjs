import { GX_FORMATS, gxLevelBytes } from './gx-texture.mjs';
// MW3 Wii's serialized 92-byte GfxImage, verified against retail loading art.
// Pointer aliases and external image data are deliberately not guessed.
export function findInlineMW3Images(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), images = [];
  for (let h = 0; h + 93 < bytes.length; h++) {
    if (bytes[h] !== 255 || v.getUint32(h) !== 0xffffffff || v.getUint32(h + 72) !== 0xffffffff || v.getUint32(h + 88) !== 0xffffffff) continue;
    const width = v.getUint16(h + 4), height = v.getUint16(h + 6), format = bytes[h + 8], dataBytes = v.getUint32(h + 60);
    if (!GX_FORMATS[format] || !width || !height || width > 2048 || height > 2048 || width !== v.getUint16(h + 64) || height !== v.getUint16(h + 66) || dataBytes < gxLevelBytes(width, height, format) || dataBytes > 16 * 1024 * 1024) continue;
    let end = h + 92;
    while (end < Math.min(bytes.length, h + 350) && bytes[end] >= 32 && bytes[end] <= 126) end++;
    if (end === h + 92 || bytes[end] || end + 1 + dataBytes > bytes.length) continue;
    const name = new TextDecoder().decode(bytes.subarray(h + 92, end));
    if (!/^[~a-zA-Z0-9_./+-]+$/.test(name)) continue;
    images.push({name, headerOffset:h, dataOffset:end + 1, dataBytes, width, height, format});
    h = end + dataBytes;
  }
  return images;
}
