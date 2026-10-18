import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import { atmosphereProfile, createMapAtmosphere } from '../web/game/map-atmosphere.mjs';
import { createMapSnow } from '../web/game/map-snow.mjs';

test('native maps get distinct atmospheric palettes without replacing their lightmaps', () => {
  assert.equal(atmosphereProfile('maps/zombie_theater.d3dbsp').kind, 'interior');
  assert.equal(atmosphereProfile('maps/mp/mp_mountain.d3dbsp').kind, 'alpine');
  assert.equal(atmosphereProfile('maps/mp/mp_nuked.d3dbsp').kind, 'daylight');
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
  assert.equal(material.customProgramCacheKey(), 'native-layer2|cod-height-haze-v1');
  assert.equal((shader.vertexShader.match(/varying vec3 vCodHazeWorld/g) ?? []).length, 1);
  assert.match(shader.fragmentShader, /#include <fog_fragment>/);
  assert.match(shader.fragmentShader, /max\(codHazeDistance, 0.001\)/);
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
