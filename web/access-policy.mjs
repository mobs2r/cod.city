// These are cod.city access-policy requirements, not cross-platform licence grants.
// The authenticated server must verify them; never read grants from localStorage.
export const REQUIRED_TITLES = Object.freeze(['cod3', 'cod4', 'waw', 'black-ops', 'mw3']);
export const LOCAL_DEV_ACCOUNT_ID = '2iLL';
export function hasVerifiedAccount(status) {
  return status?.schema === 1 && status.accountVerified === true && status.identity?.sessionShared === true;
}
export function hasDeveloperAccess(status, now = Date.now()) {
  const grant = status?.developerAccess;
  return hasVerifiedAccount(status) && grant?.enabled === true && grant.scope === 'codcity-developer'
    && grant.allItems === true && Number.isSafeInteger(grant.expiresAt) && grant.expiresAt > now;
}
const TITLE_PROVIDERS = ['steam', 'xbox', 'psn', 'disc'];
export function hasGameAccess(status, now = Date.now()) {
  if (hasDeveloperAccess(status, now)) return true;
  const access = status?.access;
  return hasVerifiedAccount(status) &&
    access?.status === 'verified' && Number.isSafeInteger(access.expiresAt) && access.expiresAt > now &&
    REQUIRED_TITLES.every(title => access.titles?.[title]?.status === 'verified' &&
      TITLE_PROVIDERS.includes(access.titles[title].provider));
}
export function channelAccessible(channel, status, now = Date.now()) {
  return channel === 'customize' || ['multiplayer', 'zombies', 'survival', 'coop', 'director'].includes(channel) && hasGameAccess(status, now);
}

// Local development only: the server attests it is bound to loopback, was
// reached over loopback and is not a hosted (PORT-injected) build. The page
// must also be served from a loopback hostname. This opens the channel menus
// for testing; it is not an entitlement and /api/launch never honors it.
export const LOOPBACK_HOSTNAMES = Object.freeze(['127.0.0.1', 'localhost', '[::1]', '::1']);
export function localDevelopmentUnlocked(status, hostname) {
  return status?.localDevelopment?.unlocked === true && status.localDevelopment.scope === 'loopback-dev-channels' && LOOPBACK_HOSTNAMES.includes(hostname);
}
export function localDevelopmentAccount(status, hostname) {
  return localDevelopmentUnlocked(status, hostname) && status.localDevelopment.accountId === LOCAL_DEV_ACCOUNT_ID;
}
export function accountUiAccessible(status, hostname) {
  return hasVerifiedAccount(status) || localDevelopmentAccount(status, hostname);
}
export function gameChannelsOpen(status, hostname, now = Date.now()) {
  return hasGameAccess(status, now) || localDevelopmentUnlocked(status, hostname);
}

// Bring your own disc: once the player has loaded their own disc files in the
// browser (web/runtime/disk-source.mjs discStatus()), the offline modes that
// disc provides open without signing in. Online multiplayer always needs the
// verified Illicit sign-in. discs: [{ discId, modes: ['zombies', ...] }].
export const OFFLINE_CHANNELS = Object.freeze(['zombies', 'survival', 'coop']);
export function discOpensChannel(channel, discs = []) {
  return OFFLINE_CHANNELS.includes(channel) && Array.isArray(discs) && discs.some(d => Array.isArray(d?.modes) && d.modes.includes(channel));
}
export function channelOpen(channel, status, hostname, now = Date.now(), { discs = [] } = {}) {
  if (channel === 'customize' || channel === 'disc') return true;
  if (!['multiplayer', 'zombies', 'survival', 'coop', 'director'].includes(channel)) return false;
  return gameChannelsOpen(status, hostname, now) || discOpensChannel(channel, discs);
}
