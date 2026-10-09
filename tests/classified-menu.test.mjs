import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('the lowercase i opens a single fictional About Us archive without presenting legal advice', async () => {
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../web/app.mjs', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/menu-polish.css', import.meta.url), 'utf8');

  assert.match(html, /class="boot-letter boot-i"[^>]*>[\s\S]*id="classified-key" class="boot-i-dot" role="button" tabindex="0"/);
  assert.match(html, /id="classified-dialog" class="city-dialog classified-dialog" aria-label="About Us"/);
  assert.match(html, /<h1>About Us<\/h1>/);
  assert.match(html, /COD\.CiTY is an ode to the golden age of/);
  assert.match(html, /class="classified-redaction" aria-label="redacted"/);
  assert.match(html, /class="classified-redaction classified-redaction-wide" aria-label="Microsoft Corporation, Nintendo Corporation Limited, Sony Group Corporation, or Valve Corporation"/);
  assert.match(html, /NOT LEGAL ADVICE/);
  assert.doesNotMatch(html, /DEAD OPS|LEGAL \/\/ PROVENANCE/);
  assert.match(app, /function openClassified\(trigger = \$\('#classified-key'\)\)/);
  assert.match(app, /showDialog\('classified-dialog', trigger\)/);
  assert.match(app, /classifiedKey\?\.addEventListener\('keydown'/);
  assert.match(app, /classifiedKey\?\.addEventListener\('keydown'[\s\S]*?event\.stopPropagation\(\)/);
  assert.match(app, /if \(event\.defaultPrevented \|\| document\.querySelector\('dialog\[open\]'\)\) return/);
  const portal = await readFile(new URL('../web/boot-portal.mjs', import.meta.url), 'utf8');
  assert.match(portal, /event\.target\?\.closest\?\.\('#classified-key'\)\) return/);
  assert.match(css, /\.classified-dialog\{[^}]*max-height:92svh/);
  assert.match(css, /\.classified-redaction\{[^}]*background:#0b120d/);
  assert.match(css, /\.boot-mark \.boot-i\{[^}]*pointer-events:auto/);
  assert.match(css, /\.boot-i-dot:focus-visible\{outline:none/);
});
