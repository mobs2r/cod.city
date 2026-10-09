import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { inflateSync, deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { findInlineWiiImages } from '../web/runtime/t5-assets.mjs';
import { decodeGXTexture, gxLevelBytes } from '../web/runtime/gx-texture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const crcTable = Array.from({ length: 256 }, (_, i) => { let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function chunk(type, bytes) {
  const body = Buffer.concat([Buffer.from(type), bytes]), result = Buffer.alloc(body.length + 8);
  let crc = 0xffffffff; for (const value of body) crc = crcTable[(crc ^ value) & 255] ^ (crc >>> 8);
  result.writeUInt32BE(bytes.length); body.copy(result, 4); result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, result.length - 4); return result;
}
export function encodePNG(rgba, width, height) {
  if (rgba.length !== width * height * 4) throw new Error('Invalid RGBA dimensions.');
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
// MW3's loadscreen GfxImage has a 92-byte record rather than T5's 84.
// This deliberately supports only the named, validated inline loading artwork.
export function mw3Loadscreen(bytes, name) {
  const n = Buffer.from(bytes).indexOf(name + '\0'), h = n - 92;
  if (h < 0) throw new Error('MW3 loadscreen absent.');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = v.getUint16(h + 4), height = v.getUint16(h + 6), format = bytes[h + 8], dataBytes = v.getUint32(h + 60), dataOffset = n + name.length + 1;
  if (v.getUint32(h) !== 0xffffffff || v.getUint32(h + 72) !== 0xffffffff || v.getUint32(h + 88) !== 0xffffffff ||
      width !== v.getUint16(h + 64) || height !== v.getUint16(h + 66) || format !== 14 ||
      dataBytes !== gxLevelBytes(width, height, format) || dataOffset + dataBytes > bytes.length) throw new Error('Invalid MW3 loadscreen record.');
  return { name, headerOffset: h, width, height, format, dataBytes, dataOffset };
}
export async function buildChannelArt(reference) {
  const output = join(root, '.runtime', 'channel-art'); await mkdir(output, { recursive: true });
  const entries = [];
  for (const [id, source, file, name] of [
    ['kino', 'SC7E52', 'zombie_theater_load.ff', 'loadscreen_zombie_theater'],
    ['nuketown', 'SC7E52', 'mp_nuked_load.ff', 'loadscreen_mp_nuked'],
    ['underground', 'SM8E52', 'mp_underground_load.ff', 'loadscreen_mp_underground'],
    ['campaign', 'SC7E52', 'frontend.ff', 'vorkuta'],
  ]) {
    const original = await readFile(join(root, '.runtime', 'host', source, 'DATA', 'files', file));
    const envelope = parseFastfileEnvelope(original), bytes = inflateSync(original.subarray(envelope.zlibOffset));
    const image = source === 'SM8E52' ? mw3Loadscreen(bytes, name) : findInlineWiiImages(bytes).find(image => image.name === name);
    if (!image) throw new Error(`Original artwork ${name} absent.`);
    const rgba = decodeGXTexture(bytes.subarray(image.dataOffset, image.dataOffset + image.dataBytes), image.width, image.height, image.format);
    const png = encodePNG(rgba, image.width, image.height); await writeFile(join(output, id + '.png'), png);
    entries.push({ id, source, file, sourceSha256: hash(original), ...image, rgbaSha256: hash(rgba), pngSha256: hash(png), route: '/api/channel-art/' + id });
  }
  if (reference) await copyFile(reference, join(output, 'zombies-reference.png'));
  const supplied = await readFile(join(output, 'zombies-reference.png')).catch(() => null);
  if (supplied) entries.push({ id: 'zombies-reference', source: 'user-supplied-reference', pngSha256: hash(supplied), route: '/api/channel-art/zombies-reference' });
  const manifest = { schema: 1, status: 'local-source-menu-art', gameplayReady: false, entries };
  await writeFile(join(root, 'build', 'channel-art.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(JSON.stringify(await buildChannelArt(process.argv[2]), null, 2));
