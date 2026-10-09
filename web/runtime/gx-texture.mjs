// GX tiled texture decoding. Format behavior cross-checked against Dolphin's
// TextureDecoder_Generic.cpp and TextureDecoder_Util.h; no emulator is run.
export const GX_FORMATS = Object.freeze({ 0: 'I4', 1: 'I8', 2: 'IA4', 3: 'IA8', 4: 'RGB565', 5: 'RGB5A3', 6: 'RGBA8', 9: 'CI8', 14: 'CMPR' });
const TILES = { 0: [8, 8, 32], 1: [8, 4, 32], 2: [8, 4, 32], 3: [4, 4, 32], 4: [4, 4, 32], 5: [4, 4, 32], 6: [4, 4, 64], 9: [8, 4, 32], 14: [8, 8, 32] };
const expand5 = n => (n << 3) | (n >> 2);
const expand6 = n => (n << 2) | (n >> 4);
const rgb565 = n => [expand5(n >> 11), expand6((n >> 5) & 63), expand5(n & 31), 255];

export function gxLevelBytes(width, height, format) {
  const tile = TILES[format];
  if (!tile) throw new Error(`Unsupported GX texture format ${format}.`);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 4096 || height > 4096) throw new Error('Invalid GX texture dimensions.');
  return Math.ceil(width / tile[0]) * Math.ceil(height / tile[1]) * tile[2];
}

export function decodeGXTexture(value, width, height, format, { palette, paletteFormat } = {}) {
  if (format === 9) return decodeCI8PaletteTexture(value, width, height, palette, paletteFormat);
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  const needed = gxLevelBytes(width, height, format);
  if (bytes.length < needed) throw new Error(`Truncated ${GX_FORMATS[format]} texture: needs ${needed} bytes, has ${bytes.length}.`);
  const rgba = new Uint8Array(width * height * 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [tw, th, tileBytes] = TILES[format];
  const put = (x, y, color) => { if (x < width && y < height) rgba.set(color, (y * width + x) * 4); };
  let cursor = 0;
  for (let ty = 0; ty < height; ty += th) for (let tx = 0; tx < width; tx += tw, cursor += tileBytes) {
    if (format === 14) {
      for (let sub = 0; sub < 4; sub++) {
        const offset = cursor + sub * 8;
        const c0 = view.getUint16(offset, false), c1 = view.getUint16(offset + 2, false);
        const a = rgb565(c0), b = rgb565(c1);
        const mix = (wa, wb, shift, alpha) => [...a.slice(0, 3).map((v, i) => (wa * v + wb * b[i]) >> shift), alpha];
        const colors = c0 > c1 ? [a, b, mix(5, 3, 3, 255), mix(3, 5, 3, 255)] : [a, b, mix(1, 1, 1, 255), mix(1, 1, 1, 0)];
        for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) put(tx + (sub & 1) * 4 + x, ty + (sub >> 1) * 4 + y, colors[(bytes[offset + 4 + y] >> (6 - x * 2)) & 3]);
      }
      continue;
    }
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const i = y * tw + x;
      let color;
      if (format === 0) { const v = ((bytes[cursor + (i >> 1)] >> ((1 - (i & 1)) * 4)) & 15) * 17; color = [v, v, v, v]; }
      if (format === 1) { const v = bytes[cursor + i]; color = [v, v, v, v]; }
      if (format === 2) { const v = bytes[cursor + i]; color = [(v & 15) * 17, (v & 15) * 17, (v & 15) * 17, (v >> 4) * 17]; }
      if (format === 3) { const a = bytes[cursor + i * 2], v = bytes[cursor + i * 2 + 1]; color = [v, v, v, a]; }
      if (format === 4) color = rgb565(view.getUint16(cursor + i * 2, false));
      if (format === 5) {
        const v = view.getUint16(cursor + i * 2, false);
        const alpha = (v >> 12) & 7;
        color = v & 0x8000 ? [expand5((v >> 10) & 31), expand5((v >> 5) & 31), expand5(v & 31), 255] : [((v >> 8) & 15) * 17, ((v >> 4) & 15) * 17, (v & 15) * 17, (alpha << 5) | (alpha << 2) | (alpha >> 1)];
      }
      if (format === 6) color = [bytes[cursor + i * 2 + 1], bytes[cursor + 32 + i * 2], bytes[cursor + 33 + i * 2], bytes[cursor + i * 2]];
      put(tx + x, ty + y, color);
    }
  }
  return rgba;
}

// CI8 uses the original GX TLUT object, never an invented grayscale palette.
export function decodeCI8PaletteTexture(pixels, width, height, palette, paletteFormat) {
  const needed = gxLevelBytes(width, height, 9);
  if (!(pixels instanceof Uint8Array) || pixels.length < needed || !(palette instanceof Uint8Array) || palette.length < 2 || palette.length > 512 || palette.length % 2 || ![0, 1, 2].includes(paletteFormat)) throw Error('Invalid original CI8 texture or TLUT.');
  const pv = new DataView(palette.buffer, palette.byteOffset, palette.length), rgba = new Uint8Array(width * height * 4);
  let cursor = 0;
  for (let ty = 0; ty < height; ty += 4) for (let tx = 0; tx < width; tx += 8) for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) {
    const index = pixels[cursor++];
    if (index * 2 + 2 > palette.length) throw Error('Original CI8 palette index is out of range.');
    const n = pv.getUint16(index * 2); let color;
    if (paletteFormat === 0) color = [n & 255, n & 255, n & 255, n >>> 8];
    else if (paletteFormat === 1) color = rgb565(n);
    else if (n & 0x8000) color = [expand5((n >>> 10) & 31), expand5((n >>> 5) & 31), expand5(n & 31), 255];
    else { const a = (n >>> 12) & 7; color = [((n >>> 8) & 15) * 17, ((n >>> 4) & 15) * 17, (n & 15) * 17, (a << 5) | (a << 2) | (a >>> 1)]; }
    if (tx + x < width && ty + y < height) rgba.set(color, ((ty + y) * width + tx + x) * 4);
  }
  return rgba;
}
