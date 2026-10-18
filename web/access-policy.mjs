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
export function hasGameAccess(status, now = Date.now()) {
  if (hasDeveloperAccess(status, now)) return true;
  const access = status?.access;
  return hasVerifiedAccount(status) &&
    access?.status === 'verified' && Number.isSafeInteger(access.expiresAt) && access.expiresAt > now &&
    REQUIRED_TITLES.every(title => access.titles?.[title]?.status === 'verified' &&
      ['steam', 'xbox', 'psn', 'disc'].includes(access.titles[title].provider));
}
// Signed-out and unentitled players only get these two shelves. Every game,
// editor, and disc-asset channel stays locked until hasGameAccess (verified
// titles, or a cod.city developer grant).
export const PUBLIC_CHANNELS = Object.freeze(['info', 'licenses']);
const SHELF_CHANNELS = Object.freeze(['multiplayer', 'zombies', 'survival', 'coop', 'director', 'customize']);
export function channelAccessible(channel, status, now = Date.now()) {
  if (PUBLIC_CHANNELS.includes(channel)) return true;
  return SHELF_CHANNELS.includes(channel) && hasGameAccess(status, now);
}

// Local development only: the server attests it is bound to loopback, was
// reached over loopback and is not a hosted (PORT-injected) build. The page
// must also be served from a loopback hostname. This can show the local
// profile UI. It is not an entitlement, it does not open a game channel, and
// /api/launch never honors it.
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
export function gameChannelsOpen(status, _hostname, now = Date.now()) {
  return hasGameAccess(status, now);
}

// Disc files the player loads in the browser never open a channel. They are
// not a sign-in and not an entitlement. OFFLINE_CHANNELS names the modes that
// used to open that way; discOpensChannel stays false so nothing can grant
// them from a disc list.
export const OFFLINE_CHANNELS = Object.freeze(['zombies', 'survival', 'coop']);
export function discOpensChannel(_channel, _discs = []) {
  return false;
}
export function channelOpen(channel, status, _hostname, now = Date.now()) {
  if (PUBLIC_CHANNELS.includes(channel)) return true;
  if (!SHELF_CHANNELS.includes(channel)) return false;
  return hasGameAccess(status, now);
}
