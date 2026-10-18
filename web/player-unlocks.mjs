import { MAX_RANK } from './profile.mjs';

export const CUSTOMIZATION_LEVEL = 1;

// Online unlocks only use the verified account's server-returned progress.
// Offline ranks are explicitly local and cannot grant an Omerta entitlement.
// The displayed cap matches the server: rank 40.
export function playerUnlocks({ account, progress, localLevel = 1 } = {}) {
  const value = account?.verified ? progress?.level : localLevel;
  const level = Math.min(MAX_RANK, Number.isSafeInteger(value) && value >= 1 ? value : 1);
  return { level, requiredLevel: CUSTOMIZATION_LEVEL, customization: level >= CUSTOMIZATION_LEVEL, classes: level >= CUSTOMIZATION_LEVEL };
}
