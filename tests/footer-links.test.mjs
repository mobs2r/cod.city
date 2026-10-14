import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
const footer = html.match(/<footer class="corporation-footer illicit-footer">([\s\S]*?)<\/footer>/)[1];

test('footer keeps only Platform, Omerta Chat and Mayflash links', () => {
  const nav = footer.match(/<nav[^>]*>([\s\S]*?)<\/nav>/)[1];
  const links = [...nav.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)/g)];
  assert.deepEqual(links.map(link => link[2]), ['Platform', 'Omerta Chat', 'Mayflash']);
});

test('footer has no Xbox Labs branding and keeps accessible external links', async () => {
  assert.doesNotMatch(html, /xbox[ -]?labs|labs\.xbox/i);
  assert.doesNotMatch(footer, /illicit-cross|official partner|×/i);
  for (const link of footer.matchAll(/<a\b[^>]*>/g)) {
    assert.match(link[0], /target="_blank"/);
    assert.match(link[0], /rel="noopener noreferrer"/);
  }
});
