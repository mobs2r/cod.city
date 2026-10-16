// Per-editor bounded byte cache, including in-flight requests. Closing the
// editor releases it; models still pass their existing SHA-256 validation.
export function createEditorAssetFetch({ preview = () => false, fetchImpl = fetch, maxBytes = 48 * 1024 * 1024 } = {}) {
  const cache = new Map(); let size = 0;
  return async function assetFetch(route, options) {
    const previewRoute = route.startsWith('/api/customization/files/') || /^\/build\/mp-player-motion\.(json|bin)$/.test(route);
    const generatedHead=/^\/api\/customization\/files\/(?:player-head-|head-atlas-)/.test(route);
    const url = (preview() && previewRoute)||generatedHead ? '/api/backpack-preview/file?route=' + encodeURIComponent(route) : route;
    let entry = cache.get(url);
    if (!entry) {
      entry = (async () => {
        const response = await fetchImpl(url, options);
        if (!response.ok) throw Error('Preview asset unavailable.');
        const bytes = await response.arrayBuffer();
        size += bytes.byteLength;
        while (size > maxBytes && cache.size) {
          const [key, value] = cache.entries().next().value; cache.delete(key);
          value.then(data => { size -= data.bytes.byteLength; }).catch(() => {});
        }
        return { bytes, headers: response.headers };
      })();
      cache.set(url, entry); entry.catch(() => cache.delete(url));
    }
    const result = await entry;
    return new Response(result.bytes.slice(0), { headers: result.headers });
  };
}
