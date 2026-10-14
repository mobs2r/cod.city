export const CUSTOMIZATION_LEVEL = 1;

// Online unlocks only use the verified account's server-returned progress.
// Offline ranks are explicitly local and cannot grant an Omerta entitlement.
export function playerUnlocks({ account, progress, localLevel = 1 } = {}) {
  const value = account?.verified ? progress?.level : localLevel;
  const level = Number.isSafeInteger(value) && value >= 1 ? value : 1;
  return { level, requiredLevel: CUSTOMIZATION_LEVEL, customization: level >= CUSTOMIZATION_LEVEL, classes: level >= CUSTOMIZATION_LEVEL };
}
