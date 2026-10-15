import { REQUIRED_TITLES } from '../web/access-policy.mjs';

const STATES = new Set(['configuration-required', 'consent-required', 'authorization-required', 'rate-limited', 'service-unavailable', 'checked']);
// Copy only public result fields from the authenticated Omerta service.
// No client claims, tokens, product mappings or source identities survive.
export function normalizeXboxLicenses(value, now = Date.now()) {
  const result = { schema: 1, provider: 'xbox', configured: value?.configured === true,
    status: STATES.has(value?.status) ? value.status : 'service-unavailable', titles: {}, checkedAt: 0, expiresAt: 0 };
  if (value?.schema !== 1 || value.provider !== 'xbox' || result.status !== 'checked' || !result.configured
      || !Number.isSafeInteger(value.checkedAt) || value.checkedAt > now + 5000 || value.checkedAt < now - 120000
      || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now || value.expiresAt > now + 120000) {
    if (result.status === 'checked') result.status = 'service-unavailable';
    return result;
  }
  result.checkedAt = value.checkedAt; result.expiresAt = value.expiresAt;
  for (const title of REQUIRED_TITLES) {
    const input = value.titles?.[title];
    const verified = input?.provider === 'xbox' && input.status === 'verified'
      && Number.isSafeInteger(input.expiresAt) && input.expiresAt > now && input.expiresAt <= result.expiresAt;
    result.titles[title] = { provider: 'xbox', status: verified ? 'verified' : input?.status === 'not-configured' ? 'not-configured' : 'not-found',
      expiresAt: verified ? input.expiresAt : 0 };
  }
  return result;
}

export function applyXboxLicenses(status, account, licenses, now = Date.now()) {
  const result = normalizeXboxLicenses(licenses, now);
  status.providers.xbox = { ...status.providers.xbox, configured: result.configured, status: result.status };
  status.licenses = { xbox: result };
  if (account?.verified !== true || !status.accountVerified || status.identity?.sessionShared !== true) return status;
  const verified = result.status === 'checked' && REQUIRED_TITLES.every(title => result.titles[title]?.status === 'verified');
  status.access = { status: verified ? 'verified' : 'locked', requiredTitles: [...REQUIRED_TITLES],
    expiresAt: verified ? Math.min(...REQUIRED_TITLES.map(title => result.titles[title].expiresAt)) : 0, titles: result.titles };
  return status;
}
