// The first-person gun is a MeshStandardMaterial. Three r155+ divides diffuse
// by PI and takes indirect light only from scene.environment. The viewmodel
// pass had neither an environment nor a camera-side key, and the feel post
// chain (the grade added with the combat pass) then runs ACES on that near
// zero linear color. A dark authored albedo becomes a flat black silhouette.
// World lightmaps are untouched; this only lifts the viewmodel pass.

export const VIEWMODEL_NEAR = 0.05;
export const VIEWMODEL_FAR = 800;

const LIFT = { standard: 3.2, lambert: 0.45 };

export function repairViewmodelNormals(geometry) {
  if (geometry?.userData?.viewmodelNormalsChecked) return !!geometry.userData.viewmodelNormalsFlipped;
  const position = geometry?.attributes?.position;
  const normal = geometry?.attributes?.normal;
  if (!position || !normal || position.count < 3 || normal.count !== position.count) return false;
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  const mid = (minX + maxX) * 0.5;
  let facing = 0, samples = 0;
  const step = Math.max(1, Math.floor(position.count / 900)) * 3;
  for (let i = 0; i + 2 < position.count; i += step) {
    const x = (position.getX(i) + position.getX(i + 1) + position.getX(i + 2)) / 3;
    if (x > mid) continue;
    facing += (normal.getX(i) + normal.getX(i + 1) + normal.getX(i + 2)) / 3;
    samples++;
  }
  if (!geometry.userData) geometry.userData = {};
  geometry.userData.viewmodelNormalsChecked = true;
  if (!samples || facing / samples <= 0.2) {
    geometry.userData.viewmodelNormalsFlipped = false;
    return false;
  }
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  normal.needsUpdate = true;
  geometry.userData.viewmodelNormalsFlipped = true;
  return true;
}

export function tuneViewmodelMaterial(material, envMap = null) {
  if (!material || material.userData?.viewmodelTuned) return material;
  if (!material.userData) material.userData = {};
  material.userData.viewmodelTuned = true;
  const physical = !!(material.isMeshStandardMaterial || material.isMeshPhysicalMaterial);
  const lambert = !!(material.isMeshLambertMaterial || material.isMeshPhongMaterial);
  if (physical && envMap) {
    material.envMap = envMap;
    material.envMapIntensity = Math.max(material.envMapIntensity || 0, 0.7);
  }
  if (!physical && !lambert) return material;
  const lift = physical ? LIFT.standard : LIFT.lambert;
  const priorCompile = material.onBeforeCompile?.bind(material);
  const priorKey = material.customProgramCacheKey?.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    priorCompile?.(shader, renderer);
    if (!shader.fragmentShader.includes('codViewmodelLift')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `outgoingLight += diffuseColor.rgb * ${lift.toFixed(2)}; // codViewmodelLift\n\t#include <opaque_fragment>`,
      );
    }
  };
  material.customProgramCacheKey = () => `${priorKey ? priorKey() : ''}|codViewmodelLift${lift}`;
  material.needsUpdate = true;
  return material;
}

export function tuneViewmodelTree(root, envMap = null) {
  if (!root?.traverse) return;
  root.traverse(object => {
    if (!object.isMesh) return;
    const hands = object.userData?.viewmodelPart || object.userData?.retailHand || object.userData?.proceduralHand;
    if (!hands) repairViewmodelNormals(object.geometry);
    const list = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of list) tuneViewmodelMaterial(material, envMap);
  });
}

// A small interior the gun can reflect. No retail textures: flat colors only.
export function createViewmodelRoom(THREE, renderer) {
  const scene = new THREE.Scene();
  const geometry = new THREE.BoxGeometry(16, 16, 16);
  const materials = [0xd8cbb8, 0x8a6244, 0x6e6848, 0x2c2824, 0xe7e0d2, 0x241e1a].map(color => new THREE.MeshBasicMaterial({ color, side: THREE.BackSide }));
  scene.add(new THREE.Mesh(geometry, materials));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0.04);
  pmrem.dispose();
  geometry.dispose();
  for (const material of materials) material.dispose();
  return target;
}

export function addViewmodelLights(THREE, viewScene) {
  const hemisphere = new THREE.HemisphereLight(0xfff6ec, 0x3a342e, 3.6);
  const key = new THREE.DirectionalLight(0xfff8f0, 4.6);
  key.position.set(3.2, 6.2, 8.4);
  key.target.position.set(14, -2.2, -3.2);
  const fill = new THREE.DirectionalLight(0xd5e2ff, 2.15);
  fill.position.set(10, -8.5, 1.5);
  fill.target.position.set(12, 0.5, -2);
  viewScene.add(hemisphere, key, key.target, fill, fill.target);
  return { hemisphere, key, fill };
}
