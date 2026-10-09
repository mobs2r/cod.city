import * as THREE from '../vendor/three/three.module.js';
import { decodeGXTexture } from '../runtime/gx-texture.mjs';

export function mountRetailModelPreview(parent, model, stream, atlas, zoneBytes) {
  const section = document.createElement('section'); section.className = 'retail-model-preview';
  section.innerHTML = '<h2>M1911 · original viewmodel</h2><p>Bind-pose asset inspection, not gameplay or weapon animation. Drag to rotate.</p><canvas aria-label="Decoded original M1911 model"></canvas>';
  parent.append(section);
  const canvas = section.querySelector('canvas'), renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); renderer.outputColorSpace = THREE.SRGBColorSpace;
  const rgba = decodeGXTexture(zoneBytes.subarray(atlas.dataOffset, atlas.dataOffset + atlas.dataBytes), atlas.width, atlas.height, atlas.format);
  const texture = new THREE.DataTexture(rgba, atlas.width, atlas.height, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace; texture.flipY = false; texture.magFilter = THREE.NearestFilter; texture.minFilter = THREE.LinearFilter; texture.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({ map: texture, roughness: .8, metalness: .05, side: THREE.DoubleSide });
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0c1b12);
  scene.add(new THREE.HemisphereLight(0xe4ede5, 0x688a75, 2));
  const light = new THREE.DirectionalLight(0xffffff, 2); light.position.set(5, 10, 5); scene.add(light);
  const weapon = new THREE.Group(); weapon.rotation.x = -Math.PI / 2; scene.add(weapon);
  const resources = [];
  for (const surface of stream.surfaces) {
    const geometry = new THREE.BufferGeometry(); resources.push(geometry);
    geometry.setAttribute('position', new THREE.BufferAttribute(surface.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(surface.normals, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(surface.uvs, 2));
    const mesh = new THREE.Mesh(geometry, material), bone = model.bindPose[surface.boneIndex];
    if (!bone) throw new Error(`Missing M1911 bind bone ${surface.boneIndex}.`);
    // Arrays are in authored model space; animation requires inverse-bind
    // skinning, not applying baseMat as a forward transform a second time.
    mesh.userData.boneIndex = surface.boneIndex; weapon.add(mesh);
  }
  weapon.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(weapon), center = bounds.getCenter(new THREE.Vector3());
  const camera = new THREE.PerspectiveCamera(42, 1, .05, 100); camera.position.copy(center).add(new THREE.Vector3(9, 5, 13)); camera.lookAt(center);
  const pivot = new THREE.Group(); pivot.position.copy(center); scene.add(pivot); scene.remove(weapon); pivot.add(weapon); weapon.position.sub(center);
  const listeners = new AbortController(); let dragging = false, previousX = 0, previousY = 0, frame;
  canvas.addEventListener('pointerdown', e => { dragging = true; previousX = e.clientX; previousY = e.clientY; canvas.setPointerCapture(e.pointerId); }, { signal: listeners.signal });
  canvas.addEventListener('pointermove', e => { if (dragging) { pivot.rotation.y += (e.clientX - previousX) * .01; pivot.rotation.x += (e.clientY - previousY) * .01; previousX = e.clientX; previousY = e.clientY; } }, { signal: listeners.signal });
  canvas.addEventListener('pointerup', () => { dragging = false; }, { signal: listeners.signal });
  canvas.addEventListener('pointercancel', () => { dragging = false; }, { signal: listeners.signal });
  const render = () => {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    renderer.setSize(width, height, false); camera.aspect = width / Math.max(1, height); camera.updateProjectionMatrix(); renderer.render(scene, camera); frame = requestAnimationFrame(render);
  };
  render();
  return () => { cancelAnimationFrame(frame); listeners.abort(); resources.forEach(g => g.dispose()); material.dispose(); texture.dispose(); renderer.dispose(); section.remove(); };
}
