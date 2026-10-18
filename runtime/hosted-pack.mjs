import { validatePack, packRoute } from '../web/runtime/local-pack.mjs';

// The caller authorizes every request. Only exact release-index entries can be
// fetched; URLs, paths and provider keys never come from a browser payload.
export function createHostedPack({ gateway, fetchImpl = fetch, now = Date.now } = {}) {
  let pending, expires = 0;
  async function index() {
    if (!gateway?.configured) throw Object.assign(Error('Developer asset pack is not configured.'), { code: 'pack_not_configured' });
    if (!pending || expires <= now()) {
      expires = now() + 300000;
      pending = (async () => {
        const response = await fetchImpl(gateway.manifest(), { redirect: 'error', signal: AbortSignal.timeout(15000) });
        if (!response.ok) { await response.body?.cancel(); throw Object.assign(Error('Developer asset index is unavailable.'), { code: 'pack_index_http_' + response.status }); }
        const reader=response.body.getReader(),chunks=[];let size=0;
        try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>2*1024*1024)throw Error('Developer asset index is too large.');chunks.push(Buffer.from(part.value));}}
        catch(error){await reader.cancel().catch(()=>{});throw error;}
        const text=Buffer.concat(chunks).toString('utf8');
        return new Map(validatePack(JSON.parse(text)).files.map(entry => [entry.route, entry]));
      })().catch(error => { pending = null; throw error; });
    }
    return pending;
  }
  async function read(route, range) {
    if (!packRoute(route)) throw Object.assign(Error('Unknown developer asset.'), { statusCode: 404 });
    const entry = (await index()).get(route);
    if (!entry) throw Object.assign(Error('This map or asset is not in the deployed pack.'), { statusCode: 404 });
    let selected;
    if (range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range), start = m ? Number(m[1]) : -1, end = m?.[2] ? Number(m[2]) : entry.bytes - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end >= entry.bytes) throw Object.assign(Error('Invalid asset range.'), { statusCode: 416, size: entry.bytes });
      selected = `bytes=${start}-${end}`;
    }
    const response = await fetchImpl(gateway.url(entry.path), { redirect: 'error', signal: AbortSignal.timeout(120000), headers: selected ? { Range: selected } : {} });
    if (response.status !== (selected ? 206 : 200)) { await response.body?.cancel(); throw Error('Developer asset delivery failed.'); }
    return { response, entry };
  }
  return { read, async entry(route){if(!packRoute(route))return null;const entry=(await index()).get(route);return entry?{...entry}:null;} };
}
