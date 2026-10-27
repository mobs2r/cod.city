// One merged catalogue. Source titles describe provenance, never unlock pools.
// These are editable cod.city defaults, NOT claimed retail unlock milestones.
export const DEFAULT_COSMETIC_UNLOCK_POLICY = Object.freeze({
  label: 'cod.city defaults — not retail milestones',
  standard: Object.freeze({ free: true }),
  solid: Object.freeze({ counter: 'matches', minimum: 1 }),
  'calling-card': Object.freeze({ counter: 'matches', minimum: 1 }),
  pattern: Object.freeze({ counter: 'kills', minimum: 25 }),
  'pack-a-punch': Object.freeze({ counter: 'bestZombieRound', minimum: 10 }),
  emblem: Object.freeze({ counter: 'level', minimum: 5 }),
  charm: Object.freeze({ free: true }),
});

const counters = Object.freeze(['matches', 'kills', 'bestZombieRound', 'level']);
const safeId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;

export function cosmeticId(item) {
  if (typeof item === 'string') item = { id: item };
  if (!item || typeof item !== 'object') return null;
  if (safeId(item.cosmeticId)) return item.cosmeticId.toLowerCase();
  let name = typeof item.name === 'string' && item.name ? item.name : item.id;
  if (typeof name !== 'string') return null;
  if (safeId(item.source)) name = name.replace(new RegExp('^' + item.source + '[-_]', 'i'), '');
  // Disc prefixes are retained only in provenance metadata, never cosmetic IDs.
  name = name.replace(/^[a-z0-9]{6}-(?=(?:camo|solid_camo|cardtitle|cardicon|rank_prestige|emblem)_)/i, '');
  const stem = name.toLowerCase().replace(/^~/, '').replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (!safeId(stem)) return null;
  if (stem === 'standard') return stem;
  const kind = item.kind === 'playercard' ? 'calling-card' : item.kind === 'emblem' ? 'emblem' : item.kind === 'camo' ? 'camo' : null;
  return kind && !stem.startsWith(kind + '-') ? `${kind}-${stem}` : stem;
}

export function cosmeticUnlockKind(item) {
  if (typeof item === 'string') item = { id: item };
  if (!item || typeof item !== 'object') return null;
  if (Object.hasOwn(DEFAULT_COSMETIC_UNLOCK_POLICY, item.unlockKind) && item.unlockKind !== 'label') return item.unlockKind;
  const name = [item.id, item.name, item.cosmeticId].filter(value => typeof value === 'string').join(' ').toLowerCase();
  if (item.kind === 'standard' || /(?:^|\s)standard(?:$|\s)/.test(name)) return 'standard';
  if (item.kind === 'playercard' || item.kind === 'calling-card') return 'calling-card';
  if (item.kind === 'emblem') return 'emblem';
  if (item.kind === 'charm' || item.unlockKind === 'charm') return 'charm';
  if (/pack[-_ ]?a[-_ ]?punch|packapunch/.test(name)) return 'pack-a-punch';
  if (/solid[-_]camo|camo[-_]gold/.test(name)) return 'solid';
  if (item.kind === 'camo') return 'pattern';
  return null;
}

export function normalizeVerifiedProgress(value, accountId) {
  if (!safeId(accountId) || !value || value.verified !== true || value.account_id !== accountId || !counters.every(key => count(value[key]))) return null;
  return { verified: true, account_id: accountId, ...Object.fromEntries(counters.map(key => [key, value[key]])) };
}

export function cosmeticAccess(item, { preview = false, progress = null, policy = DEFAULT_COSMETIC_UNLOCK_POLICY } = {}) {
  const id = cosmeticId(item), kind = cosmeticUnlockKind(item);
  if (!id) return { id: null, unlocked: false, reason: 'invalid-cosmetic', preview: false };
  if (preview === true) return { id, unlocked: true, reason: 'preview', preview: true };
  const requirement = kind && policy?.[kind];
  if (kind === 'standard' && requirement?.free === true) return { id, unlocked: true, reason: 'standard', preview: false };
  if (requirement?.free === true) return { id, unlocked: true, reason: 'free', preview: false };
  if (!requirement || !counters.includes(requirement.counter) || !count(requirement.minimum)) return { id, unlocked: false, reason: 'policy-pending', preview: false };
  const verified = normalizeVerifiedProgress(progress, progress?.account_id);
  const current = verified ? verified[requirement.counter] : null;
  return { id, unlocked: current !== null && current >= requirement.minimum, reason: current === null ? 'verified-progress-required' : current >= requirement.minimum ? 'earned' : 'progress-required',
    preview: false, counter: requirement.counter, minimum: requirement.minimum, current };
}
