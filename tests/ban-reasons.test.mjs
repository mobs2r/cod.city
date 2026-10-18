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

test('a global report keeps gKnuckle reason text and adds reason_id', async () => {
  const store = await openAdminStore({ databaseUrl: 'memory', standalone: true, rootDir: '/tmp' });
  let body;
  const client = { legacyReady: true, async call(request) { body = request.body; return { ok: true }; } };
  const bans = createBanList({ store, client, serverName: 'local', mode: 'standalone', now: () => 1_700_000_000_000 });
  const row = await bans.create({ steamId: '76561198000000000', playerName: 'A', scope: 'global', reason: 'cheating', notes: 'x'.repeat(200), actorId: 'admin' });
  assert.equal(row.reason, 'cheating');
  assert.equal(row.notes.length, BAN_DETAIL_MAX);
  const report = await bans.reportBan(row, { steamId: '76561198000000000', rank: 'owner' });
  assert.equal(report.reported, true);
  assert.equal(body.reason_id, 'cheating');
  assert.equal(body.reason, 'x'.repeat(BAN_DETAIL_MAX));
  assert.equal(body.source, 'cod.city');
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
