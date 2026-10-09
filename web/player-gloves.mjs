// Armor/utility variants reuse the same hands; both recon outfits share the
// black glove design. Keep the player-facing catalogue free of duplicates.
export const GLOVE_STYLES = Object.freeze([
  { id: 'c_usa_cia_mp_body_standard', name: 'CIA · field gloves' },
  { id: 'c_rus_spet_mp_body_standard', name: 'Spetsnaz · tactical gloves' },
  { id: 'c_usa_cia_mp_body_camo', name: 'Recon · black gloves' },
].map(Object.freeze));
export const GLOVE_MATERIAL = /^(?:s\/mtl_mp_spetznaz_(?:std|armor|flak|utility)|sc\/mtl_mp_cia_(?:std|armor|flak|utility)|sc\/mtl_mp_(?:usa_cia|rus_spet)_camo)$/;
export const HAND_BONE = /^j_(?:wrist_(?:le|ri)$|(?:thumb|index|mid|ring|pinky)_)/;

// Rebind weighted hands by bone name, not index. Outfits have different bone
// orders and slightly different rest poses; preserve the donor's UVs/weights.
export function retargetGloveParts(THREE, parts, donor, target) {
  const matrices = donor.bind.map((pose, i) => {
    const index = target.bones.indexOf(donor.bones[i]);
    if (index < 0) return null;
    const matrix = p => new THREE.Matrix4().compose(new THREE.Vector3(...p.slice(4)), new THREE.Quaternion(...p.slice(0, 4)).normalize(), new THREE.Vector3(1, 1, 1));
    return { index, transform: matrix(target.bind[index]).multiply(matrix(pose).invert()) };
  });
  const p = new THREE.Vector3(), n = new THREE.Vector3(), outP = new THREE.Vector3(), outN = new THREE.Vector3();
  return parts.map(s => {
    const result = { ...s, positions: [], normals: [], skinIndex: [] };
    for (let v = 0; v < s.positions.length / 3; v++) {
      outP.set(0, 0, 0); outN.set(0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const slot = v * 4 + k, weight = s.skinWeight[slot], link = matrices[s.skinIndex[slot]];
        if (!weight) { result.skinIndex.push(0); continue; }
        if (!link) throw Error('Glove skeleton does not match this outfit');
        result.skinIndex.push(link.index);
        outP.addScaledVector(p.fromArray(s.positions, v * 3).applyMatrix4(link.transform), weight);
        outN.addScaledVector(n.fromArray(s.normals, v * 3).transformDirection(link.transform), weight);
      }
      result.positions.push(...outP.toArray()); result.normals.push(...outN.normalize().toArray());
    }
    return result;
  });
}
