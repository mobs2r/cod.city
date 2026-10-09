// The Illicit API origin comes from this cod.city server's own /api/access/status
// (ILLICIT_API_URL on the server), never from Illicit's JSON. It must be a bare
// https origin (http only on loopback).
// Never open callback URLs, raw provider URLs or arbitrary hosts from API JSON.
function trustedOrigin(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value), loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return url.origin === value && (url.protocol === 'https:' || loopback && url.protocol === 'http:') ? value : null;
  } catch { return null; }
}
export function trustedIllicitSignIn(status, provider) {
  const origin = trustedOrigin(status?.identity?.origin);
  if (!origin || !['steam', 'xbox', 'psn'].includes(provider) || status.identity.status !== 'available') return null;
  const entry = status.providers?.[provider], expected = origin + '/auth/' + provider;
  return entry?.signInAvailable === true && entry.signInUrl === expected ? expected : null;
}
