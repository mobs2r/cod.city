import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import { atmosphereProfile, createMapAtmosphere } from '../web/game/map-atmosphere.mjs';
import { createMapSnow, snowProfile } from '../web/game/map-snow.mjs';
import { statePresentation } from '../web/game/kino-renderer.mjs';

test('native maps get distinct atmospheric palettes without replacing their lightmaps', () => {
  assert.equal(atmosphereProfile('maps/zombie_theater.d3dbsp').kind, 'interior');
  assert.equal(atmosphereProfile('maps/mp/mp_mountain.d3dbsp').kind, 'alpine');
  assert.notDeepEqual(atmosphereProfile('mp_array').fog, atmosphereProfile('mp_mountain').fog, 'storm palettes retain each map identity');
  assert.ok(atmosphereProfile('mp_array').sunScale < atmosphereProfile('mp_mountain').sunScale);
  assert.equal(atmosphereProfile('maps/mp/mp_nuked.d3dbsp').kind, 'daylight');
  assert.ok(snowProfile('mp_array').wind > snowProfile('mp_mountain').wind);
  assert.ok(snowProfile('mp_array').count > snowProfile('mp_mountain').count);
  const atmo = createMapAtmosphere(THREE, { map: 'mp_array', outdoor: true });
  const material = new THREE.MeshBasicMaterial({ lightMap: new THREE.Texture() });
  const lightMap = material.lightMap;
  material.customProgramCacheKey = () => 'native-layer2';
  material.onBeforeCompile = shader => { shader.uniforms.nativeLayer = { value: 1 }; };
  atmo.decorate(material); atmo.decorate(material);
  const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <fog_fragment>' };
  material.onBeforeCompile(shader);
  assert.equal(material.lightMap, lightMap);
  assert.equal(shader.uniforms.nativeLayer.value, 1);
  assert.equal(shader.uniforms.codHazeDensity.value, atmo.profile.density);
  assert.equal(material.customProgramCacheKey(), 'native-layer2|cod-height-haze-flash-v2');
  assert.equal((shader.vertexShader.match(/varying vec3 vCodHazeWorld/g) ?? []).length, 1);
  assert.match(shader.fragmentShader, /#include <fog_fragment>/);
  assert.match(shader.fragmentShader, /max\(codHazeDistance, 0.001\)/);
  assert.match(shader.fragmentShader, /codFlashCone/);
  atmo.setFlashlight([10, 20, 30], [1, 0, 0], true);
  assert.equal(shader.uniforms.codFlashStrength.value, 1);
  assert.deepEqual(shader.uniforms.codFlashOrigin.value.toArray(), [10, 20, 30]);
  atmo.setFlashlight(null, null, false);
  assert.equal(shader.uniforms.codFlashStrength.value, 0);
});

test('weather has a hard collision-query budget and hides unverified columns', () => {
  const scene = new THREE.Scene(); let queries = 0;
  const snow = createMapSnow({ THREE, scene, count: 210, traceBudget: 3, random: () => .5, ceiling: 1000,
    trace: request => { queries++; return { fraction: (request.start[2] - 200) / (request.start[2] - request.end[2]), startSolid: false }; } });
  snow.step(1 / 60, [0, 0, 0]);
  assert.equal(queries, 3);
  assert.equal(snow.stats.visible, 3);
  assert.equal(snow.stats.pending, 207);
  const points = scene.children[0];
  assert.ok(points.geometry.attributes.position.array[2] > 200);
  assert.equal(points.geometry.attributes.position.array[3 * 3 + 2], -1e6);
  assert.equal(points.material.map.image.data[3], 0, 'soft particles have transparent corners');
  snow.step(1 / 60, [0, 0, 0]); assert.equal(queries, 6);
  snow.step(1 / 60, [0, 0, 0], false); assert.equal(queries, 6);
  snow.dispose(); assert.equal(scene.children.length, 0);
});

test('a failed roof trace never renders a flake inside uncertain geometry', () => {
  const scene = new THREE.Scene();
  const snow = createMapSnow({ THREE, scene, count: 4, traceBudget: 2, trace: () => ({ fraction: 0, startSolid: true }) });
  snow.step(.016, [0, 0, 0]);
  assert.equal(snow.stats.visible, 0);
  assert.equal(snow.stats.traces, 2);
  snow.dispose();
});

test('coplanar Array snow-grunge decals get a small depth bias without changing their blend', () => {
  const snow = statePresentation({ name: 'w/rus_dec_snow_grunge5', sortKey: 12, stateBits: [422089061, 12] }, true);
  const base = statePresentation({ name: 'w/rus_metal_steel', sortKey: 4, stateBits: [422089061, 12] }, true);
  assert.equal(snow.polygonOffset, 1);
  assert.equal(base.polygonOffset, 0);
  assert.deepEqual(snow.blend, base.blend);
  assert.equal(snow.depthWrite, false);
});

test('nearby snow gets first collision budget after movement and invalid traces stay hidden', () => {
  const scene = new THREE.Scene(), sampled = [];
  // Six random draws per flake: first is far, second is next to the player.
  const draws = [0, 0, .5, .5, .5, .5, .5, .5, .5, .5, .5, .5]; let draw = 0;
  const snow = createMapSnow({ THREE, scene, count: 2, traceBudget: 1, random: () => draws[draw++ % draws.length],
    trace: request => { sampled.push(request.start.slice()); return { fraction: sampled.length === 1 ? 2 : .5, startSolid: false }; } });
  snow.step(.016, [0, 0, 0]);
  assert.equal(sampled.length, 1);
  assert.ok(Math.abs(sampled[0][0]) < 240 && Math.abs(sampled[0][1]) < 240, 'near column was checked first');
  assert.equal(snow.stats.visible, 0, 'out-of-range collision fraction is not trusted');
  snow.step(.016, [0, 0, 0]);
  assert.equal(snow.stats.visible, 1);
  snow.dispose();
});
