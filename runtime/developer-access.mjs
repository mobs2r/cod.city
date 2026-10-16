// Read only from the authenticated Omerta server, never from session names,
// browser storage or a client-submitted account/role flag.
export function normalizeDeveloperAccess(value, now = Date.now()) {
  const enabled = value?.schema === 1 && value.enabled === true && value.scope === 'codcity-developer'
    && value.allItems === true && Number.isSafeInteger(value.expiresAt)
    && value.expiresAt > now && value.expiresAt <= now + 120000;
  return { schema: 1, enabled, scope: 'codcity-developer', allItems: enabled, expiresAt: enabled ? value.expiresAt : 0 };
}
export function applyDeveloperAccess(status, account, grant, now = Date.now()) {
  const developer = normalizeDeveloperAccess(grant, now);
  if (account?.verified !== true || !status.accountVerified || status.identity?.sessionShared !== true || !developer.enabled) return status;
  status.developerAccess = developer;
  // Developer access is an instance authorization, not Steam/Xbox ownership.
  status.access = { status: 'developer', requiredTitles: [], titles: {}, expiresAt: developer.expiresAt };
  return status;
}
