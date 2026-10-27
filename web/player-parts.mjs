import { GLOVE_MATERIAL, HAND_BONE } from './player-gloves.mjs';
import {playerComponents,playerSurfaceSubset} from './player-geometry.mjs';
// Only the decoded CIA/Spetsnaz equipment material is separable. Do not infer
// removable body parts from a skeleton tag alone (j_helmet is often unused).
const EQUIPMENT = /^s\/mtl_mp_(?:armor_none|body_armor|armor_flak(?:_no_helm)?)$/;
const STRIDES = { positions: 3, normals: 3, uvs: 2, skinIndex: 4, skinWeight: 4 };
export const PLAYER_PART_NAMES = Object.freeze({ uniform: 'Jacket & hood', bandana:'Bandana', pants:'Pants',boots:'Boots',helmet: 'Headgear', gear: 'Equipment', gloves: 'Gloves', hair: 'Hair' });
export const FACIAL_BONE=/^j_(head|jaw|eye|brow|lid|cheek|nose|lip|chin|mouth|teeth|tongue)/;
export const HEAD_PARTS=Object.freeze(['skin','hood','helmet']);

export function splitPlayerParts(bundle) {
  const parts = [];
  for (const surface of bundle.surfaces) {
    const islands=new Map();
    for(const component of playerComponents(surface,bundle))for(const t of component.triangles)islands.set(t,component);
    const groups = new Map(), equipment = EQUIPMENT.test(surface.material ?? '');
    for (let vertex = 0; vertex < surface.positions.length / 3; vertex += 3) {
      let head = 0, skin = 0, hands = 0,neck=0,ankle=0;
      for (let v = vertex; v < vertex + 3; v++) for (let k = 0; k < 4; k++) {
        const weight = surface.skinWeight[v * 4 + k], bone = bundle.bones[surface.skinIndex[v * 4 + k]];
        if (/^j_(head|helmet)(_|$)/.test(bone)) head += weight;
        if (FACIAL_BONE.test(bone)||HAND_BONE.test(bone)) skin += weight;
        if (HAND_BONE.test(bone)) hands += weight;
        if(/^j_neck/.test(bone))neck+=weight;
        if(/^j_(ankle|ball)/.test(bone))ankle+=weight;
      }
      const island=islands.get(vertex/3),z=(surface.positions[vertex*3+2]+surface.positions[vertex*3+5]+surface.positions[vertex*3+8])/3;
      const bodyMaterial=GLOVE_MATERIAL.test(surface.material??'');
      const face=island.lo[2]>=55 && island.weight(FACIAL_BONE)>.35;
      // The Spetsnaz beret's two islands share the face atlas and j_head;
      // neither is on j_helmet. The underlying 500-triangle head stays intact.
      const integratedHeadgear=surface.material==='s/mtl_mp_spetznaz_std'&&island.lo[2]>65&&island.triangles.length>100&&island.weight(/^j_head$/)>.98;
      const eyes=island.weight(/^j_eyeball/)>.95||surface.material==='sc/mtl_mp_usa_cia_camo'&&island.triangles.length===5&&island.lo[2]>65&&island.hi[2]<68&&island.lo[0]>2;
      const hood=bodyMaterial && /camo/.test(surface.material) && !face && z>58 && island.hi[2]>65 && head+neck>.6;
      const cia=surface.material==='sc/mtl_mp_usa_cia_camo';
      // The CIA neck scarf is its own 28-triangle island. Keep its palette
      // independent of the jacket without recoloring the face or hood.
      const bandana=cia&&island.triangles.length>=20&&island.triangles.length<=40&&island.lo[2]>=56&&island.hi[2]<=63&&island.lo[1]<-2&&island.hi[1]>2;
      // Flashlight, clips and harness pieces share the jacket atlas. Their
      // small disconnected islands must not inherit the jacket shader tint.
      const gear=(bodyMaterial && island.triangles.length<150 && island.lo[2]>20 && island.hi[2]<57 && island.weight(/^j_(mainroot|spine)/)>.9)
        ||(cia&&island.triangles.length<100&&island.lo[2]>30&&island.hi[2]<58&&island.lo[0]<-3&&island.hi[0]<5&&!bandana);
      const leg=island.weight(/^j_(ankle|ball|knee|hip|mainroot)/)>.5;
      const part = integratedHeadgear?'helmet':eyes?'eyes':equipment ? (head >= 2.97 ? 'helmet' : 'gear') : face ? 'skin' : hood ? 'hood' : bodyMaterial && hands>1.5 ? 'gloves' : skin>1.5 ? 'skin' : bandana ? 'bandana' : gear ? 'gear' : bodyMaterial&&(leg&&island.hi[2]<15||ankle>2&&z<12) ? 'boots' : bodyMaterial&&leg&&island.hi[2]<44&&island.lo[2]<15 ? 'pants' : 'uniform';
      if (!groups.has(part)) groups.set(part, { ...surface, part, ...Object.fromEntries(Object.keys(STRIDES).map(key => [key, []])) });
      const out = groups.get(part);
      for (const [key, stride] of Object.entries(STRIDES)) out[key].push(...surface[key].slice(vertex * stride, (vertex + 3) * stride));
    }
    parts.push(...groups.values());
  }
  return parts;
}

export function firstPersonParts(parts,bundle){
 // A separate lower-body draw avoids near-plane cuts through the chest and
 // duplicate first-person arms. The complete third-person body is unchanged.
 return parts.filter(s=>s.part==='pants'||s.part==='boots').map(s=>{
  const keep=[];
  for(let t=0;t<s.positions.length/9;t++){
   let arms=0,head=0;for(let v=0;v<3;v++)for(let k=0;k<4;k++){const at=(t*3+v)*4+k,bone=bundle.bones[s.skinIndex[at]],w=s.skinWeight[at];if(/^j_(shoulder|elbow|wrist|thumb|index|mid|ring|pinky)/.test(bone))arms+=w;if(FACIAL_BONE.test(bone)||/^j_neck/.test(bone))head+=w;}
   const z=(s.positions[t*9+2]+s.positions[t*9+5]+s.positions[t*9+8])/3;
   if(arms<.3&&head<.3&&z<46)keep.push(t);
  }
  return playerSurfaceSubset(s,keep);
 }).filter(s=>s.positions.length);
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
