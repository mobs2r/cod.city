import {playerComponents} from './player-geometry.mjs';
// Reuse the actual eye triangles. A small procedural iris/cornea treatment
// replaces the black atlas patch without adding floating eyeball geometry.
export function humanEyeCoordinates(surface,bundle){
 const result=new Float32Array(surface.positions.length/3*2);
 for(const island of playerComponents(surface,bundle))for(const t of island.triangles)for(let v=0;v<3;v++){
  const i=t*3+v;result[i*2]=(surface.positions[i*3+1]-island.lo[1])/Math.max(.001,island.hi[1]-island.lo[1]);result[i*2+1]=(surface.positions[i*3+2]-island.lo[2])/Math.max(.001,island.hi[2]-island.lo[2]);
 }
 return result;
}
export function configureHumanEyes(material){
 material.onBeforeCompile=shader=>{
  shader.vertexShader='attribute vec2 operatorEyeUv; varying vec2 cityEyeUv;\n'+shader.vertexShader;
  shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ncityEyeUv=operatorEyeUv;');
  shader.fragmentShader='varying vec2 cityEyeUv;\n'+shader.fragmentShader;
  shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
   vec2 eye=(cityEyeUv-.5)*vec2(1.0,.92);float radius=length(eye),angle=atan(eye.y,eye.x);
   float fibers=.5+.5*sin(angle*47.0+sin(angle*19.0)*2.0+radius*58.0);
   vec3 iris=mix(vec3(.055,.075,.065),vec3(.16,.22,.17),fibers)*(.75+.25*sin(radius*73.0));
   vec3 eyeColor=mix(vec3(.58,.63,.59),iris,1.0-smoothstep(.265,.30,radius));
   eyeColor=mix(eyeColor,vec3(.003,.006,.005),1.0-smoothstep(.095,.12,radius));
   float glint=exp(-dot(eye-vec2(-.075,.095),eye-vec2(-.075,.095))*1800.0);
   diffuseColor.rgb=mix(eyeColor,vec3(.95),glint*.82);`);
 };material.customProgramCacheKey=()=> 'cod-city-human-eyes-v1';
 return material;
}
