import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('tile tap-in dialogs stay centered and do not grow a scrollbar', async () => {
  const css = await readFile(new URL('../web/menu-life.css', import.meta.url), 'utf8');
  const at = css.indexOf('.city-dialog.channel-preview-dialog{display:flex');
  assert.ok(at > 0, 'centered channel preview rule');
  const rule = css.slice(at, css.indexOf('}', at));
  assert.match(rule, /inset:\s*0/);
  assert.doesNotMatch(rule, /inset:\s*auto/);
  assert.match(rule, /margin:\s*auto/);
  assert.match(rule, /height:\s*fit-content/);
  assert.match(rule, /overflow:\s*hidden/);
  assert.match(rule, /scrollbar-width:\s*none/);
  assert.match(rule, /100%/);
  assert.doesNotMatch(rule, /100vw|100svh/);
  assert.match(css, /\.city-dialog\[open\]\{[^}]*translate:\s*0\s+0/);
  assert.doesNotMatch(css, /translate:\s*-50%/);
  const menu = await readFile(new URL('../web/cod-menu.css', import.meta.url), 'utf8');
  const full = menu.match(/\.city-dialog\.cod-menu-dialog\{[^}]+\}/)?.[0] ?? '';
  assert.match(full, /width:\s*100%/);
  assert.match(full, /height:\s*100%/);
  assert.match(full, /overflow:\s*hidden/);
  assert.doesNotMatch(full, /100vw|100svh/);
});
