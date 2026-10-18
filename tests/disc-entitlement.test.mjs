import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiscEntitlementCache, browserDiscEntitlement } from '../runtime/disc-entitlement.mjs';

const row = (code, title, id) => ({ disc_code: code, title_id: title, internal_id: id, bound_at: '2026-10-18T00:00:00.000Z' });
const five = ['RCDE52:cod3', 'RJAE52:cod4', 'RVYE52:waw', 'SC7E52:black-ops', 'SM8E52:mw3']
  .map((pair, index) => { const [disc_code, title_id] = pair.split(':'); return row(disc_code, title_id, (index + 1).toString(16).padStart(64, 'a')); });

test('a ban drops the fail-open grant and the browser never sees trust', async () => {
  let clock = 1_000;
  let mode = 'clear';
  const cache = createDiscEntitlementCache({
    load: async () => {
      if (mode === 'down') throw Error('down');
      return { standing: mode, discs: five, trust: { score: 12, band: 'review', review_status: 'open', overridden: true } };
    },
    now: () => clock,
    ttlMs: 1_000,
    reviewTtlMs: 1_000,
    failOpenMs: 600_000,
  });
  const open = await cache.get('link');
  assert.equal(open.complete, true);
  assert.equal(open.trustBand, 'review');
  clock += 1_001;
  mode = 'banned';
  const banned = await cache.get('link');
  assert.equal(banned.standing, 'banned');
  const shown = browserDiscEntitlement(banned);
  assert.equal(shown.standing, 'banned');
  assert.equal(Object.hasOwn(shown, 'trustBand'), false);
  assert.doesNotMatch(JSON.stringify(shown), /score|review_status|overridden|trustBand/);
  clock += 1_001;
  mode = 'down';
  const after = await cache.get('link');
  assert.equal(after.standing, 'unavailable');
  assert.equal(after.failOpen, false);
  assert.equal(after.complete, false);
});
