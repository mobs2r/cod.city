import { GLOVE_MATERIAL, HAND_BONE } from './player-gloves.mjs';
// Only the decoded CIA/Spetsnaz equipment material is separable. Do not infer
// removable body parts from a skeleton tag alone (j_helmet is often unused).
const EQUIPMENT = /^s\/mtl_mp_(?:armor_none|body_armor|armor_flak(?:_no_helm)?)$/;
const STRIDES = { positions: 3, normals: 3, uvs: 2, skinIndex: 4, skinWeight: 4 };
export const PLAYER_PART_NAMES = Object.freeze({ uniform: 'Uniform', helmet: 'Headgear', gear: 'Equipment', gloves: 'Gloves' });

export function splitPlayerParts(bundle) {
  const parts = [];
  for (const surface of bundle.surfaces) {
    const groups = new Map(), equipment = EQUIPMENT.test(surface.material ?? '');
    for (let vertex = 0; vertex < surface.positions.length / 3; vertex += 3) {
      let head = 0, skin = 0, hands = 0;
      for (let v = vertex; v < vertex + 3; v++) for (let k = 0; k < 4; k++) {
        const weight = surface.skinWeight[v * 4 + k], bone = bundle.bones[surface.skinIndex[v * 4 + k]];
        if (/^j_(head|helmet)(_|$)/.test(bone)) head += weight;
        if (/^j_(head|jaw|eye|wrist|thumb|index|mid|ring|pinky)/.test(bone)) skin += weight;
        if (HAND_BONE.test(bone)) hands += weight;
      }
      const part = equipment ? (head >= 2.97 ? 'helmet' : 'gear') : GLOVE_MATERIAL.test(surface.material ?? '') && hands > 1.5 ? 'gloves' : skin > 1.5 ? 'skin' : 'uniform';
      if (!groups.has(part)) groups.set(part, { ...surface, part, ...Object.fromEntries(Object.keys(STRIDES).map(key => [key, []])) });
      const out = groups.get(part);
      for (const [key, stride] of Object.entries(STRIDES)) out[key].push(...surface[key].slice(vertex * stride, (vertex + 3) * stride));
    }
    parts.push(...groups.values());
  }
  return parts;
}

// Preserve texture detail while allowing saturated color replacement, rather
// than multiplying already-dark camouflage by another dark RGB value.
export function configurePlayerColor(THREE, material) {
  const uniforms = { playerTint: { value: new THREE.Color() }, playerTintAmount: { value: 0 }, playerBrightness: { value: 1 } };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = 'uniform vec3 playerTint;\nuniform float playerTintAmount;\nuniform float playerBrightness;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float playerLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      diffuseColor.rgb = mix(diffuseColor.rgb, playerTint * (playerLuma * 1.65 + 0.035), playerTintAmount) * playerBrightness;`);
  };
  material.customProgramCacheKey = () => 'player-color-v1';
  return color => {
    if (color.tint) {
      uniforms.playerTint.value.set(color.tint);
      uniforms.playerTintAmount.value = 1;
      uniforms.playerBrightness.value = 1;
      return;
    }
    uniforms.playerTint.value.setHSL(color.hue / 360, 1, .5);
    uniforms.playerTintAmount.value = color.saturation / 100;
    uniforms.playerBrightness.value = 2 ** ((color.lightness - 50) / 35);
  };
}
