// Local asset routing only. Identity, entitlements, purchases and network play
// always go to the real server; a pack cannot supply those responses.
export const packRoute = p => /^\/api\/(native-(kino|mp|t4|t4mp)|playable-slices|slice(?:\/files\/[a-z0-9-]+)?|customization\/(catalog|files\/[a-z0-9_-]+)|channel-art(?:\/[a-z0-9-]+)?)$/.test(p) || /^\/build\/[a-z0-9_-]+\.(json|bin)$/.test(p) || /^\/build\/kino-(prop-bundles|director-actors)\/[a-z0-9_-]+\.(json|bin|png)$/.test(p);
export function validatePack(index) {
  if (index?.schema !== 1 || index.product !== 'cod.city' || !Array.isArray(index.files) || !index.files.length || index.files.length > 20000) throw Error('Invalid cod.city asset pack');
  const seen = new Set();
  for (const f of index.files) {
    if (!packRoute(f.route) || seen.has(f.route) || !/^data\/[a-z0-9_.-]+$/i.test(f.path) || !Number.isSafeInteger(f.bytes) || f.bytes < 0 || f.bytes > 8 * 1024 ** 3 || !['application/json', 'application/octet-stream', 'application/wasm', 'text/javascript', 'image/png'].includes(f.type)) throw Error('Invalid local asset entry');
    seen.add(f.route);
  }
  for (const route of ['/api/native-kino', '/api/native-mp', '/api/playable-slices', '/api/customization/catalog']) if (!seen.has(route)) throw Error('Incomplete local asset pack');
  return index;
}
export function packResponse(file, entry, range = null) {
  const headers = { 'Content-Type': entry.type, 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'Accept-Ranges': 'bytes' };
  if (!range) return new Response(file, { headers: { ...headers, 'Content-Length': String(file.size) } });
  const m = /^bytes=(\d+)-(\d*)$/.exec(range), start = m ? Number(m[1]) : -1, end = m?.[2] ? Number(m[2]) : file.size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end >= file.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${file.size}` } });
  return new Response(file.slice(start, end + 1), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${file.size}`, 'Content-Length': String(end - start + 1) } });
}

let files = new Map(), installed = false;
export const localPackLoaded = () => files.size > 0;
export const localPackMode = mode => localPackLoaded() && ['zombies', 'survival'].includes(mode);
export async function loadLocalPack(fileList) {
  const list = [...fileList], metadata = list.find(f => f.name === 'cod-city-pack.json');
  if (!metadata) throw Error('Choose the generated playable-pack folder (run node tools/build-local-pack.mjs first).');
  const index = validatePack(JSON.parse(await metadata.text())), prefix = metadata.webkitRelativePath.slice(0, -metadata.name.length);
  const paths = new Map(list.map(f => [f.webkitRelativePath, f])), next = new Map();
  for (const e of index.files) { const f = paths.get(prefix + e.path); if (!f || f.size !== e.bytes) throw Error(`Missing or changed local file: ${e.path}`); next.set(e.route, { file: f, entry: e }); }
  if (!('serviceWorker' in navigator)) throw Error('Local packs require a browser with service-worker support.');
  if (!installed) {
    navigator.serviceWorker.addEventListener('message', event => {
      if (event.data?.type !== 'cod-city-asset' || !event.ports[0]) return;
      const asset = packRoute(event.data.route) ? files.get(event.data.route) : null;
      event.ports[0].postMessage(asset ?? null);
    }); installed = true;
  }
  const registration = await navigator.serviceWorker.register('/web/local-assets-worker.mjs', { scope: '/', type: 'module' });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Local asset reader could not start. Reload and try again.')), 10000);
    navigator.serviceWorker.ready.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
  if (!navigator.serviceWorker.controller) await new Promise((resolve, reject) => { const timeout = setTimeout(() => { navigator.serviceWorker.removeEventListener('controllerchange', ready); reject(Error('Local asset reader did not activate. Please reload and select the pack again.')); }, 10000); const ready = () => { clearTimeout(timeout); navigator.serviceWorker.removeEventListener('controllerchange', ready); resolve(); }; navigator.serviceWorker.addEventListener('controllerchange', ready); registration.active?.postMessage({ type: 'claim' }); });
  files = next;
  return { files: files.size, uploaded: false, modes: ['zombies', 'survival'] };
}
