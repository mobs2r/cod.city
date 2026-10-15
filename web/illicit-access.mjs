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
  const entry = status.providers?.[provider];
  const expected = [origin + '/auth/' + provider, ...(provider === 'steam' ? [origin + '/auth/codcity'] : provider === 'xbox' ? [origin + '/auth/codcity?provider=xbox'] : [])];
  return entry?.signInAvailable === true && expected.includes(entry.signInUrl) ? entry.signInUrl : null;
}
// /auth/codcity comes back to this page signed in, so it opens in the same tab.
export const returnsToCodcity = url => typeof url === 'string' && /\/auth\/codcity(?:\?provider=xbox)?$/.test(url);
// Short codes Illicit puts in #omerta_error when a Cod.City sign-in fails.
const SIGN_IN_ERRORS = {
  account_banned: 'This account is suspended.',
  codcity_unavailable: 'Cod.City sign-in is offline right now. Try again shortly.',
  rate_limited: 'Too many sign-ins. Try again in a minute.',
  steam_not_configured: 'Steam sign-in is not configured on Illicit.',
  xbox_not_configured: 'Xbox sign-in is not configured on Illicit.',
  steam_validation_failed: 'Steam could not confirm the sign-in. Try again.',
};
export function signInErrorMessage(code) {
  return 'Sign-in failed: ' + (SIGN_IN_ERRORS[code] || 'try again.');
}
