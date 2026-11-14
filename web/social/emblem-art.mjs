// Player-uploaded emblem art. Raster only, size-capped, checked from the
// file bytes rather than the filename. Drawn layers can sit on top.

export const EMBLEM_ART_MAX_BYTES = 32 * 1024;
export const EMBLEM_ART_MAX_EDGE = 256;

const DATA_URL = /^data:image\/(png|jpeg|gif|webp);base64,([a-z0-9+/]+={0,2})$/i;

function readU32(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function pngSize(bytes) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null;
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') return null;
  return { w: readU32(bytes, 16), h: readU32(bytes, 20), mime: 'png' };
}

function gifSize(bytes) {
  if (bytes.length < 10) return null;
  const head = String.fromCharCode(...bytes.slice(0, 6));
  if (head !== 'GIF87a' && head !== 'GIF89a') return null;
  return { w: bytes[6] | (bytes[7] << 8), h: bytes[8] | (bytes[9] << 8), mime: 'gif' };
}

function jpegSize(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xd8) { i += 2; continue; }
    if (marker === 0xd9) return null;
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > bytes.length) return null;
    const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (sof) return { w: (bytes[i + 7] << 8) | bytes[i + 8], h: (bytes[i + 5] << 8) | bytes[i + 6], mime: 'jpeg' };
    i += 2 + len;
  }
  return null;
}

function webpSize(bytes) {
  if (bytes.length < 30) return null;
  if (String.fromCharCode(...bytes.slice(0, 4)) !== 'RIFF' || String.fromCharCode(...bytes.slice(8, 12)) !== 'WEBP') return null;
  const chunk = String.fromCharCode(...bytes.slice(12, 16));
  if (chunk === 'VP8X') {
    return {
      w: 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16),
      h: 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16),
      mime: 'webp',
    };
  }
  if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return { w: (bytes[26] | (bytes[27] << 8)) & 0x3fff, h: (bytes[28] | (bytes[29] << 8)) & 0x3fff, mime: 'webp' };
  }
  if (chunk === 'VP8L' && bytes[20] === 0x2f) {
    const word = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
    return { w: 1 + (word & 0x3fff), h: 1 + ((word >>> 14) & 0x3fff), mime: 'webp' };
  }
  return null;
}

function sizeOf(bytes) {
  return pngSize(bytes) || gifSize(bytes) || jpegSize(bytes) || webpSize(bytes);
}

function withinLimits(info) {
  return !!info && info.w >= 1 && info.h >= 1 && info.w <= EMBLEM_ART_MAX_EDGE && info.h <= EMBLEM_ART_MAX_EDGE;
}

function decodeBase64(b64) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function encodeBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

// Returns a canonical data URL, or '' when the bytes are not a small raster.
export function emblemArtFromBytes(input) {
  const bytes = input instanceof Uint8Array ? input : null;
  if (!bytes || bytes.length < 8 || bytes.length > EMBLEM_ART_MAX_BYTES) return '';
  const info = sizeOf(bytes);
  if (!withinLimits(info)) return '';
  return `data:image/${info.mime};base64,${encodeBase64(bytes)}`;
}

export function acceptEmblemArt(value) {
  if (typeof value !== 'string' || value.length > 50000 || /["'<>\s]/.test(value)) return '';
  const match = DATA_URL.exec(value);
  if (!match) return '';
  let bytes;
  try { bytes = decodeBase64(match[2]); } catch { return ''; }
  const art = emblemArtFromBytes(bytes);
  if (!art) return '';
  const mime = art.slice(11, art.indexOf(';'));
  return mime === match[1].toLowerCase() ? art : '';
}
