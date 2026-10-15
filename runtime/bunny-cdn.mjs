import { createHash } from 'node:crypto';

const PATH = /^[A-Za-z0-9._/-]{1,512}$/;
const releasePath = value => String(value || '').replace(/^\/+|\/+$/g, '');

// Bunny CDN token authentication signs the exact request path and expiry with
// the Pull Zone token key. The key stays server-only; clients receive only a
// short-lived signed URL after the entitlement gate has passed.
export function createBunnyAssetGateway({ origin, release, tokenKey, now = Date.now } = {}) {
  const base = typeof origin === 'string' ? new URL(origin) : null;
  const prefix = releasePath(release);
  const configured = !!(base && base.protocol === 'https:' && prefix && PATH.test(prefix) && typeof tokenKey === 'string' && tokenKey.length >= 16);
  function url(file, lifetimeSeconds = 300) {
    if (!configured || !PATH.test(String(file || '')) || String(file).includes('..')) return null;
    const path = `/${prefix}/${String(file).replace(/^\/+/, '')}`;
    const expires = Math.floor(now() / 1000) + Math.max(30, Math.min(600, Math.floor(lifetimeSeconds)));
    const token = createHash('sha256').update(tokenKey + path + expires).digest('base64url');
    const signed = new URL(path, base); signed.searchParams.set('token', token); signed.searchParams.set('expires', String(expires));
    return signed.href;
  }
  return Object.freeze({ configured, release: prefix || null, manifest: () => url('cod-city-pack.json'), url });
}
