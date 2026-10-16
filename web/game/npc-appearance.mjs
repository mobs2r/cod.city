import {normalizeCustomization} from '../customization.mjs';
export function npcAppearance(value){const a=normalizeCustomization(value);return {tint:a.tint,hue:a.hue,saturation:a.saturation,lightness:a.lightness,zombieEyeColor:a.zombieEyeColor};}
export const jacketBone=name=>/^j_(spine|clavicle|shoulder|elbow|neck)/.test(name);
export function configureNpcJacket(THREE,material,appearance){
 const uniforms={npcJacketTint:{value:new THREE.Color()},npcJacketAmount:{value:0},npcJacketBrightness:{value:1}};
 const set=value=>{const a=npcAppearance(value);if(a.tint)uniforms.npcJacketTint.value.set(a.tint);else uniforms.npcJacketTint.value.setHSL(a.hue/360,1,.5);uniforms.npcJacketAmount.value=a.tint?1:a.saturation/100;uniforms.npcJacketBrightness.value=2**((a.lightness-50)/35);};set(appearance);
 material.onBeforeCompile=shader=>{Object.assign(shader.uniforms,uniforms);shader.vertexShader='attribute float cityJacketMask; varying float npcJacketMask;\n'+shader.vertexShader;shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nnpcJacketMask=cityJacketMask;');shader.fragmentShader='varying float npcJacketMask;uniform vec3 npcJacketTint;uniform float npcJacketAmount;uniform float npcJacketBrightness;\n'+shader.fragmentShader;shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
 float cloth=clamp(npcJacketMask,0.0,1.0);float detail=dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
 diffuseColor.rgb=mix(diffuseColor.rgb,mix(diffuseColor.rgb,npcJacketTint*(detail*1.65+.035),npcJacketAmount)*npcJacketBrightness,cloth);`);};
 material.customProgramCacheKey=()=> 'cod-city-npc-jacket-v1';return set;
}
