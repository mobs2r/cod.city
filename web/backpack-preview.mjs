import { mountPlayerPreview } from './player-preview.mjs';
import { PROCEDURAL_FINISHES } from './procedural-finishes.mjs';
const canvas = document.querySelector('canvas'), status = document.querySelector('[role=status]');
const assetFetch = (route, options) => fetch('/api/backpack-preview/file?route=' + encodeURIComponent(route), options);
const ids = new URLSearchParams(location.hash.slice(1));
const safeId = (name, fallback = '') => /^[a-z0-9_-]{1,140}$/i.test(ids.get(name) || '') ? ids.get(name) : fallback;
let rig, generation = 0;
const catalog = await fetch('/api/backpack-preview/catalog').then(r => { if (!r.ok) throw Error('Preview unavailable'); return r.json(); }).catch(() => null);
async function draw() {
  const n = ++generation; rig?.dispose(); status.hidden = false; status.textContent = 'Loading 3D preview…';
  if (!catalog) { status.textContent = '3D preview unavailable'; canvas.hidden = true; return; }
  try {
    const model = safeId('model', 'c_usa_cia_mp_body_standard'), gloves = catalog.players.find(p => p.id === safeId('gloves'));
    const weapon = catalog.weapons.find(w => w.id === safeId('weapon'));
    const finish = [...catalog.finishes, ...PROCEDURAL_FINISHES].find(f => f.id === safeId('finish', 'standard'));
    const entry = catalog.players.find(p => p.id === model);
    if (!entry) throw Error('Selected model is not available for preview');
    rig = await mountPlayerPreview(canvas, entry, status, () => generation === n, {}, { gloves, weapon, finish, fetchImpl: assetFetch });
    const cape = safeId('cape');
    const colors = { crimson: '#8c1f3f', midnight: '#1f2b4d', neon: '#00e5ff', money: '#2e7d32', gilded: '#d4af37', 'lava-lamp': '#ff2d95', ectoplasm: '#39ff14', 'black-budget': '#0d0d0d' };
    if (colors[cape]) {
      const THREE = await import('./vendor/three/three.module.js');
      const geometry = new THREE.PlaneGeometry(22, 37, 8, 10), material = new THREE.MeshLambertMaterial({ color: colors[cape], side: THREE.DoubleSide });
      geometry.rotateX(Math.PI / 2); geometry.rotateY(Math.PI / 2);
      const mesh = new THREE.Mesh(geometry, material); mesh.position.set(-7, 0, 39); rig.root.add(mesh);
      const dispose = rig.dispose; rig.dispose = () => { geometry.dispose(); material.dispose(); dispose(); };
    }
    canvas.dataset.ready = 'true';
  } catch (error) { canvas.dataset.ready = 'false'; status.hidden = false; status.textContent = error.message; }
}
document.querySelector('button').onclick = draw;
addEventListener('pagehide', () => { generation++; rig?.dispose(); });
draw();
