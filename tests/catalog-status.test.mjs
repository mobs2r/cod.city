import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogErrorMessage } from '../web/catalog-status.mjs';
import { readFile } from 'node:fs/promises';
test('catalog diagnostics distinguish sign-in from a missing protected index without exposing URLs', () => {
  assert.match(catalogErrorMessage(403), /Sign in/);
  assert.match(catalogErrorMessage(503, { code: 'pack_index_http_404', release: 'v0.2/playable-pack' }), /index missing \(v0.2\/playable-pack\)/);
  assert.doesNotMatch(catalogErrorMessage(503, { release: 'https://cdn.test/?token=secret' }), /secret|https/);
});
test('failed catalogs can retry and access refresh recovers without a sign-out or fabricated readiness', async () => {
  const app = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const menu = await readFile(new URL('../web/cod-menu.mjs', import.meta.url), 'utf8');
  assert.match(app, /!state\.catalogError && launch\.available/);
  assert.match(app, /state\.catalogError && !state\.session && gameChannelsOpen\(value/);
  assert.match(app, /retryCatalog: \(\) => void loadCatalog\(\)/);
  assert.match(menu, /role="alert"/); assert.match(menu, /escapeHTML\(view.catalogError\)/);
  assert.match(menu, /Retry map catalog/);
});
