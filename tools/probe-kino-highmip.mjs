import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { createNativeMaterialReader } from '../web/runtime/native-world.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { wiiPakNameHash } from '../web/runtime/wii-animation.mjs';
import { highmipNames, decodeHighmip } from '../web/runtime/native-highmip.mjs';

// Kino world textures' high-resolution mips in files/highmip.pak: every image
// the GfxWorld surfaces' materials reference, looked up by the REL's
// "0/%s.hi" / "1/%s.hi" names, decoded, and recorded as hash-locked ranges.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const hash = b => createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
const images = [];
try {
  db.installFileTable(fst);
  for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
  const mem = db.memory, dv = (a, n) => { const b = mem.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  const world = db.findAsset(17, 'maps/zombie_theater.d3dbsp').address, w = dv(world, 1064), count = w.getUint32(24), surfaces = w.getUint32(764);
  const materials = createNativeMaterialReader(mem, { tolerant: true });
  for (let i = 0; i < count; i++) materials.material(dv(surfaces + i * 64, 64).getUint32(20));
  const pakBytes = await readFile(new URL('files/highmip.pak', host)), pak = new Map(readWiiPak(pakBytes).map(e => [e.key, e]));
  for (const image of materials.images.values()) {
    for (const name of highmipNames(image.name)) {
      const key = wiiPakNameHash(name), entry = pak.get(key); if (!entry) continue;
      const payload = pakBytes.subarray(entry.offset, entry.offset + entry.size), decoded = decodeHighmip(payload);
      if (decoded.format !== image.format || decoded.width < image.width || decoded.height < image.height) throw new Error(`${name} does not upgrade its resident image.`);
      images.push({ image: image.name, name, file: 'highmip.pak', key, offset: entry.offset, size: entry.size, sha256: hash(payload), width: decoded.width, height: decoded.height, resident: [image.width, image.height], format: decoded.format });
      break;
    }
  }
} finally { db.dispose?.(); }
const report = { status: 'original-kino-highmips-verified', images: images.sort((a, b) => a.image.localeCompare(b.image)), gameplayReady: false };
await writeFile(new URL('.runtime/database-subset-wasm/highmip-probe.json', root), JSON.stringify(report, null, 2) + '\n');
console.log(`Kino highmips: ${images.length} world images upgraded (${images.reduce((n, i) => n + i.size, 0)} bytes).`);
