// Bring-your-own-disc asset source. The player picks their own disc files
// (the SD-card button): an extracted disc folder (sys/ + files/, e.g. a
// Dolphin "Extract Entire Disc"), or an RVZ / ISO / WBFS image. Everything
// is read in this browser: nothing is uploaded. Recognised files are cached
// per title in the Origin Private File System (IndexedDB fallback) so the
// next visit does not need the picker again.
//
// Disc images: RVZ stores Wii partition data decrypted, so it can be read
// without any console key once its compression is decoded (not wired yet).
// ISO and WBFS keep the partition encrypted; decrypting needs the console's
// key, which cod.city does not ship, so those report `needsExtraction` and
// the player is asked for an extracted folder or RVZ instead.
export const DISC_TITLES = Object.freeze({
  SC7E52: Object.freeze({ slug: 'bo', title: 'Black Ops' }),
  RVYE52: Object.freeze({ slug: 'waw', title: 'World at War' }),
  SM8E52: Object.freeze({ slug: 'mw3', title: 'Modern Warfare 3' }),
  RJAE52: Object.freeze({ slug: 'mwr', title: 'Modern Warfare Reflex' }),
  RCDE52: Object.freeze({ slug: 'cod3', title: 'CoD 3' }),
});
// Files each mode's loaders read (paths relative to the disc's DATA folder).
// A mode is available only when every file is present.
export const MODE_REQUIREMENTS = Object.freeze({
  SC7E52: {
    zombies: ['sys/main.dol', 'sys/fst.bin', 'files/wii_t5zombie_revf_rel.rel', 'files/code_post_gfx_zombie.ff', 'files/common_zombie.ff', 'files/common_zombie.pak', 'files/common_level_temp_zombie.ff', 'files/zombie_theater_loose.ff', 'files/zombie_theater_temp.ff', 'files/zombie_theater.ff', 'files/zombie_theater.pak'],
    multiplayer: ['sys/main.dol', 'sys/fst.bin', 'files/wii_t5mp_revf_rel.rel', 'files/code_post_gfx_mp.ff', 'files/common_mp.ff', 'files/common_level_temp_mp.ff', 'files/mp_nuked.ff', 'files/mp_nuked_load.ff', 'files/mp_nuked_loose.ff', 'files/mp_nuked.pak'],
    // Survival runs on a Black Ops multiplayer map until MW3 maps decode.
    survival: ['sys/main.dol', 'sys/fst.bin', 'files/wii_t5mp_revf_rel.rel', 'files/code_post_gfx_mp.ff', 'files/common_mp.ff', 'files/common_level_temp_mp.ff', 'files/mp_nuked.ff', 'files/mp_nuked_load.ff', 'files/mp_nuked_loose.ff', 'files/mp_nuked.pak'],
  },
  RVYE52: { coop: ['sys/main.dol', 'sys/fst.bin', 'files/cod5_revf_rel.rel', 'files/code_post_gfx.ff', 'files/common.ff', 'files/common_level_temp.ff', 'files/mak_temp.ff', 'files/mak.ff'] },
});
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
const validId = id => /^[A-Z0-9]{6}$/.test(id);

// Identify one image file from its first bytes.
export function identifyImage(head, name = '') {
  if (head.length >= 0x60 && ascii(head, 0, 3) === 'RVZ') { const id = ascii(head, 0x58, 6); return validId(id) ? { format: 'rvz', discId: id, readable: false, reason: 'RVZ decoding is not wired yet; use an extracted folder for now.' } : null; }
  if (head.length >= 0x300 && ascii(head, 0, 4) === 'WBFS') { const id = ascii(head, 0x200, 6); return validId(id) ? { format: 'wbfs', discId: id, readable: false, needsExtraction: true, reason: 'WBFS images keep the disc encrypted; extract the disc (or convert to RVZ) first.' } : null; }
  if (head.length >= 0x20 && new DataView(head.buffer, head.byteOffset).getUint32(0x18) === 0x5d1c9ea3) { const id = ascii(head, 0, 6); return validId(id) ? { format: 'iso', discId: id, readable: false, needsExtraction: true, reason: 'ISO images keep the disc encrypted; extract the disc (or convert to RVZ) first.' } : null; }
  return null;
}

// Group picked files into discs. Extracted folders are found by sys/boot.bin;
// every file under the same root becomes "sys/..." / "files/...".
export async function groupDiscFiles(files) {
  const list = [...files], discs = new Map(), images = [];
  const pathOf = f => (f.webkitRelativePath || f.relativePath || f.name).replace(/\\/g, '/');
  for (const f of list) {
    const p = pathOf(f), m = /^(.*?)(?:^|\/)sys\/boot\.bin$/i.exec(p);
    if (!m) continue;
    const head = new Uint8Array(await f.slice(0, 8).arrayBuffer()), id = ascii(head, 0, 6);
    if (!validId(id)) continue;
    const root = p.slice(0, p.length - 'sys/boot.bin'.length);
    discs.set(root, { discId: id, format: 'folder', root, files: new Map() });
  }
  for (const f of list) {
    const p = pathOf(f);
    const disc = [...discs.values()].filter(d => p.startsWith(d.root)).sort((a, b) => b.root.length - a.root.length)[0];
    if (disc) { const rel = p.slice(disc.root.length); if (/^(sys|files)\//i.test(rel)) disc.files.set(rel, f); continue; }
    if (/\.(rvz|iso|wbfs)$/i.test(p)) { const id = identifyImage(new Uint8Array(await f.slice(0, 0x300).arrayBuffer()), p); images.push({ name: p, ...(id ?? { format: 'unknown', discId: null, readable: false, reason: 'Not a recognised Wii disc image.' }) }); }
  }
  return { discs: [...discs.values()], images };
}

export function modesFor(discId, paths) {
  const req = MODE_REQUIREMENTS[discId] ?? {}, have = new Set(paths);
  return Object.entries(req).filter(([, need]) => need.every(p => have.has(p))).map(([mode]) => mode);
}

// Cache backends: OPFS when available, else IndexedDB, else memory only.
async function openStore(storage) {
  if (storage) return storage;
  try {
    const root = await navigator.storage.getDirectory(), top = await root.getDirectoryHandle('cod-city-discs', { create: true });
    const dirFor = async (path, create) => { let d = top; const parts = path.split('/'); for (const part of parts.slice(0, -1)) d = await d.getDirectoryHandle(part, { create }); return { d, name: parts.at(-1) }; };
    return {
      kind: 'opfs',
      async put(key, blob) { const { d, name } = await dirFor(key, true); const h = await d.getFileHandle(name, { create: true }), w = await h.createWritable(); await w.write(blob); await w.close(); },
      async get(key) { try { const { d, name } = await dirFor(key, false); return await (await d.getFileHandle(name)).getFile(); } catch { return null; } },
    };
  } catch {}
  try {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('cod-city-discs', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const tx = (mode, fn) => new Promise((resolve, reject) => { const t = db.transaction('files', mode), req = fn(t.objectStore('files')); t.oncomplete = () => resolve(req?.result ?? null); t.onerror = () => reject(t.error); });
    return { kind: 'indexeddb', put: (key, blob) => tx('readwrite', s => s.put(blob, key)), get: key => tx('readonly', s => s.get(key)) };
  } catch {}
  const mem = new Map();
  return { kind: 'memory', async put(k, v) { mem.set(k, v); }, async get(k) { return mem.get(k) ?? null; } };
}

export function createDiskSource({ storage = null, cache = true } = {}) {
  const live = new Map(); // discId -> { format, files: Map(path -> Blob) }
  let store = null;
  const getStore = async () => store ??= await openStore(storage);
  async function manifest(discId) { const b = await (await getStore()).get(`${discId}/manifest.json`); return b ? JSON.parse(await b.text()) : null; }
  return {
    // Read the picked files (folders or images). Returns per-title status.
    async loadDiscFiles(fileList, { onProgress = () => {} } = {}) {
      const { discs, images } = await groupDiscFiles(fileList), results = [];
      for (const d of discs) {
        const known = DISC_TITLES[d.discId], paths = [...d.files.keys()].sort(), modes = modesFor(d.discId, paths);
        live.set(d.discId, { format: 'folder', files: d.files });
        let cached = false;
        if (cache && modes.length) {
          const s = await getStore(), needed = new Set(Object.values(MODE_REQUIREMENTS[d.discId] ?? {}).flat());
          let done = 0;
          for (const p of paths.filter(p => needed.has(p))) { await s.put(`${d.discId}/${p}`, d.files.get(p)); onProgress({ discId: d.discId, path: p, done: ++done, total: needed.size }); }
          await s.put(`${d.discId}/manifest.json`, new Blob([JSON.stringify({ discId: d.discId, format: 'folder', modes, files: [...needed].filter(p => d.files.has(p)).map(p => ({ path: p, bytes: d.files.get(p).size })), cachedAt: Date.now() })], { type: 'application/json' }));
          cached = true;
        }
        results.push({ discId: d.discId, title: known?.title ?? null, recognised: !!known, format: 'folder', files: paths.length, modes, cached, uploaded: false });
      }
      for (const img of images) results.push({ discId: img.discId, title: DISC_TITLES[img.discId]?.title ?? null, recognised: !!DISC_TITLES[img.discId], format: img.format, files: 0, modes: [], cached: false, uploaded: false, readable: img.readable, needsExtraction: !!img.needsExtraction, reason: img.reason });
      return results;
    },
    // What this browser can play right now (picked this visit, or cached).
    async discStatus() {
      const out = new Map();
      for (const id of Object.keys(DISC_TITLES)) {
        const m = live.has(id) ? { discId: id, format: live.get(id).format, modes: modesFor(id, [...live.get(id).files.keys()]), source: 'picked' } : await manifest(id).then(x => x && { discId: id, format: x.format, modes: x.modes, source: 'cache' }).catch(() => null);
        if (m) out.set(id, { ...m, title: DISC_TITLES[id].title });
      }
      return [...out.values()];
    },
    async has(discId, path) { if (live.get(discId)?.files.has(path)) return true; return !!(await (await getStore()).get(`${discId}/${path}`)); },
    // Bytes of one disc file (optionally a byte range), from the pick or the cache.
    async read(discId, path, { offset = 0, length = null } = {}) {
      const blob = live.get(discId)?.files.get(path) ?? await (await getStore()).get(`${discId}/${path}`);
      if (!blob) throw new Error(`${path} from ${discId} is not loaded.`);
      const part = length === null ? blob.slice(offset) : blob.slice(offset, offset + length);
      return new Uint8Array(await part.arrayBuffer());
    },
    titles() { return [...live.keys()]; },
    get storageKind() { return store?.kind ?? null; },
  };
}

// A fetch-compatible function over the disk source for the native loaders:
// `/api/slice/files/<id>` routes resolve through routeMap (id -> {discId, path}),
// with HTTP Range support for .pak streams. Hashes are still checked by the
// loaders (verifiedNativeBytes / verifiedNativeRange) against their manifests.
export function createDiscFetcher(source, routeMap, fallback = null) {
  return async (url, init = {}) => {
    const m = /^\/api\/slice\/files\/([a-z0-9-]+)$/.exec(String(url)), target = m && routeMap[m[1]];
    if (!target) return fallback ? fallback(url, init) : new Response('Not on a loaded disc.', { status: 404 });
    const range = /^bytes=(\d+)-(\d+)$/.exec(init.headers?.Range ?? init.headers?.range ?? '');
    try {
      if (range) {
        const start = Number(range[1]), end = Number(range[2]), bytes = await source.read(target.discId, target.path, { offset: start, length: end - start + 1 });
        return new Response(bytes, { status: 206, headers: { 'Content-Range': `bytes ${start}-${start + bytes.length - 1}/*` } });
      }
      return new Response(await source.read(target.discId, target.path), { status: 200 });
    } catch (error) { return new Response(error.message, { status: 404 }); }
  };
}
