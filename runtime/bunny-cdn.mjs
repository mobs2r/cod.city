import { createHash } from 'node:crypto';

const PATH = /^[A-Za-z0-9._/-]{1,512}$/;
const releasePath = value => String(value || '').replace(/^\/+|\/+$/g, '');

const IP = /^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]{2,45}$/i;

// Bunny CDN token authentication signs the exact file path and an expiry of
// at most 60 seconds. When tokenIp is set, that egress address is mixed into
// the hash as well (Bunny checks it against the connecting IP; it is not a
// query parameter). The key stays server-only.
export function createBunnyAssetGateway({ origin, release, tokenKey, tokenIp = null, now = Date.now } = {}) {
  const base = typeof origin === 'string' ? new URL(origin) : null;
  const prefix = releasePath(release);
  const ip = typeof tokenIp === 'string' && IP.test(tokenIp) ? tokenIp : null;
  const configured = !!(base && base.protocol === 'https:' && prefix && PATH.test(prefix) && typeof tokenKey === 'string' && tokenKey.length >= 16);
  function url(file, lifetimeSeconds = 60) {
    if (!configured || !PATH.test(String(file || '')) || String(file).includes('..')) return null;
    const path = `/${prefix}/${String(file).replace(/^\/+/, '')}`;
    const expires = Math.floor(now() / 1000) + Math.max(1, Math.min(60, Math.floor(lifetimeSeconds) || 60));
    const token = createHash('sha256').update(tokenKey + path + expires + (ip || '')).digest('base64url');
    const signed = new URL(path, base); signed.searchParams.set('token', token); signed.searchParams.set('expires', String(expires));
    return signed.href;
  }
  return Object.freeze({ configured, release: prefix || null, manifest: () => url('cod-city-pack.json'), url });
}
