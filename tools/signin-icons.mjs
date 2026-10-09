// Build code-native SVG masks around supplied logos. Embedded PNG bytes remain
// unchanged: no generated logos, recoloring or provider credential handling.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
export function decodeReferencePNG(bytes) {
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('PNG reference required.');
  let width, height, channels, offset = 8; const parts = [];
  while (offset + 12 <= bytes.length) {
    const size = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8), start = offset + 8;
    if (start + size + 4 > bytes.length) throw Error('Truncated PNG reference.');
    if (type === 'IHDR') {
      width = bytes.readUInt32BE(start); height = bytes.readUInt32BE(start + 4);
      channels = bytes[start + 9] === 2 ? 3 : bytes[start + 9] === 6 ? 4 : 0;
      if (size !== 13 || !width || !height || width > 2048 || height > 2048 || bytes[start + 8] !== 8 || !channels || bytes[start + 10] || bytes[start + 11] || bytes[start + 12]) throw Error('Unsupported reference PNG layout.');
    }
    if (type === 'IDAT') parts.push(bytes.subarray(start, start + size));
    offset = start + size + 4;
    if (type === 'IEND') break;
  }
  if (!channels || !parts.length) throw Error('Missing PNG data.');
  const stride = width * channels, raw = inflateSync(Buffer.concat(parts), { maxOutputLength: height * (stride + 1) });
  if (raw.length !== height * (stride + 1)) throw Error('Invalid reference PNG length.');
  const pixels = new Uint8Array(width * height * channels);
  const paeth = (a, b, c) => { const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c); return da <= db && da <= dc ? a : db <= dc ? b : c; };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]; if (filter > 4) throw Error('Invalid PNG filter.');
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x, a = x >= channels ? pixels[i - channels] : 0, b = y ? pixels[i - stride] : 0, c = y && x >= channels ? pixels[i - stride - channels] : 0;
      pixels[i] = (raw[y * (stride + 1) + x + 1] + [0, a, b, Math.floor((a + b) / 2), paeth(a, b, c)][filter]) & 255;
    }
  }
  return { width, height, channels, pixels };
}
export function referenceIconSVG(bytes, { crop, seeds = [], contour = null, soften = false }) {
  const { width, height, channels, pixels } = decodeReferencePNG(bytes);
  const [cx, cy, cw, ch] = crop;
  if (![cx, cy, cw, ch].every(Number.isInteger) || cx < 0 || cy < 0 || cw < 1 || ch < 1 || cx + cw > width || cy + ch > height) throw Error('Invalid logo crop.');
  const removed = new Uint8Array(width * height), queue = new Uint32Array(width * height); let head = 0, tail = 0;
  const background = i => { const j = i * channels, r = pixels[j], g = pixels[j + 1], b = pixels[j + 2]; return Math.min(r, g, b) >= 214 && Math.max(r, g, b) - Math.min(r, g, b) <= 5; };
  const visit = (x, y) => { if (x < 0 || x >= width || y < 0 || y >= height) return; const i = y * width + x; if (!removed[i] && background(i)) { removed[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x++) { visit(x, 0); visit(x, height - 1); }
  for (let y = 0; y < height; y++) { visit(0, y); visit(width - 1, y); }
  for (const [x, y] of seeds) visit(x, y);
  while (head < tail) { const i = queue[head++], x = i % width, y = Math.floor(i / width); visit(x - 1, y); visit(x + 1, y); visit(x, y - 1); visit(x, y + 1); }
  const path = [];
  for (let y = cy; y < cy + ch; y++) {
    for (let x = cx; x < cx + cw;) {
      if (removed[y * width + x]) { x++; continue; }
      const start = x; while (x < cx + cw && !removed[y * width + x]) x++;
      path.push(`M${start} ${y}h${x - start}v1H${start}Z`);
    }
  }
  // Smooth geometric silhouettes avoid tracing the baked checkerboard's pixels.
  // The irregular PSN silhouette gets a small alpha-only erosion/feather instead;
  // none of these filters blur or recolor the embedded logo artwork.
  if (contour && !['steam', 'orb'].includes(contour)) throw Error('Invalid logo contour.');
  const shape = contour === 'steam' ? '<rect x="220" y="26" width="461" height="466" rx="65"/>' : contour === 'orb' ? '<circle cx="267" cy="157" r="143"/>' : `<path d="${path.join('')}"/>`;
  const definitions = soften ? `<filter id="edge" x="-5%" y="-5%" width="110%" height="110%"><feMorphology operator="erode" radius="1.8"/><feGaussianBlur stdDeviation=".65"/></filter><mask id="logo" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}"><g fill="white" filter="url(#edge)">${shape}</g></mask>` : `<clipPath id="logo">${shape}</clipPath>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${cx} ${cy} ${cw} ${ch}"><defs>${definitions}</defs><image width="${width}" height="${height}" ${soften ? 'mask' : 'clip-path'}="url(#logo)" xlink:href="data:image/png;base64,${bytes.toString('base64')}"/></svg>`;
}
export async function buildSignInIcons(paths) {
  if (paths.length !== 3) throw Error('Supply PSN, Steam and Windows reference paths.');
  const out = fileURLToPath(new URL('../web/assets/signin/', import.meta.url)); await mkdir(out, { recursive: true });
  const icons = [{ id: 'psn', crop: [95, 0, 448, 426], seeds: [[472, 282], [364, 18]], soften: true }, { id: 'steam', crop: [215, 22, 474, 474], contour: 'steam' }, { id: 'windows-live', crop: [119, 8, 296, 298], contour: 'orb' }];
  const manifest = { schema: 1, provenance: 'user-supplied-reference', processing: 'unchanged PNG embedded inside background mask and crop', entries: [] };
  for (const [i, icon] of icons.entries()) {
    const bytes = await readFile(paths[i]), svg = referenceIconSVG(bytes, icon);
    await writeFile(join(out, icon.id + '.svg'), svg);
    manifest.entries.push({ id: icon.id, sourceSha256: createHash('sha256').update(bytes).digest('hex'), svgSha256: createHash('sha256').update(svg).digest('hex'), crop: icon.crop, contour: icon.contour ?? 'alpha-feathered' });
  }
  await writeFile(join(out, 'provenance.json'), JSON.stringify(manifest, null, 2) + '\n'); return manifest;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await buildSignInIcons(process.argv.slice(2)), null, 2));
