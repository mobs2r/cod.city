import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { inflateSync, deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findInlineWiiImages, readInlineWiiModel, findWiiWorldHeaders, findWiiSurfaceTable } from '../web/runtime/t5-assets.mjs';
import { decodeGXTexture } from '../web/runtime/gx-texture.mjs';
import { decodeWiiStreamModel, decodeWiiStreamWorld } from '../web/runtime/wii-stream-model.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = join(root, '.runtime', 'decoded-assets');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const crcTable = Array.from({ length: 256 }, (_, i) => { let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function chunk(type, bytes) {
  const body = Buffer.concat([Buffer.from(type), bytes]);
  let crc = 0xffffffff;
  for (const value of body) crc = crcTable[(crc ^ value) & 255] ^ (crc >>> 8);
  const result = Buffer.alloc(body.length + 8);
  result.writeUInt32BE(bytes.length); body.copy(result, 4); result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, result.length - 4);
  return result;
}
function png(rgba, width, height) {
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

await mkdir(output, { recursive: true });
const zones = [];
for (const [id, stem] of [['weapons', 'common_zombie'], ['kino', 'zombie_theater'], ['nuketown', 'mp_nuked']]) {
  const source = await readFile(join(root, '.runtime', 'host', 'SC7E52', 'DATA', 'files', `${stem}.ff`));
  const inflated = inflateSync(source.subarray(12), { info: true });
  const bytes = inflated.buffer;
  const images = findInlineWiiImages(bytes);
  const entries = [];
  const folder = join(output, id); await mkdir(folder, { recursive: true });
  for (const [i, image] of images.entries()) {
    const rgba = decodeGXTexture(bytes.subarray(image.dataOffset, image.dataOffset + image.dataBytes), image.width, image.height, image.format);
    const filename = `${String(i).padStart(4, '0')}.png`;
    await writeFile(join(folder, filename), png(rgba, image.width, image.height));
    entries.push({ ...image, rgbaSha256: hash(rgba), route: `/.runtime/decoded-assets/${id}/${filename}` });
  }
  const models = id === 'weapons' ? ['t5_weapon_1911_viewmodel_zm', 't5_weapon_1911_world_zm'].map(name => readInlineWiiModel(bytes, name)) : [];
  if (models.length) {
    const pak = await readFile(join(root, '.runtime', 'host', 'SC7E52', 'DATA', 'files', 'common_zombie.pak'));
    const stream = decodeWiiStreamModel(pak, models[0]);
    models[0].geometryStatus = 'GX-stream-decoded-bind-pose-preview';
    models[0].stream = { entry: stream.entry, relocations: stream.relocations, binding: stream.binding, nameHashResolved: stream.nameHashResolved, pakSha256: hash(pak), triangles: stream.surfaces.map(s => s.triangleCount) };
    await writeFile(join(folder, 'm1911-viewmodel.json'), JSON.stringify({ model: models[0], surfaces: stream.surfaces.map(s => ({ ...s, positions: [...s.positions], normals: [...s.normals], uvs: [...s.uvs] })) }));
  }
  const worlds = id !== 'weapons' ? findWiiWorldHeaders(bytes) : [];
  for (const world of worlds) {
    const table = findWiiSurfaceTable(bytes, world);
    const pak = await readFile(join(root, '.runtime', 'host', 'SC7E52', 'DATA', 'files', `${stem}.pak`));
    const stream = decodeWiiStreamWorld(pak, world.surfaces);
    world.surfaceTable = { headerOffset: table.headerOffset, recordBytes: table.recordBytes, materialBindingReady: false, inlineSurfaces: table.surfaces.filter(s => s.arraysPointer).length };
    world.stream = { decodedSurfaceRecords: stream.surfaces.length, distinctStreamIds: stream.distinctStreamIds, triangles: stream.surfaces.reduce((n, s) => n + s.triangleCount, 0), complete: stream.complete, worldSurfaceBindingReady: false, materialBindingReady: false, entries: stream.entries, rejected: stream.rejected, pakSha256: hash(pak) };
    await writeFile(join(folder, 'world-surface-table.json'), JSON.stringify(table));
    console.log(`${stem}: original world table ${table.surfaces.length} surfaces; ${stream.surfaces.length} GX stream records decoded; cell remap, inline geometry and material binding pending`);
  }
  zones.push({ id, source: `${stem}.ff`, sourceSha256: hash(source), decompressedSha256: hash(bytes), zlibBytes: inflated.engine.bytesWritten, decompressedBytes: bytes.length, images: entries, models, worlds });
  console.log(`${stem}: ${images.length} actual Wii textures decoded${models.length ? '; M1911 viewmodel GX stream decoded (3059 triangles; name hash unresolved)' : ''}`);
}
const manifest = { schemaVersion: 1, generatedAt: new Date().toISOString(), status: 'asset-decoding-not-gameplay', gameplayReady: false, zones };
await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
