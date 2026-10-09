import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Playtest: the Quick Revive machine floated in the foyer, yawed 270 degrees
// off, because its targetname is shared with a centred clip brush ("*276").
const map = JSON.parse(await readFile(new URL('../build/kino-map.json', import.meta.url), 'utf8'));

test('every perk machine and Pack-a-Punch is placed from its script_model, not a clip brush', () => {
  for (const p of map.perks) assert.match(p.machine.model, /^zombie_vending_/, p.perk);
  assert.match(map.packAPunch.machine.model, /^zombie_vending_packapunch/);
});

test('Quick Revive stands on the foyer floor facing the room (MapEnts script_model)', () => {
  const qr = map.perks.find(p => p.perk === 'specialty_quickrevive');
  assert.deepEqual(qr.machine.origin, [531, -1261.5, 79]);
  assert.deepEqual(qr.machine.angles, [0, 270, 0]);
});
