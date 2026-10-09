const LOOPBACK_BINDS = new Set(['127.0.0.1', 'localhost', '::1']);
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
export const LOCAL_DEV_ACCOUNT_ID = '2iLL';

const hostnameOf = value => { try { return new URL(value).hostname; } catch { return null; } };

// Local channel unlock and development identity for loopback only. Hosted builds (PORT injected or a
// non-loopback bind) keep the all-five-title grant. This never reaches
// /api/launch, which continues to require hasGameAccess(illicitStatus()).
// DNS rebinding: the peer must be loopback AND the Host header must name a
// loopback host; an Origin header, when present, must be loopback as well.
// COD_CITY_DEV_UNLOCK=0 disables it on a local machine as well.
export function localDevelopmentStatus(request, { bindHost, env = process.env } = {}) {
  const headers = request?.headers ?? {};
  const requestHost = typeof headers.host === 'string' ? hostnameOf('http://' + headers.host) : null;
  const origin = headers.origin;
  const originOk = origin === undefined || LOOPBACK_HOSTS.has(hostnameOf(origin) ?? '');
  const unlocked = !env.PORT && env.COD_CITY_DEV_UNLOCK !== '0' && LOOPBACK_BINDS.has(bindHost) &&
    LOOPBACK_ADDRESSES.has(request?.socket?.remoteAddress ?? '') && LOOPBACK_HOSTS.has(requestHost ?? '') && originOk;
  return unlocked ? { unlocked: true, scope: 'loopback-dev-channels', entitlement: false, accountId: LOCAL_DEV_ACCOUNT_ID } : { unlocked: false };
}
