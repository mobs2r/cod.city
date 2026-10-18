// Private local-file diagnostic input. Never publish this output or commit assets.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const output = process.argv[2];
if (!output) throw Error('Specify a private local output path.');
const base = new URL('../.runtime/customization/', import.meta.url), files = {};
const catalog = JSON.parse(await readFile(new URL('catalog.json', base)));
const wanted = new Set(['m1911_zm', 'mp5k_zm', 'mp40_zm', 'ray_gun_zm', 'galil_zm', 'aug_acog_zm']);
catalog.weapons = catalog.weapons.filter(w => wanted.has(w.id));
catalog.players = catalog.players.filter(p => p.id === 'c_usa_cia_mp_body_standard');
catalog.heads = []; catalog.finishes = [{ id: 'standard', name: 'Standard', available: true }];
async function add(route, sha256, extension) {
  if (files[route]) return;
  if (!/^\/api\/customization\/files\/[\w-]+$/.test(route)) throw Error('Unexpected fixture route.');
  const bytes = await readFile(new URL(route.split('/').pop() + extension, base));
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw Error('Source hash mismatch: ' + route);
  files[route] = bytes.toString('base64');
}
for (const asset of [...catalog.weapons, ...catalog.players]) {
  await add(asset.route, asset.sha256, '.json');
  for (const texture of asset.textures ?? [{ route: asset.textureRoute, sha256: asset.textureSha256 }]) await add(texture.route, texture.sha256, '.png');
  for (const m of [asset.motion, asset.handMotion].filter(Boolean)) { await add(m.route, m.sha256, '.json'); await add(m.dataRoute, m.dataSha256, '.bin'); }
}
const metaBytes = await readFile(new URL('../build/mp-player-motion.json', import.meta.url)), meta = JSON.parse(metaBytes);
const data = await readFile(new URL('../' + meta.data.route.replace(/^\//, ''), import.meta.url));
if (data.length !== meta.data.bytes || createHash('sha256').update(data).digest('hex') !== meta.data.sha256) throw Error('Player motion hash mismatch.');
files['/build/mp-player-motion.json'] = metaBytes.toString('base64'); files[meta.data.route] = data.toString('base64');
files['/api/customization/catalog'] = Buffer.from(JSON.stringify(catalog)).toString('base64');
await writeFile(resolve(output), JSON.stringify({ schema: 'cod-city-private-ads-qa-1', files }));
console.log(`Private ADS fixture: ${Object.keys(files).length} verified files, ${catalog.weapons.length} weapons. Do not distribute.`);
