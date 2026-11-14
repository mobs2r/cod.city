export const ZOMBIE_EYE_COLOR='#8fffd2';
export const zombieEyeMaterial=name=>/(?:zombie|hellhound|nazi|zom).*eyes?/i.test(name);
export function configureZombieEyes(THREE,material,color=ZOMBIE_EYE_COLOR){
 const uniform={value:new THREE.Color()},strength={value:1};
 material.userData??={};material.userData.setZombieEyeColor=value=>{const valid=typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value:ZOMBIE_EYE_COLOR;uniform.value.set(valid);material.emissive?.set(valid);};
 material.userData.setZombieEyeStrength=value=>{const s=value>1?1:value>0?value:0;if(Math.abs(strength.value-s)<0.002)return;strength.value=s;material.emissiveIntensity=.65*s;};
 material.userData.setZombieEyeColor(color);material.emissiveIntensity=.65;material.toneMapped=false;
 material.onBeforeCompile=shader=>{
  shader.uniforms??={};shader.uniforms.cityZombieEyeColor=uniform;shader.uniforms.cityZombieEyeStrength=strength;
  shader.fragmentShader='uniform vec3 cityZombieEyeColor;\nuniform float cityZombieEyeStrength;\n'+shader.fragmentShader;
  shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
   float eyeLight=max(.35,dot(diffuseColor.rgb,vec3(.2126,.7152,.0722)));
   diffuseColor.rgb=cityZombieEyeColor*.18*eyeLight*cityZombieEyeStrength;`);
 };
 material.customProgramCacheKey=()=> 'cod-city-zombie-eyes-v2';
 return material;
}
