// Black Ops Wii high-resolution texture mips (files/highmip.pak). The REL looks
// an image up by "0/%s.hi" or "1/%s.hi" (wii_t5zombie_revf_rel.rel strings,
// "unable to find %s in highmip.pak"); an entry is a 128-byte image header
// (+0 texture type 3, +4 u16 width, +6 u16 height, +8 GX format, +56 data
// bytes) followed by the GX mip chain. The resident zone copy is the low mip
// (Kino world maps are 64x64 there, 256x256 in highmip.pak).
import { decodeGXTexture, gxLevelBytes } from './gx-texture.mjs';

export const HIGHMIP_HEADER_BYTES = 128;
export const highmipNames = imageName => ['0/', '1/'].map(prefix => `${prefix}${imageName}.hi`);

export function readHighmipHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < HIGHMIP_HEADER_BYTES) throw new Error('Truncated highmip entry.');
  const v = new DataView(bytes.buffer, bytes.byteOffset, HIGHMIP_HEADER_BYTES);
  const type = v.getUint32(0), width = v.getUint16(4), height = v.getUint16(6), format = v.getUint8(8), dataBytes = v.getUint32(56);
  if (type !== 3 || !width || !height || width > 2048 || height > 2048 || gxLevelBytes(width, height, format) > dataBytes) throw new Error('Invalid highmip image header.');
  return { width, height, format, dataBytes };
}
export function decodeHighmip(bytes) {
  const h = readHighmipHeader(bytes);
  if (bytes.length !== HIGHMIP_HEADER_BYTES + h.dataBytes) throw new Error('Highmip entry size differs from its header.');
  const top = bytes.subarray(HIGHMIP_HEADER_BYTES, HIGHMIP_HEADER_BYTES + gxLevelBytes(h.width, h.height, h.format));
  return { width: h.width, height: h.height, format: h.format, rgba: decodeGXTexture(top, h.width, h.height, h.format) };
}
