// HTTPS and Tor rules for hosted instances. Railway terminates TLS and says
// how the visitor arrived in X-Forwarded-Proto: plain-HTTP page visits on a
// public host go to HTTPS, HTTPS responses carry HSTS and advertise the Tor
// mirror. Visits through the mirror (crabcoin-api services/tor-onion) arrive
// as https on the onion host and are served as they are. Requests without the
// header, like Railway's health check, are left alone.

// A v3 onion origin, or null when unset. Anything else is a config error.
export function onionOrigin(value) {
  const raw = String(value ?? '').trim().toLowerCase().replace(/\/+$/, '');
  if (!raw) return null;
  if (!/^https?:\/\/[a-z2-7]{56}\.onion$/.test(raw)) throw Error('ONION_URL must be http://<56-character v3 address>.onion');
  return raw;
}

function hostnameOf(request) {
  try { return new URL('http://' + String(request.headers.host ?? '')).hostname; } catch { return ''; }
}

export function transportFor(request, { publicHosts = [], onionUrl = null } = {}) {
  const proto = String(request.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  const hostname = hostnameOf(request);
  const page = request.method === 'GET' || request.method === 'HEAD';
  if (onionUrl && hostname === new URL(onionUrl).hostname) return { headers: {} };
  if (proto === 'http' && page && publicHosts.includes(hostname)) {
    return { redirect: `https://${hostname}${request.url ?? '/'}` };
  }
  const headers = {};
  if (proto === 'https') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
    if (onionUrl && page) headers['Onion-Location'] = onionUrl + (request.url ?? '/');
  }
  return { headers };
}
