// Read-only validation of the private package, including hashes referenced by
// native manifests and customization entries. Never uploads any game data.
import { readFile, stat, open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { validatePack } from '../web/runtime/local-pack.mjs';

const folder = resolve(process.argv[2] ?? fileURLToPath(new URL('../.runtime/playable-pack', import.meta.url)));
const index = validatePack(JSON.parse(await readFile(resolve(folder, 'cod-city-pack.json'))));
const entries = new Map(index.files.map(f => [f.route, f])), hashes = new Map();
for (const f of index.files) if ((await stat(resolve(folder, f.path))).size !== f.bytes) throw Error('Pack size mismatch: ' + f.route);
const json = async route => {
  const f = entries.get(route); if (!f) throw Error('Missing pack route: ' + route);
  return JSON.parse(await readFile(resolve(folder, f.path)));
};
async function check(route, hash, range = null) {
  const entry = entries.get(route); if (!entry) throw Error('Missing referenced pack route: ' + route);
  const key = route + (range ? `:${range.offset}:${range.size}` : ':whole');
  if (!hashes.has(key)) {
    let bytes;
    if (range) {
      if (!Number.isSafeInteger(range.offset) || !Number.isSafeInteger(range.size) || range.offset < 0 || range.size < 1 || range.offset + range.size > entry.bytes) throw Error('Invalid pack byte range: ' + route);
      const handle = await open(resolve(folder, entry.path));
      try { bytes = Buffer.alloc(range.size); const result = await handle.read(bytes, 0, range.size, range.offset); if (result.bytesRead !== range.size) throw Error('Truncated pack byte range: ' + route); }
      finally { await handle.close(); }
    } else bytes = await readFile(resolve(folder, entry.path));
    hashes.set(key, createHash('sha256').update(bytes).digest('hex'));
  }
  if (hashes.get(key) !== hash) throw Error('Referenced pack hash mismatch: ' + key);
}
async function visit(value) {
  if (!value || typeof value !== 'object') return;
  if (value.route && value.sha256) await check(value.route, value.sha256, value.offset !== undefined && value.size !== undefined ? value : null);
  if (value.dataRoute && value.dataSha256) await check(value.dataRoute, value.dataSha256);
  if (value.textureRoute && value.textureSha256) await check(value.textureRoute, value.textureSha256);
  for (const child of Object.values(value)) if (typeof child === 'object') await visit(child);
}
const campaign = index.scope !== 'zombies-survival-mp-maps';
for (const route of ['/api/native-kino', '/api/native-mp', ...(campaign ? ['/api/native-t4', '/api/native-t4mp'] : []), '/api/playable-slices', '/api/customization/catalog']) await visit(await json(route));
const map = await json('/build/kino-map.json'), stats = (await json('/build/kino-weapons.json')).weapons;
if (map.wallBuys.length !== 13 || !map.wallBuys.some(w => w.weapon === 'bowie_knife_zm')) throw Error('Pack lacks the expanded Kino wall buys');
for (const id of ['m14_zm', 'm14_upgraded_zm', 'commando_zm', 'commando_upgraded_zm']) if (!stats[id]?.viewmodelRig) throw Error('Pack lacks original rig: ' + id);
const asylum = campaign ? (await json('/api/native-t4mp')).maps.mp_asylum : null;
if (campaign && (asylum?.status !== 'zones-loaded' || !asylum.world?.streams?.length)) throw Error('Pack lost the integrated Asylum map');
console.log(JSON.stringify({ files: index.files.length, verifiedHashes: hashes.size, bytes: index.files.reduce((n, f) => n + f.bytes, 0), kinoWallBuys: map.wallBuys.length, scope: index.scope ?? 'legacy', ...(asylum ? { asylum: asylum.status } : {}) }));
