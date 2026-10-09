// Original transparent downloads, copied unchanged. No background-removal step.
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { decodeReferencePNG } from './signin-icons.mjs';
const icons = [
  { id: 'windows-live', url: 'https://www.freeiconspng.com/uploads/windows-logo-orb-png-20.png', source: 'https://www.freeiconspng.com/img/25386' },
  { id: 'psn', url: 'https://www.freepnglogos.com/uploads/playstation-png-logo/ps3-and-ps4-network-playstation-png-logo-11.png', source: 'https://www.freepnglogos.com/pics/playstation-png-logo-pic' },
];
const folder = new URL('../web/assets/signin/', import.meta.url), entries = [];
for (const icon of icons) {
  const response = await fetch(icon.url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error(`${icon.id}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer()), image = decodeReferencePNG(bytes);
  if (image.channels !== 4) throw Error(`${icon.id}: download is not RGBA; do not substitute a cutout.`);
  let transparent = 0, opaque = 0;
  for (let i = 3; i < image.pixels.length; i += 4) { if (image.pixels[i] === 0) transparent++; if (image.pixels[i] === 255) opaque++; }
  if (!transparent || !opaque) throw Error(`${icon.id}: meaningful transparency not present.`);
  await writeFile(new URL(icon.id + '.png', folder), bytes);
  entries.push({ ...icon, sha256: createHash('sha256').update(bytes).digest('hex'), width: image.width, height: image.height, transparentPixels: transparent, processing: 'unchanged download', usage: 'third-party logo collection; trademark restrictions apply; production usage not established' });
}
await writeFile(new URL('downloads.json', folder), JSON.stringify({ schema: 1, entries }, null, 2) + '\n');
console.log(JSON.stringify(entries.map(({id,width,height,transparentPixels})=>({id,width,height,transparentPixels}))));
