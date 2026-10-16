import { createHash } from 'node:crypto';
import {PREVIEW_HEADS,projectPreviewHead} from './preview-heads.mjs';

const FILE = /^data\/[a-f0-9]{24}\.(json|png|bin)$/;
const ROUTE = /^\/api\/customization\/files\/[a-z0-9_-]{1,140}$/i;
const PLAYERS = new Set(['c_usa_cia_mp_body_standard', 'c_usa_cia_mp_body_camo', 'c_rus_spet_mp_body_standard']);
const MODEL_LIMIT = 16 * 1024 * 1024;
async function bytes(response, limit) {
  if (!response.ok) throw Error('cdn_http_' + response.status);
  if (Number(response.headers.get('content-length')) > limit) throw Error('preview_size');
  const chunks = []; let size = 0; const reader = response.body.getReader();
  try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > limit) throw Error('Preview asset too large'); chunks.push(Buffer.from(part.value)); } }
  catch (error) { await reader.cancel().catch(() => {}); throw error; }
  return Buffer.concat(chunks);
}

// A preview-only projection. No manifest, signed URLs, maps, sounds or game packs
// leave this service. The regular playable-pack entitlement gate is unchanged.
export function createBackpackPreview({ gateway, fetchImpl = fetch, now = Date.now, onError = () => {} } = {}) {
  let pending, expires = 0; const cache = new Map(); let cacheBytes = 0;
  const get = (path, limit) => fetchImpl(gateway.url(path), { redirect: 'error', signal: AbortSignal.timeout(15000) }).then(r => bytes(r, limit));
  async function load() {
    if (!gateway?.configured) throw Error('Backpack previews are not configured');
    if (pending && expires > now()) return pending;
    expires = now() + 300000;
    let stage = 'pack';
    pending = (async () => {
      const pack = JSON.parse((await get('cod-city-pack.json', 2 * 1024 * 1024)).toString());
      if (pack.schema !== 1 || !Array.isArray(pack.files) || pack.files.length > 10000) throw Error('Invalid preview index');
      const files = new Map(pack.files.filter(f => FILE.test(f.path) && Number.isInteger(f.bytes) && f.bytes > 0 && f.bytes <= MODEL_LIMIT).map(f => [f.route, f]));
      const catalogFile = files.get('/api/customization/catalog');
      if (!catalogFile || !catalogFile.path.endsWith('.json')) throw Error('Preview catalog missing');
      stage = 'catalog';
      const source = JSON.parse((await get(catalogFile.path, 2 * 1024 * 1024)).toString());
      if (source.schema !== 1 || !Array.isArray(source.images) || !Array.isArray(source.players) || !Array.isArray(source.weapons)) throw Error('Invalid preview catalog');
      const allowed = new Map();
      const allow = (route, sha256, type) => {
        const file = files.get(route);
        if (!file || !/^[a-f0-9]{64}$/.test(sha256 || '') || type && file.type !== type) return false;
        allowed.set(route, { ...file, sha256 }); return true;
      };
      const model = entry => {
        if (!ROUTE.test(entry.route) || !allow(entry.route, entry.sha256, 'application/json')) return false;
        const textures = entry.textures || [{ route: entry.textureRoute, sha256: entry.textureSha256 }];
        return Array.isArray(textures) && textures.length > 0 && textures.length <= 128 && textures.every(t => ROUTE.test(t.route) && allow(t.route, t.sha256, 'image/png'));
      };
      const players = source.players.filter(p => PLAYERS.has(p.id) && model(p));
      const weapons = source.weapons.filter(w => /^[a-z0-9_-]{1,140}$/i.test(w.id) && model(w)).slice(0, 128).map(w => {
        const { motion, handMotion, ...preview } = w;
        preview.skinBindings = (w.skinBindings || []).filter(b => ROUTE.test(b.maskRoute) && allow(b.maskRoute, b.maskSha256, 'image/png'));
        return preview;
      });
      const finishes = (source.finishes || []).filter(f => f.available && (f.id === 'standard' || ROUTE.test(f.route) && allow(f.route, f.sha256, 'image/png'))).slice(0, 512);
      const images = source.images.filter(i => i.kind === 'camo' && ROUTE.test(i.route) && allow(i.route, i.sha256, 'image/png')).slice(0, 512);
      const motionFile = files.get('/build/mp-player-motion.json');
      if (motionFile) {
        try {
          const motionBytes = await get(motionFile.path, 256 * 1024), meta = JSON.parse(motionBytes.toString());
          if (meta.status === 'original-multiplayer-player-motion' && meta.data?.route === '/build/mp-player-motion.bin'
            && allow(meta.data.route, meta.data.sha256, 'application/octet-stream')) {
            allowed.set('/build/mp-player-motion.json', { ...motionFile, sha256: createHash('sha256').update(motionBytes).digest('hex') });
          }
        } catch { onError('motion:unavailable'); }
      }
      const heads=[],generated=new Map(),headIndex=files.get('/build/kino-director-actors/index.json');
      if(headIndex)try{
        const index=JSON.parse((await get(headIndex.path,128*1024)).toString());
        for(const id of PREVIEW_HEADS){
          const entry=index.models?.[id];if(!entry)continue;
          const verified=async part=>{const file=files.get(part.route);if(!file||!part.route.startsWith('/build/kino-director-actors/'))throw Error('Invalid head route');const b=await get(file.path,MODEL_LIMIT);if(b.length!==file.bytes||createHash('sha256').update(b).digest('hex')!==part.sha256)throw Error('Head verification failed');return b;};
          const [meta,data]=await Promise.all([verified(entry.metadata),verified(entry.data)]),projection=projectPreviewHead(JSON.parse(meta.toString()),data);
          heads.push(projection.entry);for(const [route,file]of projection.files){generated.set(route,file);allowed.set(route,{...file,bytes:file.body.length});}
        }
      }catch{onError('heads:unavailable');}
      return { catalog: { schema: 1, source: 'cod.city-bunny-preview', release: gateway.release, players,heads, weapons, finishes, images }, allowed,generated };
    })().catch(error => { expires = now() + 15000; onError(stage + ':' + (/^(?:cdn_http_\d{3}|preview_size)$/.test(error.message) ? error.message : 'invalid_or_unavailable')); throw error; });
    return pending;
  }
  async function file(route) {
    const { allowed,generated } = await load(), entry = allowed.get(route);
    if (!entry) throw Object.assign(Error('Unknown preview asset'), { statusCode: 404 });
    if(generated.has(route)){const value=generated.get(route);return {body:value.body,type:value.type,hash:value.sha256};}
    const existing = cache.get(entry.sha256); if (existing) return { body: existing, type: entry.type, hash: entry.sha256 };
    const body = await get(entry.path, Math.min(MODEL_LIMIT, entry.bytes));
    if (body.length !== entry.bytes || createHash('sha256').update(body).digest('hex') !== entry.sha256) throw Error('Preview asset verification failed');
    while (cacheBytes + body.length > 32 * 1024 * 1024 && cache.size) { const [key, value] = cache.entries().next().value; cache.delete(key); cacheBytes -= value.length; }
    cache.set(entry.sha256, body); cacheBytes += body.length;
    return { body, type: entry.type, hash: entry.sha256 };
  }
  return { catalog: async () => (await load()).catalog, file };
}
