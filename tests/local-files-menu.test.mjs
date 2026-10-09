import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { localFileEntries, DISC_TITLES } from '../web/disc-library.mjs';

test('file menu lists only opened files, retaining readiness and pack status', () => {
  assert.deepEqual(localFileEntries(), []);
  assert.deepEqual(localFileEntries([], true), [{ title: 'Game folder', status: 'Zombies & Survival preview', ready: true }]);
  const [discId, title] = Object.entries(DISC_TITLES)[0];
  const entries = localFileEntries([{ discId, modes: ['zombies'] }, { discId: 'unknown', title: 'My disc', modes: [] }]);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], { title: title.title, status: 'Zombies', ready: true });
  assert.deepEqual(entries[1], { title: 'My disc', status: 'Files missing', ready: false });
});

test('one primary picker stays visible while raw-disc imports remain collapsed', async () => {
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  const dialog = html.match(/<dialog id="disc-dialog"[\s\S]*?<\/dialog>/)[0];
  assert.match(dialog, /Open game folder/);
  assert.match(dialog, /<details><summary>Disc imports<\/summary>/);
  assert.doesNotMatch(dialog, /<details[^>]*\bopen\b/);
  assert.match(dialog, /id="disc-list" hidden/);
  for (const id of ['local-pack-folder', 'disc-folder', 'disc-image']) assert.equal((dialog.match(new RegExp(`id="${id}"`, 'g')) ?? []).length, 1);
});
