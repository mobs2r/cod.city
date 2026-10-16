export const ZOMBIE_EYE_COLOR='#8fffd2';
export const zombieEyeMaterial=name=>/(?:zombie|hellhound|nazi|zom).*eyes?/i.test(name);
export function configureZombieEyes(THREE,material){
 material.emissive?.set(ZOMBIE_EYE_COLOR);material.emissiveIntensity=1.6;material.toneMapped=false;
 material.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
   float eyeLight=max(.35,dot(diffuseColor.rgb,vec3(.2126,.7152,.0722)));
   diffuseColor.rgb=vec3(.56,1.0,.824)*eyeLight;`);
 };
 material.customProgramCacheKey=()=> 'cod-city-mint-zombie-eyes-v1';
 return material;
}
