import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
test('home removes local-file and SD-card controls from the hosted shell', async () => {
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="sd-button"|id="disc-dialog"|id="local-pack-folder"|id="disc-folder"|id="disc-image"/);
});
