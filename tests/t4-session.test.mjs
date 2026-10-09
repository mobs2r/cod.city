import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { validateNativeT4Manifest, loadNativeT4Session } from '../web/runtime/native-t4-session.mjs';
import { createMapTriggers } from '../web/game/map-triggers.mjs';
import { hiddenWorldLodSurfaces, anglesToAxis } from '../web/game/kino-renderer.mjs';
import { createEntityCollision } from '../web/game/kino-entity-collision.mjs';
import { createCampaignBrushes } from '../web/game/campaign-brushes.mjs';
import * as THREE from '../web/vendor/three/three.module.js';
import { readNativeT4Animation } from '../web/runtime/native-t4-animation.mjs';
import { t4ScriptString } from '../web/runtime/native-t4-actors.mjs';

// The World at War session fetches every executable, zone and the loose
// MapEnts file by the route in build/native-t4-status.json. A real server must
// serve each with the verified bytes to loopback only, and the session must
// rebuild Makin's zones, collision, entities and a body from them.
const root = new URL('../', import.meta.url);
const sha = b => createHash('sha256').update(b).digest('hex');
const status = await readFile(new URL('build/native-t4-status.json', root), 'utf8').then(JSON.parse).catch(() => null);

test('the T4 manifest validator refuses unverified levels and bad descriptors', context => {
  if (!status) return context.skip('build/native-t4-status.json is not present.');
  assert.equal(validateNativeT4Manifest(status, 'mak').chain.at(-1), 'mak');
  assert.throws(() => validateNativeT4Manifest(status, 'pel1'), /not in the verified/);
  assert.throws(() => validateNativeT4Manifest({ ...status, gameplayReady: true }, 'mak'), /Unverified/);
  const broken = structuredClone(status); broken.levels.mak.mapEnts.route = '/elsewhere';
  assert.throws(() => validateNativeT4Manifest(broken, 'mak'), /entity descriptor/);
});

test('T4 routes serve verified bytes to loopback only, and the session loads Makin from them', { timeout: 600000 }, async context => {
  if (!status) return context.skip('build/native-t4-status.json is not present.');
  if (!await readFile(new URL('.runtime/database-t4-subset-wasm/database-t4-subset.wasm', root)).catch(() => null)) return context.skip('The T4 subset is not built.');
  const child = spawn(process.execPath, ['server.mjs', '--port', '0'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PORT: '' } });
  context.after(() => child.kill());
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out.')), 10000);
    let out = ''; child.stdout.on('data', b => { out += b; const m = out.match(/http:\/\/127\.0\.0\.1:\d+/); if (m) { clearTimeout(timer); resolve(m[0]); } });
    child.on('exit', code => { clearTimeout(timer); reject(new Error('Server stopped ' + code)); });
  });
  const target = new URL(origin);
  // agent: false: a fresh connection per request (zone loads keep this process busy past the server's keep-alive timeout).
  const get = (path, headers = {}) => new Promise((resolve, reject) => request({ host: target.hostname, port: target.port, path, agent: false, headers: { Host: target.host, ...headers } }, r => { const chunks = []; r.on('data', c => chunks.push(c)); r.on('end', () => resolve({ status: r.statusCode, body: Buffer.concat(chunks) })); }).on('error', reject).end());
  const mak = status.levels.mak;
  for (const e of [...Object.values(status.executable), ...mak.zones, mak.mapEnts, ...mak.world.streams]) {
    const r = await get(e.route);
    assert.equal(r.status, 200, e.route); assert.equal(r.body.length, e.bytes, e.route); assert.equal(sha(r.body), e.sha256, e.route);
    assert.equal((await get(e.route, { Host: 'cod.example' })).status, 403, `${e.route} must be refused to non-loopback hosts`);
  }
  assert.equal((await get('/api/native-t4')).status, 200); assert.equal((await get('/api/native-t4', { Host: 'cod.example' })).status, 403);

  let serverErrors = ''; child.stderr.on('data', b => { serverErrors += b; });
  const fetcher = async route => { let r; try { r = await get(route); } catch (error) { throw new Error(`${route}: ${error.message}\n${serverErrors.slice(-2000)}`); } return new Response(r.body, { status: r.status }); };
  // Node's Emscripten loader needs a file URL: import the on-disk module whose bytes the session just verified.
  const moduleUrl = new URL('.runtime/database-t4-subset-wasm/database-t4-subset.mjs', root);
  const importFactory = async bytes => { assert.equal(sha(bytes), sha(await readFile(moduleUrl))); return (await import(moduleUrl.href)).default; };
  const session = await loadNativeT4Session(JSON.parse((await get('/api/native-t4')).body), 'mak', { fetcher, importFactory });
  try {
    assert.equal(session.report.zones.length, 5); assert.equal(session.report.collision.subModels, 204); assert.equal(session.report.gameplayReady, false);
    const ents = await session.loadEntities();
    assert.equal(ents.entityCount, 3090); assert.equal(ents.entities[0].classname, 'worldspawn');
    const raider = session.loadCharacter('charw_usa_raider_1');
    assert.equal(raider.model.numBones, 52); assert.ok(raider.flat && raider.images.size >= 1);
    assert.equal(raider.actor.bones[0], 'tag_origin'); assert.ok(raider.actor.bones.includes('j_head')); assert.equal(raider.actor.hitBoxes.filter(Boolean).length, 36);
    const actors = session.actors(); assert.ok(actors.charw_jap_impinf_body5_1.bones.includes('j_spineupper'));
    assert.throws(() => session.loadCharacter('charw_jap_impinf_officer_1'), /not a verified/);
    const world = await session.loadWorld();
    assert.equal(world.surfaces.length, 2303); assert.equal(world.complete, true); assert.equal(world.brushModels.length, 204);
    const intro = session.database.findAsset(4, 'int_makinraid_intro');
    assert.ok(intro, 'original player intro clip exists in the Makin DB');
    const camera = readNativeT4Animation(session.database.memory, intro.address, id => t4ScriptString(session.database.memory, id));
    assert.equal(camera.numFrames, 2041); assert.equal(camera.framerate, 30);
    assert.equal(camera.numBones, 59); assert.ok(camera.boneNames.includes('tag_player'));
    assert.ok(camera.notifies.some(n => n.name === 'attach_helmet'));
    assert.equal(camera.notifies.at(-1).seconds, camera.duration);
    assert.equal(world.surfaces.reduce((n, s) => n + s.triangleCount, 0), mak.world.triangles);
    assert.equal(world.lodChains.length, 131);
    const hidden = hiddenWorldLodSurfaces(world.lodChains);
    assert.equal(hidden.size, 307, 'lower-detail copies must not draw over Makin terrain');
    assert.deepEqual(world.materials.flatMap(m => m.textures.filter(t => t.imageError).map(t => m.name + ': ' + t.imageError)), []);
    for (const surface of world.surfaces) {
      assert.ok(surface.normals.every(n => Math.abs(n) <= 1.01), `surface ${surface.surfaceId} has unnormalized GX normals`);
      const lm = surface.channels.find(c => c.name === 'Lightmap');
      if (lm) assert.ok(lm.values.every(n => Math.abs(n) <= 1.01), `surface ${surface.surfaceId} uses the wrong streamed lightmap shift`);
    }
    // These original squad positions were buried by low-detail sand copies.
    // Raycast visible geometry independently of collision, within 0.25 game units.
    for (const [x, y, z] of [[-9816, -18840, 56], [-9816, -18880, 56], [-10520, -18920, 64]]) {
      const start = [x, y, z + 48], end = [x, y, z - 160];
      const floor = session.trace({start, end, mask: 0x2810011});
      assert.equal(floor.startSolid, false); assert.ok(floor.fraction < 1);
      const expected = start[2] - 208 * floor.fraction;
      const ray = new THREE.Ray(new THREE.Vector3(...start), new THREE.Vector3(0, 0, -1));
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), hit = new THREE.Vector3();
      let top = -Infinity;
      for (const s of world.surfaces) {
        if (hidden.has(s.surfaceId) || x < s.bounds[0] || x > s.bounds[3] || y < s.bounds[1] || y > s.bounds[4]) continue;
        for (let k = 0; k < s.positions.length; k += 9) if (ray.intersectTriangle(a.fromArray(s.positions, k), b.fromArray(s.positions, k+3), c.fromArray(s.positions, k+6), false, hit)) top = Math.max(top, hit.z);
      }
      assert.ok(Math.abs(top - expected) < .25, `visible ground ${top} vs collision ${expected} at ${x},${y}`);
    }
    const clip = createEntityCollision({traceWorld: r => session.trace(r), traceModel: r => session.traceModel(r), brushModels: world.brushModels, anglesToAxis});
    const brushes = createCampaignBrushes({entities: ents.entities, brushModels: world.brushModels, clip, renderer: {addBrushModel: () => ({setPose() {}})}, level: 'mak'});
    const boatIndex = ents.entities.findIndex(e => e.targetname === 'boat_preventer');
    assert.ok(boatIndex >= 0);
    assert.equal(clip.get('campaign-brush:' + boatIndex).solid, true);
    brushes.event('flag', {name: 'event5_charge_set'});
    assert.equal(clip.get('campaign-brush:' + boatIndex).solid, true);
    brushes.event('flag', {name: 'event5_player_charge_set'});
    assert.equal(clip.get('campaign-brush:' + boatIndex).solid, false);
    // Campaign triggers: every brush trigger resolves against the clip map's cmodels.
    const cmodels = session.clipModels(); assert.equal(cmodels.length, 204);
    assert.ok(cmodels.slice(1).every(c => c.mins.every((v, i) => Number.isFinite(v) && v <= c.maxs[i])));
    const triggers = createMapTriggers({ entities: ents.entities, brushModels: cmodels });
    const brushTriggers = ents.entities.filter(e => /^trigger_/.test(e.classname) && /^\*\d+$/.test(e.model ?? ''));
    assert.ok(brushTriggers.length > 0); assert.equal(triggers.all().filter(t => t.kind === 'brush').length, brushTriggers.length);
    for (const t of triggers.all()) assert.ok(t.maxs.every((v, i) => v - t.mins[i] > 0), `${t.classname} ${t.targetname} has an empty volume`);
    const named = triggers.all().find(t => t.targetname && t.kind === 'brush'), centre = named.mins.map((v, i) => (v + named.maxs[i]) / 2);
    assert.equal(triggers.containsPoint(named.targetname, centre), true);
    const down = session.trace({ start: [-10556, -19515, 171], end: [-10556, -19515, -405], mins: [-15, -15, 0], maxs: [15, 15, 70], mask: 0x2810011 });
    assert.ok(down.fraction > 0 && down.fraction < 1 && down.normal[2] > .9);
  } finally { session.dispose(); }
});
