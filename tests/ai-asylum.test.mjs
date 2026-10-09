import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseEntityString } from '../web/runtime/native-map-ents.mjs';
import { buildAsylumZombies, asylumDoorOrder } from '../web/game/ai/levels/zm_asylum.mjs';
import { createPathGraph } from '../web/game/ai/path-graph.mjs';
import { applyBlockers } from '../web/game/ai/kino-navigation.mjs';
import { createZoneManager } from '../web/game/ai/zone-manager.mjs';

const mapEnts = new URL('../.runtime/host/RVYE52/DATA/files/mp_asylum/mp_asylum.mapEnts', import.meta.url);
const ents = await readFile(mapEnts).then(b => parseEntityString(new TextDecoder('latin1').decode(b).replace(/\0+$/, '')), () => null);

test('zm_asylum: landmark zones, windows, doors and box from mp_asylum.mapEnts', { skip: !ents && 'mp_asylum.mapEnts not extracted' }, () => {
  const { paths, sources, blockers, map } = buildAsylumZombies(ents);
  assert.equal(paths.count, 362);
  assert.equal(Object.keys(sources.zones).length, 10);
  assert.deepEqual(sources.initialZones, ['area6_zone']);
  assert.deepEqual(sources.unreachableAreas, []);
  assert.ok(sources.windows.length >= 10 && sources.windows.length === map.windows.length);
  assert.ok(map.windows.every(w => w.chunks.length === 6));
  assert.equal(sources.box.filter(b => b.start).length, 1);
  assert.equal(asylumDoorOrder(sources).length, Object.keys(sources.zones).length - 1);
  // Start zone closed off: only area6 spawners; with every door open all zones join.
  const zm = createZoneManager(sources);
  assert.ok(zm.update([sources.box[0].origin]).enemy.every(s => s.zone === 'area6_zone'));
  zm.applyFlags(new Set(asylumDoorOrder(sources)));
  assert.ok(zm.state.every(z => z.enabled));
  // Every window and rise spot reaches the start box with every door open, and none of
  // the start zone's spots reach past a closed door.
  const graph = createPathGraph(paths), nav = applyBlockers(graph, blockers, sources), start = graph.nearest(sources.box[0].origin, { maxDist: 512, maxDz: 120 });
  nav.update(new Set(asylumDoorOrder(sources)));
  for (const w of sources.windows) assert.ok(graph.findPath(w.mantle.begin, start), w.name);
  for (const z of Object.values(sources.zones)) for (const r of z.riseLocations) assert.ok(graph.findPath(graph.nearest(r.origin, { maxDist: 64, maxDz: 32 }), start));
  nav.update(new Set());
  const other = sources.zones.area9_zone.riseLocations[0].origin;
  assert.equal(graph.findPath(start, graph.nearest(other, { maxDist: 64, maxDz: 32 }), { allow: (f, l) => !nav.isMantle(f, l.to) }), null);
});
