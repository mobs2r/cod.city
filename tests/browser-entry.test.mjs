import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const specifier = /import\s*(?:[^'"\n]*?\sfrom\s*)?['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;

function walk(file, seen, outside) {
  if (seen.has(file)) return;
  seen.add(file);
  const rel = relative(root, file);
  if (rel.startsWith('..') || (!rel.startsWith('web/') && rel !== 'web')) outside.push(rel);
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(specifier)) {
    walk(resolve(dirname(file), match[1] || match[2]), seen, outside);
  }
}

test('the main page module graph stays inside web/', () => {
  const outside = [];
  walk(resolve(root, 'web/app.mjs'), new Set(), outside);
  assert.deepEqual(outside, []);
});
