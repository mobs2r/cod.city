import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createDedicatedMatch } from '../runtime/dedicated/match.mjs';
import { openDedicatedStandings } from '../runtime/dedicated/standings.mjs';
import { fixture, stats, players } from './helpers/dedicated-fixture.mjs';

const run = (match, n) => { for (let i = 0; i < n; i++) match.step(); };
async function completed({ zombies = false, rounds = 1, eligible = true, extraTicks = 0, roster = players } = {}) {
  const f = fixture({ eligible });
  const m = await createDedicatedMatch({ mode: zombies ? 'zombies' : 'tdm', mapId: 'test_map', players: roster, arena: f.arena, stats, weapon: 'test_rifle' });
  if (zombies) {
    run(m, 600 + extraTicks);
    for (let i = 1; i <= rounds; i++) f.zombieHost.emit('round_end', { round: i });
    for (const p of roster) f.zombieHost.damagePlayer(p.id, 100);
  } else { m.input('p1', { seq: 0, fire: true }); run(m, 36001); }
  return m.receipt();
}
async function withStore(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'cod-dedicated-'));
  try { await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test('standings persist server results once across concurrent settlement and restarts', async () => withStore(async dir => {
  const receipt = await completed(), store = await openDedicatedStandings(dir);
  try {
    const settled = await Promise.all([store.settle(receipt), store.settle(receipt), store.settle(receipt)]);
    assert.equal(settled.filter(r => r.accepted).length, 1);
    assert.equal(store.ranked()[0].rating, 1016); assert.equal(store.ranked()[1].rating, 984);
    assert.equal(store.ranked()[0].matches, 1);
    await assert.rejects(openDedicatedStandings(dir), { code: 'EEXIST' });
  } finally { await store.close(); }
  const reopened = await openDedicatedStandings(dir);
  try {
    assert.equal(reopened.ranked()[0].rating, 1016);
    assert.equal((await reopened.settle(receipt)).duplicate, true);
    assert.equal((await readFile(join(dir, 'standings.jsonl'), 'utf8')).trim().split('\n').length, 1);
  } finally { await reopened.close(); }
}));

test('standings refuse browser JSON and incomplete-coverage simulation receipts', async () => withStore(async dir => {
  const store = await openDedicatedStandings(dir);
  try {
    const eligible = await completed();
    assert.throws(() => store.settle(JSON.parse(JSON.stringify(eligible))), /receipt/);
    assert.throws(() => store.settle({ authority: 'dedicated', kills: 9999 }), /receipt/);
    const partial = await completed({ eligible: false });
    assert.throws(() => store.settle(partial), /not eligible/);
    assert.deepEqual(store.ranked(), []);
  } finally { await store.close(); }
}));

test('Zombies records separate party sizes, preserve the highest completed round and break ties by time', async () => withStore(async dir => {
  const store = await openDedicatedStandings(dir);
  try {
    await store.settle(await completed({ zombies: true, rounds: 5, extraTicks: 20 }));
    await store.settle(await completed({ zombies: true, rounds: 4 }));
    assert.equal(store.zombies('test_map', 2)[0].completedRounds, 5);
    await store.settle(await completed({ zombies: true, rounds: 5 }));
    assert.equal(store.zombies('test_map', 2).length, 1); assert.equal(store.zombies('test_map', 2)[0].ticks, 600);
    await store.settle(await completed({ zombies: true, rounds: 2, roster: [players[0]] }));
    assert.equal(store.zombies('test_map', 1)[0].completedRounds, 2);
    assert.deepEqual(store.zombies('different_map', 2), []);
    assert.throws(() => store.ranked('tdm', NaN)); assert.throws(() => store.zombies('test_map', 0));
  } finally { await store.close(); }
}));

test('corrupt or incomplete journals fail closed without silently deleting records', async () => withStore(async dir => {
  const store = await openDedicatedStandings(dir); await store.settle(await completed()); await store.close();
  await appendFile(join(dir, 'standings.jsonl'), '{"partial":');
  await assert.rejects(openDedicatedStandings(dir), /Incomplete standings/);
  assert.ok((await readFile(join(dir, 'standings.jsonl'), 'utf8')).endsWith('{"partial":'));
}));
