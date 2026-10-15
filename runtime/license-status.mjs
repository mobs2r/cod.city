import { REQUIRED_TITLES } from '../web/access-policy.mjs';

const STATES = new Set(['configuration-required', 'consent-required', 'authorization-required', 'rate-limited', 'service-unavailable', 'checked']);
const ITEM_STATES = new Set(['verified', 'unconfirmed', 'not-found', 'service-unavailable', 'authorization-required', 'rate-limited']);
const CATALOG_KINDS = new Set(['Game', 'Durable', 'Consumable', 'UnmanagedConsumable']);
const text = (value, limit) => typeof value === 'string' ? value.replace(/[<>\u0000-\u001f\u007f]/g, '').slice(0, limit) : '';
function normalizeCatalog(value, now, expiresAt) {
  if (!Array.isArray(value?.entries) || value.entries.length > 3000) return undefined;
  const seen = new Set(), entries = [];
  for (const entry of value.entries) {
    if (!/^[A-Z0-9]{12}$/.test(entry?.productId || '') || seen.has(entry.productId) || !CATALOG_KINDS.has(entry.kind)
        || !Array.isArray(entry.skus) || !entry.skus.length || entry.skus.length > 100) continue;
    seen.add(entry.productId);
    const skus = [], seenSkus = new Set();
    for (const sku of entry.skus) {
      if (!/^[A-Z0-9]{4}$/.test(sku?.skuId || '') || seenSkus.has(sku.skuId)) continue;
      seenSkus.add(sku.skuId);
      const verified = sku.status === 'verified' && Number.isSafeInteger(sku.expiresAt) && sku.expiresAt > now && sku.expiresAt <= expiresAt;
      skus.push({ skuId: sku.skuId, status: verified ? 'verified' : sku.status === 'verified' ? 'unconfirmed'
        : ITEM_STATES.has(sku.status) ? sku.status : 'service-unavailable', expiresAt: verified ? sku.expiresAt : 0 });
    }
    if (!skus.length) continue;
    entries.push({ productId: entry.productId, name: text(entry.name, 240), kind: entry.kind,
      platforms: (Array.isArray(entry.platforms) ? entry.platforms : []).map(p => text(p,40)).slice(0,12), skus,
      status: skus.some(s=>s.status==='verified') ? 'verified' : skus.some(s=>s.status==='unconfirmed') ? 'unconfirmed' : skus[0].status });
  }
  return { generatedAt: Number.isFinite(Date.parse(value.generatedAt)) ? value.generatedAt : null,
    markets: (Array.isArray(value.markets)?value.markets:[]).filter(m=>/^[A-Z]{2}$/.test(m)).slice(0,10),
    visibilityConfirmed: false, complete: value.complete === true && entries.length === value.entries.length
      && entries.every(p=>p.skus.every(s=>['verified','unconfirmed','not-found'].includes(s.status))), entries };
}
// Copy only public result fields from the authenticated Omerta service.
// No client claims, tokens, product mappings or source identities survive.
export function normalizeXboxLicenses(value, now = Date.now()) {
  const result = { schema: 1, provider: 'xbox', configured: value?.configured === true,
    status: STATES.has(value?.status) ? value.status : 'service-unavailable', titles: {}, checkedAt: 0, expiresAt: 0 };
  if (!result.configured && ['credentials-missing','catalog-invalid','certificate-invalid'].includes(value?.configurationIssue)) result.configurationIssue=value.configurationIssue;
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
    result.titles[title] = { provider: 'xbox', status: verified ? 'verified' : ['not-configured','unconfirmed'].includes(input?.status) ? input.status : 'not-found',
      expiresAt: verified ? input.expiresAt : 0 };
  }
  const catalog = normalizeCatalog(value.catalog, now, result.expiresAt);
  if (catalog) result.catalog = catalog;
  return result;
}

export function applyXboxLicenses(status, account, licenses, now = Date.now()) {
  const result = normalizeXboxLicenses(licenses, now);
  // Detailed SKU inventory belongs in account settings, not gameplay polling.
  delete result.catalog;
  status.providers.xbox = { ...status.providers.xbox, configured: result.configured, status: result.status };
  status.licenses = { xbox: result };
  if (account?.verified !== true || !status.accountVerified || status.identity?.sessionShared !== true) return status;
  const verified = result.status === 'checked' && REQUIRED_TITLES.every(title => result.titles[title]?.status === 'verified');
  status.access = { status: verified ? 'verified' : 'locked', requiredTitles: [...REQUIRED_TITLES],
    expiresAt: verified ? Math.min(...REQUIRED_TITLES.map(title => result.titles[title].expiresAt)) : 0, titles: result.titles };
  return status;
}
