import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCampaignAdapter, campaignBodyKind, CAMPAIGN_BODIES, CAMPAIGN_PREVIEW_STAGE } from '../web/game/campaign-adapter.mjs';
import { launchAvailability } from '../web/game/match-runtime.mjs';

const root = new URL('../', import.meta.url);
const slices = await readFile(new URL('build/playable-slices.json', root), 'utf8').then(j => JSON.parse(j).slices).catch(() => null);
const t4 = await readFile(new URL('build/native-t4-status.json', root), 'utf8').then(JSON.parse).catch(() => null);

test('campaign bodies follow the spawner team and the named heroes', () => {
  assert.equal(campaignBodyKind({ team: 'axis', classname: 'actor_axis_jap_reg_type99rifle' }), 'axis');
  assert.equal(campaignBodyKind({ team: 'allies', classname: 'actor_ally_us_usmc_thompson' }), 'allies');
  assert.equal(campaignBodyKind({ team: 'allies', classname: 'actor_ally_us_usmc_hero1' }), 'hero1');
  assert.equal(campaignBodyKind({ team: 'allies', classname: 'actor_ally_us_usmc_hero2' }), 'hero2');
  // Every body the adapter can choose is a verified WaW body.
  if (t4) for (const name of Object.values(CAMPAIGN_BODIES).flat()) assert.ok(t4.levels.mak.bodies[name], name);
});

test('Makin launches from the Co-op channel as a labelled preview only', context => {
  if (!slices) return context.skip('build/playable-slices.json is not present.');
  const slice = slices.find(s => s.mode === 'coop');
  if (!slice) return context.skip('The Makin campaign slice is not listed (native-t4 not verified).');
  assert.equal(slice.discId, 'RVYE52'); assert.equal(slice.level, 'mak'); assert.equal(slice.readiness.gameplayReady, false);
  const adapter = createCampaignAdapter(), config = { mode: 'coop', mapId: 'campaign', source: 'RVYE52', players: 1 };
  assert.equal(launchAvailability(config, { slices, adapter }).available, false, 'never available without the local preview unlock');
  const preview = launchAvailability(config, { slices, adapter, preview: true });
  assert.equal(preview.available, true); assert.equal(preview.preview, true); assert.equal(preview.stage.id, CAMPAIGN_PREVIEW_STAGE.id);
  assert.equal(launchAvailability({ ...config, source: 'SC7E52' }, { slices, adapter, preview: true }).available, false, 'other titles have no campaign slice yet');
});

test('the campaign adapter refuses other modes and titles', async () => {
  await assert.rejects(createCampaignAdapter().initialize({ mode: 'coop', source: 'SC7E52' }, null, {}), /World at War campaign preview only/);
  await assert.rejects(createCampaignAdapter().initialize({ mode: 'zombies', source: 'RVYE52' }, null, {}), /World at War campaign preview only/);
});
