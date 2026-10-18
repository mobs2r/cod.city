import * as THREE from '../vendor/three/three.module.js';
import { createKinoRenderer } from '../game/kino-renderer.mjs';
import { createRigLibrary } from '../game/kino-adapter.mjs';
import { viewmodelFov } from '../game/viewmodel-framing.mjs';
import { posedSightPoints, sightLineFromPoints, weaponAdsProfile } from '../game/sight-alignment.mjs';
import { loadNativeMpSession } from '../runtime/native-mp-session.mjs';
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const input = document.querySelector('#fixture'), select = document.querySelector('#weapon'), aim = document.querySelector('#aim'), status = document.querySelector('#status');
let library, current, renderer, grid, nativeSession, previous = 0, held = false, action = null, generation = 0, nextReport = 0;
input.disabled = !local;
const localButton = document.querySelector('#local'); localButton.disabled = !local;
async function openLibrary(fetcher, session = null) {
  const response = await fetcher('/api/customization/catalog');
  if (!response.ok) throw Error('Verified local armory unavailable. No access settings were changed.');
  const catalog = await response.json();
  current = null; generation++; await library?.dispose(); renderer?.dispose();
  grid?.geometry.dispose(); grid?.material.dispose();
  library = createRigLibrary(THREE, {}, { fetcher, session });
  renderer = createKinoRenderer(THREE, document.querySelector('canvas'), { world: { name: 'sight_lab', surfaces: [], materials: [], images: [] }, worldspawn: {} });
  grid = new THREE.GridHelper(1000, 40, 0x469a77, 0x244638); grid.rotation.x = Math.PI / 2; grid.position.z = -35; renderer.scene.add(grid);
  const sample = new Set(['m1911_zm', 'mp5k_zm', 'mp40_zm', 'ray_gun_zm', 'galil_zm', 'aug_acog_zm']);
  select.replaceChildren(...catalog.weapons.filter(w => sample.has(w.id)).map(w => { const option = document.createElement('option'); option.value = w.id; option.textContent = w.id; return option; }));
  select.disabled = false; await select.onchange();
}
localButton.onclick = async () => {
  if (!local) return;
  localButton.disabled = true;
  try {
    const response = await fetch('/api/native-mp');
    if (!response.ok) throw Error('Verified local multiplayer inputs unavailable.');
    nativeSession ??= await loadNativeMpSession(await response.json(), 'mp_nuked', { onProgress: p => { status.textContent = `Verifying native hand source: ${p.stage}`; } });
    await openLibrary(fetch, nativeSession);
  } catch (e) { status.textContent = e.message; console.error(e); }
  finally { localButton.disabled = false; }
};
document.querySelector('#fire').onclick = () => { held = false; action = 'fire'; };
document.querySelector('#reload').onclick = () => { held = false; action = 'reload'; };
document.querySelector('#idle').onclick = () => { held = !held; };
function advance(dt) {
  current.viewmodel.command({ ads: aim.checked }, { adsAllowed: true, fireAccepted: action === 'fire', reloadAccepted: action === 'reload' });
  current.rig.applyPose(current.viewmodel.update(dt).pose); action = null;
}
// Explicit diagnostic time advance also works when Chrome throttles an
// unfocused tab's RAF. It has no connection to a match or gameplay authority.
document.querySelector('#settle').onclick = () => {
  if (!current) return;
  for (let i = 0; i < 180; i++) advance(1 / 60);
  held = true; nextReport = 0;
};
select.onchange = async () => {
  if (!library) return;
  const serial = ++generation; status.textContent = 'Verifying gun, native clips, textures and hands…';
  try {
    const next = await library.load(select.value); if (serial !== generation) return;
    current = next; renderer.setViewmodel(next.rig.root); held = false;
    status.textContent = `${current.id}\nNative animated gun + ${current.hands ? 'attached hands' : 'no hand track'}\nSight source: ${current.hands?.sightMeasurement?.source ?? 'unmeasured'}\nMint marker = camera / hitscan ray. Local presentation only.`;
  } catch (e) { status.textContent = e.message; console.error(e); }
};
input.onchange = async () => {
  if (!local || !input.files[0]) return;
  try {
    if (input.files[0].size > 100 * 1024 * 1024) throw Error('Local fixture too large.');
    const fixture = JSON.parse(await input.files[0].text());
    if (fixture.schema !== 'cod-city-private-ads-qa-1' || !fixture.files || Object.keys(fixture.files).length > 1024) throw Error('Invalid local fixture.');
    const fetcher = async route => {
      const value = fixture.files[route];
      if (typeof value !== 'string') return new Response('', { status: 404 });
      return new Response(Uint8Array.from(atob(value), c => c.charCodeAt(0)));
    };
    await openLibrary(fetcher);
  } catch (e) { status.textContent = e.message; console.error(e); }
};
function frame(now) {
  const dt = Math.min(.05, previous ? (now - previous) / 1000 : 1 / 60); previous = now;
  if (renderer && current) {
    if (!held) {
      advance(dt);
    }
    renderer.render({ position: [0, 0, 0], forward: [1, 0, 0], fov: 65, viewmodelFov: viewmodelFov(current.id, current.viewmodel.adsBlend) });
    if (now >= nextReport) {
      nextReport = now + 500;
      const optic = !!weaponAdsProfile(current.id)?.optic, points = posedSightPoints(THREE, current.rig.root, current.rig.meshes, { part: optic ? 'optic' : 'iron' });
      const residual = sightLineFromPoints(points, [3.4, 3.9], { optic });
      status.textContent = `${current.id}\nNative animated gun + ${current.hands?.nativeHands ? 'native viewhands' : current.hands ? 'soldier-arm fallback' : 'no hand track'}\nSight source: ${current.hands?.sightMeasurement?.source ?? 'unmeasured'}\nAction: ${current.viewmodel.action} · ADS ${current.viewmodel.adsBlend.toFixed(2)}\nResidual: ${residual?.t.map(n => n.toFixed(3)).join(', ') ?? 'untagged'}\nMint marker = camera / hitscan ray. Local presentation only.`;
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
