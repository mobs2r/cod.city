import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createBanList } from '../runtime/admin/bans.mjs';
import { openAdminStore } from '../runtime/admin/store.mjs';
import { BAN_DETAIL_MAX, BAN_REASONS, banDetail, banReasonId, banReasonText } from '../runtime/admin/reasons.mjs';

const IDS = ['cheating', 'exploiting', 'griefing', 'harassment', 'hate_speech', 'impersonation', 'ban_evasion', 'underage', 'spam', 'other'];

test('shared ban reasons have an id, a label, and a default duration', () => {
  assert.deepEqual(BAN_REASONS.map(reason => reason.id), IDS);
  for (const reason of BAN_REASONS) {
    assert.ok(reason.label);
    assert.match(reason.defaultDuration, /^(perm|\d{1,5}[mhdw])$/);
  }
  assert.equal(banReasonId('Cheating'), 'cheating');
  assert.equal(banReasonId('hate'), '');
  assert.equal(banDetail('  ' + 'x'.repeat(200)), 'x'.repeat(BAN_DETAIL_MAX));
  assert.equal(banReasonText('cheating', 'speedhack'), 'speedhack');
  assert.equal(banReasonText('cheating', ''), 'Cheating');
});

test('a global report uses the rev 2 reportBan body', async () => {
  const store = await openAdminStore({ databaseUrl: 'memory', standalone: true, rootDir: '/tmp' });
  let body;
  const omerta = { async reportBan(payload) { body = payload; return { ok: true }; } };
  const bans = createBanList({ store, omerta, serverName: 'local', mode: 'standalone', now: () => 1_700_000_000_000 });
  const row = await bans.create({ accountId: '123e4567-e89b-42d3-a456-426614174000', steamId: '76561198000000000', playerName: 'A', scope: 'global', reason: 'cheating', notes: 'x'.repeat(200), actorId: 'admin' });
  assert.equal(row.reason, 'cheating');
  assert.equal(row.notes.length, BAN_DETAIL_MAX);
  const report = await bans.reportBan(row, { accountId: '123e4567-e89b-42d3-a456-426614174099', rank: 'owner' });
  assert.equal(report.reported, true);
  assert.equal(report.via, 'reportBan');
  assert.equal(body.reasonId, 'cheating');
  assert.equal(body.reason, 'x'.repeat(BAN_DETAIL_MAX));
  assert.equal(body.scope, 'all');
  assert.equal(body.linkId, row.account_id);
  assert.equal(body.actor, '123e4567-e89b-42d3-a456-426614174099');
  const legacy = createBanList({ store, client: { legacyReady: true, async call() { throw Error('legacy path'); } }, serverName: 'local', mode: 'standalone' });
  assert.deepEqual(await legacy.reportBan(row, { steamId: '76561198000000000', rank: 'owner' }), { reported: false });
  await store.close();
});

test('the admin ban form uses reason ids, default durations, and a 160 character detail', async () => {
  const panel = await readFile(new URL('../web/admin/panel.mjs', import.meta.url), 'utf8');
  const section = panel.slice(panel.indexOf("if (tab === 'bans')"), panel.indexOf("if (tab === 'admins')"));
  assert.match(section, /data-duration/);
  assert.match(section, /maxlength="160"/);
  assert.match(section, /reason\.id/);
  assert.match(section, /defaultDuration/);
});
