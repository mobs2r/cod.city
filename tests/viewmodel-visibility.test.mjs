import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as THREE from '../web/vendor/three/three.module.js';
import { createRigLibrary } from '../web/game/kino-adapter.mjs';
import { isUsableRetailViewhands } from '../web/game/viewmodel-hands.mjs';
import { VIEWMODEL_OFFSET } from '../web/game/kino-renderer.mjs';

test('a two-triangle retail viewhands proxy cannot hide the selected soldier gloves', () => {
  assert.equal(isUsableRetailViewhands({ model: { surfaces: [{}] }, flat: { surfaces: [{ triangles: 2 }] } }), false);
  assert.equal(isUsableRetailViewhands({ model: { surfaces: [{}] }, flat: { surfaces: [{ triangles: 420 }] } }), true);
});

const root = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
async function localFetch(route) {
  const directory = route.startsWith('/build/') ? join(root, 'build') : join(root, '.runtime', 'customization');
  const base = route.split('/').pop();
  for (const ext of route.startsWith('/build/') ? [''] : route === '/api/customization/catalog' ? ['.json'] : ['.json', '.bin', '.png']) {
    try { return new Response(await readFile(join(directory, base === 'catalog' ? 'catalog.json' : base + ext)), { status: 200 }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return new Response('', { status: 404 });
}

test('authored hand poses keep first-person geometry clear of the camera', async t => {
  const oldBitmap = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => ({ width: 64, height: 64, close() {} });
  const library = createRigLibrary(THREE, { model: 'c_usa_cia_mp_body_standard', gloves: 'outfit' }, { fetcher: localFetch });
  try {
    for (const id of ['m1911_zm', 'm14_zm', 'ak74u_zm', 'mp5k_zm', 'galil_zm']) {
      let entry;
      try { entry = await library.load(id); }
      catch (error) { if (error.message.includes('unavailable')) return t.skip('Local native asset pack unavailable'); throw error; }
      const mount = new THREE.Group(); mount.position.set(...VIEWMODEL_OFFSET); mount.add(entry.rig.root);
      for (const ads of [false, true]) {
      entry.viewmodel.ads = ads; entry.viewmodel.adsBlend = Number(ads); entry.viewmodel.resting();
      entry.viewmodel.update(.01);
      mount.updateMatrixWorld(true);
      for (const mesh of entry.hands.meshes) {
        const position = mesh.geometry.attributes.position, indices=mesh.geometry.index, point = new THREE.Vector3();
        let behind = 0, near = 0, minimum = Infinity, center = 0, maximumArea = 0, triangle = [];
        for (let i = 0; i < (indices?.count??position.count); i++) {
          const vertex=indices?indices.getX(i):i;
          point.fromBufferAttribute(position, vertex); mesh.applyBoneTransform(vertex, point); point.applyMatrix4(mesh.matrixWorld);
          minimum = Math.min(minimum, point.x);
          if (point.x < .5) behind++;
          if (point.x < 4 && Math.hypot(point.y, point.z) < 8) near++;
          triangle.push([point.x, point.y, point.z]);
          if (triangle.length === 3) {
            if (triangle.every(p => p[0] > .5)) {
              const projected = triangle.map(p => [p[1] / p[0], p[2] / p[0]]);
              const area = Math.abs((projected[1][0]-projected[0][0])*(projected[2][1]-projected[0][1])-(projected[2][0]-projected[0][0])*(projected[1][1]-projected[0][1])) / 2;
              maximumArea = Math.max(maximumArea, area);
              const sign = (a, b) => a[0] * b[1] - a[1] * b[0];
              const sides = [sign(projected[0], projected[1]), sign(projected[1], projected[2]), sign(projected[2], projected[0])];
              if (sides.every(v => v >= 0) || sides.every(v => v <= 0)) center++;
            }
            triangle = [];
          }
        }
        const label = `${id} ${ads ? 'ADS' : 'hip'} ${mesh.userData.viewmodelPart}`;
        assert.ok((indices?.count??position.count)>0, `${label} must still render`);
        assert.equal(behind,0,`${label} must not pass behind the camera`);
        assert.equal(center,0,`${label} must not cover the sight picture`);
        assert.ok(minimum>=(ads?4.25:3),`${label} near-plane intrusion: ${minimum}`);
        assert.ok(maximumArea<=(ads?.086:.161),`${label} oversized projected triangle: ${maximumArea}`);
      }
      }
    }
  } finally { await library.dispose(); globalThis.createImageBitmap = oldBitmap; }
});
