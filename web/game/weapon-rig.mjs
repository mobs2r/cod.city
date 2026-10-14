// Rigid GX surfaces and original CPU-skinned gun straps/cables share the
// same authored skeleton. Weighted surfaces retain all decoded influences.
export function createWeaponRig(THREE, bundle, material, surfaceMaterials = null, {hiddenBoneIndices=[]}={}) {
  if(!Array.isArray(hiddenBoneIndices)||hiddenBoneIndices.length>32||hiddenBoneIndices.some(i=>!Number.isInteger(i)||i<0||i>=bundle.bindPose.length))throw Error('Invalid original weapon hide tags.');
  const hiddenBones=new Set(hiddenBoneIndices),meshes=[];
  const root = new THREE.Group(), bones = bundle.bindPose.map(() => new THREE.Bone());
  const matrices = bones.map(() => new THREE.Matrix4()), inverse = new THREE.Matrix4(), local = new THREE.Matrix4();
  const position = new THREE.Vector3(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3(1, 1, 1);
  const parents = bones.map((_, i) => i < bundle.numRootBones ? -1 : i - bundle.parents[i - bundle.numRootBones]);
  bones.forEach((bone, i) => (parents[i] < 0 ? root : bones[parents[i]]).add(bone));
  function applyPose(pose) {
    if (pose.length !== bones.length * 8) throw Error('Viewmodel pose bone count mismatch.');
    for (let i = 0; i < bones.length; i++) {
      const o = i * 8;
      position.set(pose[o + 4], pose[o + 5], pose[o + 6]); rotation.set(pose[o], pose[o + 1], pose[o + 2], pose[o + 3]).normalize();
      matrices[i].compose(position, rotation, scale);
    }
    for (let i = 0; i < bones.length; i++) {
      if (parents[i] < 0) local.copy(matrices[i]); else local.multiplyMatrices(inverse.copy(matrices[parents[i]]).invert(), matrices[i]);
      local.decompose(bones[i].position, bones[i].quaternion, bones[i].scale);
    }
    root.updateMatrixWorld(true);
  }
  applyPose(bundle.bindPose.flat());
  const skeleton = new THREE.Skeleton(bones); skeleton.calculateInverses(); const geometries = [];
  for (const [surfaceIndex, s] of bundle.surfaces.entries()) {
    const g = new THREE.BufferGeometry(), count = s.positions.length / 3; geometries.push(g);
    g.setAttribute('position', new THREE.Float32BufferAttribute(s.positions, 3));
    if (s.normals.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(s.normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(s.uvs, 2));
    const indices = s.skinIndex ? new Uint16Array(s.skinIndex) : new Uint16Array(count * 4), weights = s.skinWeight ? new Float32Array(s.skinWeight) : new Float32Array(count * 4);
    if (!s.skinIndex) for (let i = 0; i < count; i++) { indices[i * 4] = s.boneIndex; weights[i * 4] = 1; }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
    const selected = surfaceMaterials?.[surfaceIndex] ?? (Array.isArray(material) ? material[s.textureIndex ?? 0] : material);
    if (!selected) throw Error('Original surface material missing.');
    const boundBones = s.skinIndex ? [...new Set(s.skinIndex.filter((_, i) => s.skinWeight[i] > 0))] : [s.boneIndex];
    const mesh = new THREE.SkinnedMesh(g, selected); root.add(mesh); mesh.bind(skeleton, root.matrixWorld); mesh.frustumCulled = false;mesh.visible=!boundBones.every(b => hiddenBones.has(b));meshes.push(mesh);
  }
  return { root, bones, meshes, applyPose, dispose() { geometries.forEach(g => g.dispose()); skeleton.dispose(); } };
}
