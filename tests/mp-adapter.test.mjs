import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mpLoadout, chooseMpSpawn, MP_DEFAULT_LOADOUT, MP_PREVIEW_STAGE } from '../web/game/mp-adapter.mjs';
import { originalMultiplayerSpawns, spawnCensus } from '../web/runtime/native-mp-ents.mjs';
import { validateNativeMpManifest } from '../web/runtime/native-mp-session.mjs';
import { mpZoneChain, mpMap, MP_MAPS } from '../web/runtime/native-mp-maps.mjs';

const ent = (classname, origin, yaw = 0) => ({ classname, origin: origin.join(' '), angles: `0 ${yaw} 0` });

test('multiplayer spawns come from the original gametype classes only', () => {
  const entities = [ent('worldspawn', [0, 0, 0]), ent('mp_tdm_spawn_allies_start', [1, 2, 3], 90), ent('mp_tdm_spawn_axis_start', [4, 5, 6], 270), ent('mp_tdm_spawn', [7, 8, 9]), ent('mp_dm_spawn', [10, 11, 12])];
  const tdm = originalMultiplayerSpawns(entities, 'tdm');
  assert.deepEqual(tdm.start.map(l => l.map(s => s.origin)), [[[1, 2, 3]], [[4, 5, 6]]]); assert.equal(tdm.respawn.length, 1);
  assert.deepEqual(originalMultiplayerSpawns(entities, 'ffa').respawn[0].origin, [10, 11, 12]);
  assert.throws(() => originalMultiplayerSpawns([ent('mp_dm_spawn', [0, 0, 0])], 'tdm'), /mp_tdm_spawn/);
  assert.deepEqual(spawnCensus(entities), { mp_tdm_spawn_allies_start: 1, mp_tdm_spawn_axis_start: 1, mp_tdm_spawn: 1, mp_dm_spawn: 1 });
  const spawns = { tdm, ffa: originalMultiplayerSpawns(entities, 'ffa') };
  assert.deepEqual(chooseMpSpawn(spawns, { playlist: 'tdm', team: 1, random: () => 0 }).origin, [4, 5, 6]);
  assert.deepEqual(chooseMpSpawn(spawns, { playlist: 'tdm', initial: false, random: () => 0 }).origin, [7, 8, 9]);
  assert.deepEqual(chooseMpSpawn(spawns, { playlist: 'ffa', random: () => 0 }).origin, [10, 11, 12]);
});

test('class loadouts map to multiplayer weapons with a rig, else the default class', () => {
  const stats = { m16_mp: { rigStandIn: 'm16_zm' }, m1911_mp: { rigStandIn: 'm1911_zm' }, mp5k_mp: { rigStandIn: 'mp5k_zm' }, m14_mp: { rig: null, rigStandIn: null } };
  assert.deepEqual(mpLoadout({ primary: 'mp5k_zm', secondary: 'm1911_zm' }, stats), { primary: 'mp5k_mp', secondary: 'm1911_mp', lethal: 'frag', tactical: 'concussion' });
  assert.deepEqual(mpLoadout({ primary: 'mp5k_zm', secondary: 'm1911_zm', lethal: 'semtex', tactical: 'smoke' }, stats), { primary: 'mp5k_mp', secondary: 'm1911_mp', lethal: 'semtex', tactical: 'smoke' });
  assert.deepEqual(mpLoadout({ primary: 'm14_zm', secondary: 'thundergun_zm' }, stats), { ...MP_DEFAULT_LOADOUT });
  assert.deepEqual(mpLoadout(null, stats), { ...MP_DEFAULT_LOADOUT });
  assert.equal(mpLoadout({primary:'mp5k_zm'},{...stats,mp5k_zm:{rig:'mp5k_zm'}}).primary,'mp5k_mp','Native MP tuning takes precedence over Zombie tuning');
  assert.match(MP_PREVIEW_STAGE.summary, /no other players/);
});

test('the multiplayer zone chain is the original load order', () => {
  assert.deepEqual(mpZoneChain(mpMap('mp_nuked')).map(z => z.file), ['code_post_gfx_mp.ff', 'common_mp.ff', 'mp_nuked_loose.ff', 'common_level_temp_mp.ff', 'mp_nuked_load.ff', 'mp_nuked.ff']);
  assert.deepEqual(MP_MAPS.map(m => m.title), ['Nuketown', 'Firing Range', 'Summit', 'Array', 'Launch']);
  assert.equal(mpMap('summit').map, 'mp_mountain');
});

test('the verified multiplayer manifest validates for Nuketown and rejects tampering', async context => {
  let manifest; try { manifest = JSON.parse(await readFile(new URL('../build/native-mp-status.json', import.meta.url), 'utf8')); } catch { return context.skip('build/native-mp-status.json is not present.'); }
  if (manifest.maps?.mp_nuked?.status !== 'world-and-spawns-loaded') return context.skip('Nuketown has not been verified with its world yet.');
  const { record, chain } = validateNativeMpManifest(manifest, 'mp_nuked');
  assert.equal(chain.length, 6); assert.ok(record.world.streams.length > 0); assert.ok(record.spawns.tdm.respawn > 0);
  const bad = structuredClone(manifest); bad.maps.mp_nuked.zones.reverse();
  assert.throws(() => validateNativeMpManifest(bad, 'mp_nuked'), /zone order/);
  const stale = structuredClone(manifest); stale.maps.mp_nuked.status = 'stale';
  assert.throws(() => validateNativeMpManifest(stale, 'mp_nuked'), /not been verified/);
  assert.throws(() => validateNativeMpManifest(manifest, 'mp_havoc'), /not in the verified/); // not in the rotation
});
