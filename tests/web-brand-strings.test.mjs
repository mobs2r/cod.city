import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { cityWordmark } from '../web/brand.mjs';
import { menuTickerContent } from '../web/menu-ticker.mjs';

// Menu-side files (the web thread's half of brand-strings.test.mjs): players only ever
// see "cod.city" and its version, never another franchise name.
const root = new URL('../', import.meta.url);
test('no franchise name in menu-side text', async () => {
  const list = [...(await readdir(new URL('web/', root))).filter(n => /\.(mjs|css|html)$/.test(n)).map(n => 'web/' + n)];
  const offenders = [];
  for (const path of list) if (/call\s*of\s*duty/i.test(await readFile(new URL(path, root), 'utf8'))) offenders.push(path);
  assert.deepEqual(offenders, []);
});

test('the cod.city menu shows the splash wordmark on top and the version in its ticker', async () => {
  const menu = await readFile(new URL('web/cod-menu.mjs', root), 'utf8'), app = await readFile(new URL('web/app.mjs', root), 'utf8');
  const wordmark = cityWordmark('cod-brand');
  assert.equal(wordmark.replace(/<[^>]*>/g, ''), 'cod.city');
  assert.ok(wordmark.includes('role="img" aria-label="cod.city"'));
  assert.throws(() => cityWordmark('"><script>'), /Invalid logo class/);
  assert.match(menuTickerContent('0.1.0',{name:'Player',level:1}), /<span>cod\.city v0\.1\.0<\/span>/);
  assert.match(menu,/menuTickerTrackMarkup\(view.version,profile\)/);
  assert.match(app, /version: CODCITY_VERSION/);
});
