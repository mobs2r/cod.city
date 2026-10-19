import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as THREE from '../web/vendor/three/three.module.js';
import { createRigLibrary } from '../web/game/kino-adapter.mjs';
import { VIEWMODEL_OFFSET } from '../web/game/kino-renderer.mjs';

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
      entry.viewmodel.play('idle'); entry.viewmodel.ads = ads; entry.viewmodel.adsBlend = Number(ads);
      entry.viewmodel.update(0);
      mount.updateMatrixWorld(true);
      for (const mesh of entry.hands.meshes) {
        const position = mesh.geometry.attributes.position, point = new THREE.Vector3();
        let behind = 0, near = 0, minimum = Infinity, center = 0, triangle = [];
        for (let i = 0; i < position.count; i++) {
          point.fromBufferAttribute(position, i); mesh.applyBoneTransform(i, point); point.applyMatrix4(mesh.matrixWorld);
          minimum = Math.min(minimum, point.x);
          if (point.x < .5) behind++;
          if (point.x < 4 && Math.hypot(point.y, point.z) < 8) near++;
          triangle.push([point.x, point.y, point.z]);
          if (triangle.length === 3) {
            if (triangle.every(p => p[0] > .5)) {
              const projected = triangle.map(p => [p[1] / p[0], p[2] / p[0]]);
              const sign = (a, b) => a[0] * b[1] - a[1] * b[0];
              const sides = [sign(projected[0], projected[1]), sign(projected[1], projected[2]), sign(projected[2], projected[0])];
              if (sides.every(v => v >= 0) || sides.every(v => v <= 0)) center++;
            }
            triangle = [];
          }
        }
        const label = `${id} ${ads ? 'ADS' : 'hip'} ${mesh.userData.viewmodelPart}`;
        assert.ok(position.count > 0, `${label} must still render`);
        assert.equal(behind, 0, `${label} must not cross behind the view camera`);
        assert.equal(center, 0, `${label} must not cover the sight picture`);
        assert.ok(minimum > 3, `${label} must clear the world camera near plane (minimum X ${minimum.toFixed(2)})`);
      }
      }
    }
  } finally { await library.dispose(); globalThis.createImageBitmap = oldBitmap; }
});
