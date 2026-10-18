// Makes a private, local-only folder of hardlinked verified runtime assets.
// Never copies a ROM archive and never uploads any bytes.
import { readFile, writeFile, mkdir, readdir, stat, link, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { extname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MP_MAPS, mpZoneChain } from '../web/runtime/native-mp-maps.mjs';
import { t4StreamRouteId } from '../web/runtime/native-world-t4.mjs';
import { t4mpZoneId, t4mpStreamId } from '../web/runtime/native-t4mp-routes.mjs';
import { validatePack } from '../web/runtime/local-pack.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const runtimeRoot = resolve(process.env.CODCITY_RUNTIME_ROOT ?? join(root, '.runtime'));
const out = resolve(process.env.CODCITY_PACK_OUT ?? join(runtimeRoot, 'playable-pack'));
// Campaign assets are opt-in for a maps/Zombies/Survival pack. This avoids
// representing an in-progress WaW verification record as a ready slice.
const includeCampaign = process.env.CODCITY_PACK_INCLUDE_CAMPAIGN !== '0';
const routes = new Map(), staleSources = [];
const sourcePath = path => path.startsWith('.runtime/') ? join(runtimeRoot, path.slice('.runtime/'.length)) : resolve(root, path);
await mkdir(join(out, 'data'), { recursive: true });
const add = (route, path) => routes.set(route, sourcePath(path));
const source = await readFile(join(root, 'server.mjs'), 'utf8');
for (const m of source.matchAll(/\["([a-z0-9-]+)", \{ path: join\(root, ((?:"[^"]+"(?:, )?)+)\)/g)) add('/api/slice/files/' + m[1], [...m[2].matchAll(/"([^"]+)"/g)].map(x => x[1]).join('/'));
for (const map of MP_MAPS) { for (const z of mpZoneChain(map)) add('/api/slice/files/' + z.id, '.runtime/host/SC7E52/DATA/files/' + z.file); add('/api/slice/files/' + map.slug + '-pak', '.runtime/host/SC7E52/DATA/files/' + map.map + '.pak'); }
add('/api/slice/files/common-mp-pak', '.runtime/host/SC7E52/DATA/files/common_mp.pak');
if (includeCampaign) {
for (const n of ['code_post_gfx','common','common_level_temp','mak_temp','mak']) add('/api/slice/files/waw-' + n.replaceAll('_','-'), '.runtime/host/RVYE52/DATA/files/' + n + '.ff');
for (const f of await readdir(join(runtimeRoot, 'host/RVYE52/DATA/files/mak')).catch(() => [])) if (f.endsWith('.sgm')) add('/api/slice/files/' + t4StreamRouteId('mak', f), '.runtime/host/RVYE52/DATA/files/mak/' + f);
}
// Asylum uses loose WaW MP cells, not the Black Ops PAK route table.
// Preserve the maps advertised by Claude's verified manifest in live packs.
const t4mp = JSON.parse(await readFile(join(root, 'build/native-t4mp-status.json')));
for (const [name, map] of Object.entries(includeCampaign ? t4mp.maps ?? {} : {})) {
  if (map.status !== 'zones-loaded') continue;
  for (const zone of map.zones) add('/api/slice/files/' + t4mpZoneId(zone.file.replace(/\.ff$/, '')), '.runtime/host/RVYE52/DATA/files/' + zone.file);
  add(map.mapEnts.route, '.runtime/host/RVYE52/DATA/files/' + name + '/' + name + '.mapEnts');
  for (const cell of map.world.streams) add('/api/slice/files/' + t4mpStreamId(name, cell.name), '.runtime/host/RVYE52/DATA/files/' + name + '/' + cell.name);
}
for (const [route, file] of Object.entries({ '/api/native-kino':'native-database-status.json','/api/native-mp':'native-mp-status.json',...(includeCampaign ? {'/api/native-t4':'native-t4-status.json','/api/native-t4mp':'native-t4mp-status.json'} : {}),'/api/playable-slices':'playable-slices.json','/api/slice':'kino-slice.json' })) {
  const manifest = JSON.parse(await readFile(join(root, 'build', file)));
  if (route.startsWith('/api/native')) for (const [path, expected] of Array.isArray(manifest.sources) ? manifest.sources.map(s => [s.file,s.sha256]) : Object.entries(manifest.sources ?? {})) {
    const bytes = await readFile(sourcePath(path)).catch(() => null);
    const hash = bytes ? createHash('sha256').update(bytes).digest('hex') : null;
    if (hash !== expected) staleSources.push({ route, path });
  }
  add(route, 'build/' + file);
}
if (staleSources.length && process.env.CODCITY_PACK_ALLOW_STALE_SOURCES !== '1') throw Error(`Stale native verification (${staleSources.length} sources): ${staleSources.slice(0, 5).map(s => s.path).join(', ')}. Re-verify native manifests before distributing this pack.`);
for (const f of await readdir(join(root, 'build'))) if (/^(kino-|ai-|mp-|multiplayer-|native-|product-|playable-|unified)/.test(f) && /\.(json|bin)$/.test(f)) add('/build/' + f, 'build/' + f);
for (const f of await readdir(join(root, 'build/kino-prop-bundles'))) if (/^[a-z0-9_-]+\.(json|bin|png)$/.test(f)) add('/build/kino-prop-bundles/' + f, 'build/kino-prop-bundles/' + f);
for (const f of await readdir(join(root, 'build/kino-director-actors')).catch(() => [])) if (/^[a-z0-9_-]+\.(json|bin)$/.test(f)) add('/build/kino-director-actors/' + f, 'build/kino-director-actors/' + f);
const catalog = JSON.parse(await readFile(join(runtimeRoot, 'customization/catalog.json')));
add('/api/customization/catalog', '.runtime/customization/catalog.json');
const visit = (value, context = '') => { if (!value || typeof value !== 'object') return; for (const [k,v] of Object.entries(value)) { if (typeof v === 'string' && v.startsWith('/api/customization/files/')) { const suffix = /dataRoute/.test(k) ? '.bin' : k === 'route' && ['weapons','players','motion','handMotion'].includes(context) ? '.json' : '.png'; add(v, '.runtime/customization/' + v.split('/').at(-1) + suffix); } else if (Array.isArray(v)) v.forEach(x => visit(x,k)); else if (typeof v === 'object') visit(v,k); } };
visit(catalog);
const available = [];
for (const id of ['kino', 'nuketown', 'underground', 'campaign', 'zombies-reference']) {
  const path = '.runtime/channel-art/' + id + '.png';
  if (await stat(sourcePath(path)).then(info => info.isFile()).catch(() => false)) { available.push(id); add('/api/channel-art/' + id, path); }
}
await writeFile(join(out, 'data', 'channel-art.json'), JSON.stringify({ available, gameplayReady: false }));
add('/api/channel-art', join(out, 'data', 'channel-art.json'));
const files = [], skipped = [];
const mime = { '.json':'application/json','.png':'image/png','.mjs':'text/javascript','.wasm':'application/wasm' };
for (const [route, path] of routes) {
  const info = await stat(path).catch(() => null); if (!info?.isFile()) { skipped.push(route); continue; }
  const filename = createHash('sha256').update(route).digest('hex').slice(0,24) + extname(path), dest = join(out,'data',filename);
  try { await link(path, dest); } catch (e) { if (e.code === 'EEXIST') { if ((await stat(dest)).ino !== info.ino) await copyFile(path,dest); } else await copyFile(path,dest); }
  files.push({ route, path:'data/'+filename, bytes:info.size, type:mime[extname(path)] ?? 'application/octet-stream' });
}
const index = { schema:1,product:'cod.city',createdAt:new Date().toISOString(),files, scope: includeCampaign ? 'all-prepared-assets' : 'zombies-survival-mp-maps', sourceVerification: staleSources.length ? 'stale' : 'current' };
validatePack(index);
if (skipped.some(route => route.startsWith('/api/customization/'))) throw Error('Missing customization assets: ' + skipped.filter(route => route.startsWith('/api/customization/')).join(', '));
await writeFile(join(out,'cod-city-pack.json'),JSON.stringify(index));
console.log(JSON.stringify({ folder:out,files:files.length,bytes:files.reduce((n,f)=>n+f.bytes,0),skipped,staleSources },null,2));
