import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { CODCITY_NAME, CODCITY_VERSION, CODCITY_LABEL } from '../web/product.mjs';

// Gameplay-side files whose strings can reach the screen (HUD, prompts,
// lobby notes, errors, loading text). The menu side is checked by the web thread.
const root = new URL('../', import.meta.url);
async function files(dir, pattern) { return (await readdir(new URL(dir, root))).filter(n => pattern.test(n)).map(n => dir + n); }

test('cod.city is the product name with a version; no franchise name in gameplay-side text', async () => {
  assert.equal(CODCITY_NAME, 'cod.city'); assert.match(CODCITY_VERSION, /^\d+\.\d+\.\d+$/); assert.equal(CODCITY_LABEL, `cod.city v${CODCITY_VERSION}`);
  const list = [...await files('web/game/', /\.(mjs|css)$/), ...await files('web/runtime/', /\.mjs$/), ...await files('runtime/', /\.mjs$/), 'server.mjs', 'MATCHMAKING.md', 'web/product.mjs'];
  const offenders = [];
  for (const path of list) { const text = await readFile(new URL(path, root), 'utf8'); if (/call of duty/i.test(text)) offenders.push(path); }
  assert.deepEqual(offenders, []);
});
