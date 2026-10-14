import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
const footer = html.match(/<footer class="corporation-footer illicit-footer">([\s\S]*?)<\/footer>/)[1];

test('footer links keep Xbox Labs between Omerta Chat and Mayflash', () => {
  const nav = footer.match(/<nav[^>]*>([\s\S]*?)<\/nav>/)[1];
  const links = [...nav.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)/g)];
  assert.deepEqual(links.map(link => link[2]), ['Platform', 'Omerta Chat', 'Xbox Labs', 'Mayflash']);
  assert.equal(links[2][1], 'https://labs.xbox.com/en-CA/');
});

test('Xbox Labs has a separate accessible logo link without partnership copy', async () => {
  assert.match(footer, /class="xbox-labs-link"[^>]*href="https:\/\/labs\.xbox\.com\/en-CA\/"/);
  assert.match(footer, /not affiliated with Xbox Labs/);
  assert.match(footer, /alt="Xbox Labs"/);
  assert.doesNotMatch(footer, /illicit-cross|official partner|×/i);
  for (const link of footer.matchAll(/<a\b[^>]*>/g)) {
    assert.match(link[0], /target="_blank"/);
    assert.match(link[0], /rel="noopener noreferrer"/);
  }
  const svg = await readFile(new URL('../web/assets/brand/xbox-labs.svg', import.meta.url), 'utf8');
  assert.match(svg, /viewBox="0 0 400 139\.89"/);
  assert.doesNotMatch(svg, /<script|<foreignObject|href=/i);
});
