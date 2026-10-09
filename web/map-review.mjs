// Loopback-only visual regression aid: no gameplay state or account changes.
import * as THREE from './vendor/three/three.module.js';
import { createKinoRenderer } from './game/kino-renderer.mjs';
import { loadNativeMpSession } from './runtime/native-mp-session.mjs';
import { loadNativeKinoSession } from './runtime/native-kino-session.mjs';
import { placeNativeSkybox, placeNativeStaticModels, placeNativeDecorations } from './game/native-scene-props.mjs';
const canvas = document.querySelector('canvas'), status = document.querySelector('output');
const presets = { green: { position: [-170, 370, 28], target: [-550, 370, 55] }, yellow: { position: [240, 300, 20], target: [600, 300, 55] }, lobby: { position: [310, 120, 70], target: [964, 310, 320] } };
let renderer, session, cameraFrame, props = [], skybox, loading = false;
document.querySelector('#load').onclick = async () => {
  if (!['localhost','127.0.0.1','[::1]'].includes(location.hostname) || loading) return;
  loading = true;
  try {
    renderer?.dispose(); session?.dispose(); renderer = null;
    const key = document.querySelector('#view').value, kino = key === 'lobby';
    const manifest = await (await fetch('/api/native-' + (kino ? 'kino' : 'mp'))).json();
    const options = { onProgress: p => { status.textContent = 'Loading: ' + p.stage; } };
    session = kino ? await loadNativeKinoSession(manifest, options) : await loadNativeMpSession(manifest, 'mp_nuked', options);
    const world = await session.loadWorld(), entities = await session.loadEntities();
    renderer = createKinoRenderer(THREE, canvas, { world, worldspawn: entities.worldspawn });
    const base = new Set(renderer.scene.children);
    await placeNativeStaticModels({ renderer, session, world });
    if (!kino) await placeNativeDecorations({ renderer, session, entities: entities.entities });
    props = renderer.scene.children.filter(c => !base.has(c));
    placeNativeSkybox({ renderer, session, worldspawn: entities.worldspawn });
    skybox = renderer.scene.children.find(c => !base.has(c) && !props.includes(c));
    let preset = presets[key];
    if (kino && entities.spawns[0]) {
      const start = entities.spawns[0].origin, chandeliers = world.staticModels.filter(p=>/chandelier/.test(p.name));
      const chandelier = chandeliers.sort((a,b)=>Math.hypot(a.origin[0]-start[0],a.origin[1]-start[1])-Math.hypot(b.origin[0]-start[0],b.origin[1]-start[1]))[0];
      if(chandelier) preset = { position:[start[0],start[1],start[2]+65], target:[...chandelier.origin.slice(0,2),chandelier.origin[2]-45] };
    }
    const forward = new THREE.Vector3(...preset.target).sub(new THREE.Vector3(...preset.position)).normalize().toArray();
    cameraFrame = { position: preset.position, forward, fov: 80 };
    status.textContent = `${key}: ${world.surfaces.length} surfaces · ${renderer.stats.staticModelPlacements} static props. Click a surface to identify it.`;
  } catch (e) { status.textContent = e.message; console.error(e); }
  finally { loading = false; }
};
document.querySelector('#props').onchange = e => props.forEach(p => { p.visible = e.target.checked; });
document.querySelector('#sky').onchange = e => { if(skybox) skybox.visible = e.target.checked; };
document.querySelector('#cull').onchange = () => { const changed = new Set(); renderer?.scene.traverse(o => { const m=o.material; if(!m || changed.has(m) || o.parent===skybox)return; changed.add(m); if(m.side!==THREE.DoubleSide){m.side=m.side===THREE.BackSide?THREE.FrontSide:THREE.BackSide;m.needsUpdate=true;} }); };
canvas.onclick = event => {
  if (!renderer || !cameraFrame) return;
  const box = canvas.getBoundingClientRect(), aspect = box.width / box.height, c = new THREE.PerspectiveCamera(2 * Math.atan(Math.tan(cameraFrame.fov * Math.PI / 360) / aspect) * 180 / Math.PI, aspect, 4, 12000);
  c.up.set(0,0,1); c.position.set(...cameraFrame.position); c.lookAt(new THREE.Vector3(...cameraFrame.position).add(new THREE.Vector3(...cameraFrame.forward))); c.updateMatrixWorld();
  const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((event.clientX-box.left)/box.width*2-1,1-(event.clientY-box.top)/box.height*2),c);
  const hits=ray.intersectObjects(renderer.scene.children,true).filter(h=>h.object.visible && h.object.parent?.visible);
  status.textContent=hits.slice(0,4).map(h=>`${h.object.name || h.object.parent?.name} | ${h.object.material.name} | ${h.distance.toFixed(1)} | alpha ${h.object.material.opacity} transparent ${h.object.material.transparent}`).join('\n') || 'No surface';
};
function frame(){if(renderer && cameraFrame)renderer.render(cameraFrame);requestAnimationFrame(frame);}frame();
document.querySelector('#load').click();
