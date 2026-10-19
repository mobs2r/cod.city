// Steam's economy images can be blocked as third-party images in the game
// browser. Proxy only public economy image routes from a fixed Steam host.
const IMAGE_PATH = /^\/economy\/(?:image|emoticon)\/[A-Za-z0-9_./-]{1,240}$/;
const TYPES = new Set(['image/png', 'image/gif', 'image/jpeg', 'image/webp']);
export function steamEmoteProxyPath(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['community.cloudflare.steamstatic.com', 'community.steamstatic.com', 'steamcommunity-a.akamaihd.net'].includes(url.hostname) || url.search || url.hash || url.username || url.password) return '';
    if (!IMAGE_PATH.test(url.pathname) || url.pathname.includes('..')) return '';
    return `/api/steam-image${url.pathname}`;
  } catch { return ''; }
}
export function steamImageRoute(pathname) {
  if (!pathname.startsWith('/api/steam-image/')) return '';
  const path = pathname.slice('/api/steam-image'.length);
  // The Cloudflare hostname now redirects; the Akamai economy endpoint serves
  // the actual image without a redirect or a cross-origin browser request.
  return IMAGE_PATH.test(path) && !path.includes('..') ? `https://steamcommunity-a.akamaihd.net${path}` : '';
}
export async function loadSteamImage(url, fetcher = fetch) {
  const response = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(7000) });
  const type = String(response.headers.get('content-type') ?? '').split(';')[0].toLowerCase();
  if (!response.ok || !TYPES.has(type) || Number(response.headers.get('content-length') ?? 0) > 256 * 1024) throw Error('Steam image unavailable');
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > 256 * 1024) throw Error('Steam image too large');
  return { body, type };
}
