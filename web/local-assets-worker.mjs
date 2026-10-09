import { packRoute, packResponse } from './runtime/local-pack.mjs';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => { if (event.data?.type === 'claim') event.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !packRoute(url.pathname) || !event.clientId) return;
  event.respondWith((async () => {
    const client = await self.clients.get(event.clientId); if (!client) return fetch(event.request);
    const asset = await new Promise(resolve => {
      const channel = new MessageChannel(), finish = value => { clearTimeout(timer); channel.port1.close(); resolve(value); };
      const timer = setTimeout(() => finish(null), 2000);
      channel.port1.onmessage = event => finish(event.data);
      client.postMessage({ type: 'cod-city-asset', route: url.pathname }, [channel.port2]);
    });
    if (!asset?.file || asset.entry?.route !== url.pathname) return fetch(event.request);
    return packResponse(asset.file, asset.entry, event.request.headers.get('Range'));
  })());
});
