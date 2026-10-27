import { sha256Hex } from './runtime/slice-loader.mjs';
import { createWeaponRig } from './game/weapon-rig.mjs';
import { loadViewmodelMotion, WeaponViewmodel } from './game/viewmodel-motion.mjs';
import { weaponDisplayName } from './game/armory-catalog.mjs';
import { WeaponPreviewSequence } from './game/weapon-preview-sequence.mjs';
import { PROCEDURAL_FINISHES, createProceduralFinishTexture } from './procedural-finishes.mjs';
import { TEXTURE_FINISHES, loadTextureFinish } from './texture-finishes.mjs';
import { HEAD_COSMETICS } from './cosmetics/heads/catalog.mjs';
const route=r=>typeof r==='string'&&/^\/api\/customization\/files\/[a-z0-9_-]{1,140}$/i.test(r);
const hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
const id=s=>typeof s==='string'&&/^[a-z0-9_-]{1,140}$/i.test(s);
export const armoryDisplayName=weaponDisplayName;
export function validateSkinBindings(entry,surfaceCount=128){
  const bindings=entry.skinBindings??[];
  if(!Array.isArray(bindings)||bindings.length>128||new Set(bindings.map(b=>b.surfaceIndex)).size!==bindings.length||bindings.some(b=>!Number.isInteger(b.surfaceIndex)||b.surfaceIndex<0||b.surfaceIndex>=surfaceCount||!Number.isInteger(b.textureIndex)||b.textureIndex<0||b.textureIndex>=(entry.textures?.length??1)||b.semantic!==14||b.uvSet!==0||b.maskChannel!=='r'||!route(b.maskRoute)||!hash(b.maskSha256)))throw Error('Invalid original paint-mask binding');
  return bindings;
}
export function finishAvailable(entry,finish){return !!entry&&(finish?.id==='standard'||finish?.procedural===true||finish?.textured===true||!!(finish?.available&&route(finish.route)&&hash(finish.sha256)));}
// T5 SamplerStateBits_e: clamp U/V at 0x20/0x40; 0x14 is repeat,
// anisotropic4x + linear mipmaps. Corroboration (not a full Wii shader port):
// https://github.com/Laupetin/OpenAssetTools/blob/main/src/Common/Game/T5/T5_Assets.h
export function configureOriginalSampler(THREE,texture,state){
  if(!Number.isInteger(state)||state<0||state>255)throw Error('Invalid original sampler state');
  texture.wrapS=state&0x20?THREE.ClampToEdgeWrapping:THREE.RepeatWrapping;
  texture.wrapT=state&0x40?THREE.ClampToEdgeWrapping:THREE.RepeatWrapping;
  const filter=state&7,mip=(state>>3)&3;texture.magFilter=filter===1?THREE.NearestFilter:THREE.LinearFilter;
  texture.minFilter=mip===0?texture.magFilter:mip===1?(filter===1?THREE.NearestMipmapNearestFilter:THREE.LinearMipmapNearestFilter):(filter===1?THREE.NearestMipmapLinearFilter:THREE.LinearMipmapLinearFilter);
  texture.anisotropy=filter===4?4:filter===3?2:1;texture.needsUpdate=true;return texture;
}
export async function loadCustomizationCatalog(fetchImpl=fetch){
  let response=await fetchImpl('/api/customization/catalog'),previewFeed=false;
  if(!response.ok){response=await fetchImpl('/api/backpack-preview/catalog');previewFeed=true;}
  if(!response.ok)throw Error('Original customization assets unavailable');const c=await response.json();c.previewFeed=previewFeed;
  if(c.schema!==1||!Array.isArray(c.images)||!Array.isArray(c.weapons)||!Array.isArray(c.players)||c.weapons.length>512||c.images.length>5000)throw Error('Invalid customization catalog');
  if(c.images.some(i=>!['emblem','playercard','camo'].includes(i.kind)||!route(i.route)||!id(i.id)||typeof i.name!=='string')||c.weapons.some(w=>!route(w.route)||!route(w.textureRoute)||!id(w.id)||typeof w.name!=='string'||!hash(w.sha256)||!hash(w.textureSha256)||w.textures&&(!Array.isArray(w.textures)||!w.textures.length||w.textures.length>128||w.textures.some(t=>!route(t.route)||!hash(t.sha256)))||w.motion&&(!route(w.motion.route)||!route(w.motion.dataRoute)||!hash(w.motion.sha256)||!hash(w.motion.dataSha256))))throw Error('Invalid customization asset routes');
  for(const w of c.weapons)validateSkinBindings(w);
  if(c.players.length>128||c.players.some(p=>!id(p.id)||!route(p.route)||!hash(p.sha256)||typeof p.name!=='string'||!Array.isArray(p.textures)||!p.textures.length||p.textures.length>128||p.textures.some(t=>!route(t.route)||!hash(t.sha256))))throw Error('Invalid player asset routes');
  if(c.finishes&&(!Array.isArray(c.finishes)||c.finishes.length>512||c.finishes.some(f=>!id(f.id)||typeof f.name!=='string'||f.available&&f.id!=='standard'&&(!route(f.route)||!hash(f.sha256)))))throw Error('Invalid shared finish catalog');
  if(!previewFeed&&!c.heads)try{const preview=await fetchImpl('/api/backpack-preview/catalog');if(preview.ok)c.heads=(await preview.json()).heads;}catch{}
  c.heads=(c.heads??[]).filter(h=>id(h.id)&&route(h.route)&&hash(h.sha256)&&h.headOnly&&Array.isArray(h.textures)&&h.textures.every(t=>route(t.route)&&hash(t.sha256))).slice(0,32);
  if(Array.isArray(c.characterHeads))c.characterHeads=c.characterHeads.filter(h=>id(h.id)&&typeof h.name==='string'&&h.name.length<=80&&(!h.route||(route(h.route)&&hash(h.sha256)))).slice(0,512);
  c.heads=[...c.heads,...HEAD_COSMETICS];
  const original=new Map((c.finishes??[]).map(f=>[f.id,f]));for(const finish of [...PROCEDURAL_FINISHES,...TEXTURE_FINISHES])if(!original.has(finish.id))original.set(finish.id,finish);c.finishes=[...original.values()];return c;
}
export function validateWeaponBundle(bundle){
  if(bundle.schema!==1||!Array.isArray(bundle.bindPose)||!bundle.bindPose.length||bundle.bindPose.length>160||!Array.isArray(bundle.surfaces)||!bundle.surfaces.length||bundle.surfaces.length>128||!Number.isInteger(bundle.numRootBones)||bundle.numRootBones<1||bundle.numRootBones>bundle.bindPose.length||bundle.parents?.length!==bundle.bindPose.length-bundle.numRootBones)throw Error('Invalid weapon rig');
  if(bundle.bindPose.some(p=>p.length!==8||p.some(n=>!Number.isFinite(n)||Math.abs(n)>1e8))||bundle.parents.some((d,i)=>!Number.isInteger(d)||d<1||d>i+bundle.numRootBones))throw Error('Invalid weapon bones');
  for(const s of bundle.surfaces) {
    if(s.textureIndex!==undefined&&(!Number.isInteger(s.textureIndex)||s.textureIndex<0||s.textureIndex>=(bundle.materials?.length??128))||!Number.isInteger(s.triangleCount)||s.triangleCount<1||s.triangleCount>100000||![s.positions,s.normals,s.uvs].every(Array.isArray)||s.positions.length!==s.triangleCount*9||s.normals.length!==0&&s.normals.length!==s.positions.length||s.uvs.length!==s.triangleCount*6||[...s.positions,...s.normals,...s.uvs].some(n=>!Number.isFinite(n)||Math.abs(n)>1e8))throw Error('Invalid weapon surface');
    if (s.skinIndex !== undefined || s.skinWeight !== undefined) {
      const count = s.triangleCount * 12;
      if (!Array.isArray(s.skinIndex) || !Array.isArray(s.skinWeight) || s.skinIndex.length !== count || s.skinWeight.length !== count || s.skinIndex.some(i => !Number.isInteger(i) || i < 0 || i >= bundle.bindPose.length) || s.skinWeight.some(w => !Number.isFinite(w) || w < 0 || w > 1)) throw Error('Invalid weapon skin weights');
      for (let i = 0; i < count; i += 4) if (Math.abs(s.skinWeight.slice(i, i + 4).reduce((a, b) => a + b, 0) - 1) > .001) throw Error('Invalid weapon skin weight sum');
    } else if (!Number.isInteger(s.boneIndex) || s.boneIndex < 0 || s.boneIndex >= bundle.bindPose.length) throw Error('Invalid weapon surface bone');
  }
  return bundle;
}
// Cosmetic bridge, not the retail shader: prefer original semantic-14 masks;
// use the full diffuse surface when a donor has no usable mask. Keep atlas detail.
export function configureMaskedFinish(material,finishTexture,maskTexture=null,pbr=null){
  const painted=!!(pbr?.normal&&pbr?.roughness&&pbr?.metalness);
  material.onBeforeCompile=shader=>{
    shader.uniforms.cityFinish={value:finishTexture};shader.uniforms.cityPaintMask={value:maskTexture};shader.uniforms.cityFinishScale={value:finishTexture.userData?.cityTiling??1};
    if(painted){shader.uniforms.cityNormal={value:pbr.normal};shader.uniforms.cityRoughness={value:pbr.roughness};shader.uniforms.cityMetalness={value:pbr.metalness};}
    shader.fragmentShader='uniform sampler2D cityFinish;\nuniform float cityFinishScale;\n'+(maskTexture?'uniform sampler2D cityPaintMask;\n':'')+(painted?'uniform sampler2D cityNormal;\nuniform sampler2D cityRoughness;\nuniform sampler2D cityMetalness;\n':'')+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
      #ifdef USE_MAP
        float paintAmount=${maskTexture?'clamp(texture2D(cityPaintMask,vMapUv).r,0.0,1.0)':'1.0'};
        vec3 paintColor=texture2D(cityFinish,vMapUv*cityFinishScale).rgb;
        float paintLuma=dot(paintColor,vec3(0.2126,0.7152,0.0722));
        paintColor=clamp(mix(vec3(paintLuma),paintColor,1.3),0.0,1.0);
        float atlasDetail=clamp(0.65+sqrt(max(dot(diffuseColor.rgb,vec3(0.2126,0.7152,0.0722)),0.0))*0.65,0.65,1.3);
        diffuseColor.rgb=mix(diffuseColor.rgb,paintColor*atlasDetail,paintAmount*0.94);
      #endif`);
    if(painted){
      shader.fragmentShader=shader.fragmentShader.replace('#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
        float cityPaintPbr=${maskTexture?'clamp(texture2D(cityPaintMask,vMapUv).r,0.0,1.0)':'1.0'};
        vec2 cityUv=vMapUv*cityFinishScale;
        roughnessFactor=mix(roughnessFactor,texture2D(cityRoughness,cityUv).r,cityPaintPbr);
        metalnessFactor=mix(metalnessFactor,texture2D(cityMetalness,cityUv).r,cityPaintPbr);`);
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        {
          vec2 cityUvN=vMapUv*cityFinishScale;
          float cityPaintN=${maskTexture?'clamp(texture2D(cityPaintMask,vMapUv).r,0.0,1.0)':'1.0'};
          vec3 mapN=texture2D(cityNormal,cityUvN).xyz*2.0-1.0;
          mapN.xy*=cityPaintN;
          vec3 sigmaX=dFdx(-vViewPosition);
          vec3 sigmaY=dFdy(-vViewPosition);
          vec3 tangentX=cross(sigmaY,normal);
          vec3 tangentY=cross(normal,sigmaX);
          float det=dot(sigmaX,tangentX)*faceDirection;
          vec3 grad=sign(det)*(mapN.x*tangentX+mapN.y*tangentY);
          normal=normalize(abs(det)*normal-grad);
        }`);
    }
  };material.customProgramCacheKey=()=> (painted?'cod-city-shared-finish-v4-pbr-':'cod-city-shared-finish-v3-')+(maskTexture?'masked':'surface');material.needsUpdate=true;
}
export async function mountCustomizationPreview(canvas,entry,status,isCurrent=()=>true,finish=null,{demo=true,fetchImpl=fetch}={}){
  const THREE=await import('./vendor/three/three.module.js');
  const get=async(url,sha)=>{const response=await fetchImpl(url);if(!response.ok)throw Error('Original weapon asset unavailable');const bytes=new Uint8Array(await response.arrayBuffer());if(await sha256Hex(bytes)!==sha)throw Error('Weapon asset hash mismatch');if(!isCurrent())throw Error('Preview cancelled');return bytes;};
  const bundle=validateWeaponBundle(JSON.parse(new TextDecoder().decode(await get(entry.route,entry.sha256)))),bindings=validateSkinBindings(entry,bundle.surfaces.length),originals=entry.textures??[{route:entry.textureRoute,sha256:entry.textureSha256}];
  if(bundle.surfaces.some(s=>(s.textureIndex??0)>=originals.length))throw Error('Original surface atlas missing');
  if(bindings.some(b=>b.textureIndex!==(bundle.surfaces[b.surfaceIndex].textureIndex??0)))throw Error('Original paint-mask atlas mismatch');
  if(finish&&!finishAvailable(entry,finish))throw Error('Shared finish binding unavailable');
  const motion=entry.motion?await loadViewmodelMotion(entry.motion):null;
  if(motion&&(motion.pack.model!==bundle.name||motion.pack.boneNames.length!==bundle.bindPose.length))throw Error('Original weapon animation rig mismatch');
  const textures=[],bitmaps=[],materials=[],imageCache=new Map(),listeners=new AbortController();let renderer,rig,resize,frame=0,alive=true;
  const dispose=()=>{alive=false;cancelAnimationFrame(frame);resize?.disconnect();listeners.abort();rig?.dispose();materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());bitmaps.forEach(b=>b.close());renderer?.dispose();};
  const image=async(url,sha,color=true,sampler=null)=>{const key=url+':'+color+':'+sampler;if(imageCache.has(key))return imageCache.get(key);const bitmap=await createImageBitmap(new Blob([await get(url,sha)],{type:'image/png'}));bitmaps.push(bitmap);if(!isCurrent())throw Error('Preview cancelled');const t=new THREE.Texture(bitmap);t.colorSpace=color?THREE.SRGBColorSpace:THREE.NoColorSpace;t.flipY=false;if(sampler!==null)configureOriginalSampler(THREE,t,sampler);t.needsUpdate=true;textures.push(t);imageCache.set(key,t);return t;};
  try{
    const surfaceMaterials=[];
    for(const [si,s]of bundle.surfaces.entries()){
      const t=originals[s.textureIndex??0],sampler=bundle.materials?.[si]?.links?.find(l=>l.semantic===3&&l.nameHash===2695565377)?.samplerState??null,map=await image(t.route,t.sha256,true,sampler);
      // Retail reflex sprites intentionally carry no normals; don't invent them.
      const m=s.normals.length?new THREE.MeshStandardMaterial({map,roughness:.85,metalness:.05,side:THREE.DoubleSide}):new THREE.MeshBasicMaterial({map,side:THREE.DoubleSide,transparent:true});materials.push(m);surfaceMaterials.push(m);
    }
    if(finish&&finish.id!=='standard'){
      let paint,pbr=null;
      if(finish.textured){const loaded=await loadTextureFinish(THREE,finish,fetchImpl);paint=loaded.color;pbr=loaded.pbr;textures.push(...loaded.resources);for(const texture of loaded.resources)if(texture.userData?.bitmap)bitmaps.push(texture.userData.bitmap);}
      else if(finish.procedural){paint=createProceduralFinishTexture(THREE,finish);textures.push(paint);}
      else paint=await image(finish.route,finish.sha256,true,20);
      for(const [si,s]of bundle.surfaces.entries()){
        // Reticles and glass remain readable; the painted gun surfaces are shared.
        if(!s.normals.length||/glass|lens|reticle/i.test(bundle.materials?.[si]?.name??''))continue;
        const b=bindings.find(b=>b.surfaceIndex===si),sampler=bundle.materials?.[si]?.links?.find(l=>l.semantic===14)?.samplerState??null;
        configureMaskedFinish(surfaceMaterials[si],paint,b?await image(b.maskRoute,b.maskSha256,false,sampler):null,pbr);
      }
    }
    if(!isCurrent())throw Error('Preview cancelled');renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;
    const scene=new THREE.Scene(),root=new THREE.Group();root.rotation.x=-Math.PI/2;scene.add(root);rig=createWeaponRig(THREE,bundle,materials,surfaceMaterials,{hiddenBoneIndices:entry.visibility?.hiddenBoneIndices??[]});root.add(rig.root);
    const controller=motion&&(motion.pack.actions?.idle||motion.pack.weapon==='m1911_zm')?new WeaponViewmodel(motion.pack,motion.data):null,sequence=controller?new WeaponPreviewSequence(controller,{enabled:demo}):null;if(sequence)rig.applyPose(sequence.snapshot.pose);
    scene.add(new THREE.HemisphereLight(0xe8eee5,0x3b4940,2.3));const light=new THREE.DirectionalLight(0xffffff,2.5);light.position.set(3,8,6);scene.add(light);
    root.updateMatrixWorld(true);const bounds=new THREE.Box3();for(const mesh of rig.meshes)if(mesh.visible)bounds.union(new THREE.Box3().setFromObject(mesh));if(bounds.isEmpty())throw Error('No visible original weapon surfaces');const center=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3()),pivot=new THREE.Group();scene.add(pivot);pivot.position.copy(center);scene.remove(root);pivot.add(root);root.position.sub(center);
    const camera=new THREE.PerspectiveCamera(35,1,.01,1000),radius=Math.max(size.x,size.y,size.z);let distance=radius*1.55,drag=null,previous=0,width=0,height=0;
    function render(){if(!alive)return;const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);if(w!==width||h!==height){width=w;height=h;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}const fit=distance*Math.max(1,1/camera.aspect);camera.position.copy(center).add(new THREE.Vector3(fit*.15,fit*.15,fit));camera.lookAt(center);renderer.render(scene,camera);}
    canvas.addEventListener('pointerdown',e=>{drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);},{signal:listeners.signal});canvas.addEventListener('pointermove',e=>{if(!drag)return;pivot.rotation.y+=(e.clientX-drag[0])*.01;pivot.rotation.x+=(e.clientY-drag[1])*.01;drag=[e.clientX,e.clientY];render();},{signal:listeners.signal});
    for(const name of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(name,()=>drag=null,{signal:listeners.signal});
    canvas.addEventListener('wheel',e=>{e.preventDefault();distance=Math.max(radius*.9,Math.min(radius*4,distance+e.deltaY*.002*radius));render();},{passive:false,signal:listeners.signal});resize=new ResizeObserver(render);resize.observe(canvas);pivot.rotation.y=-.4;render();
    status.textContent='';status.hidden=true;canvas.dataset.previewPhase=sequence?.phase??'hold';canvas.dataset.previewShots='0';
    function animate(now){if(!alive)return;const dt=previous?Math.min(.05,(now-previous)/1000):0;previous=now;const snapshot=sequence.update(dt);rig.applyPose(snapshot.pose);canvas.dataset.previewPhase=sequence.phase;canvas.dataset.previewShots=String(sequence.shots);render();if(!sequence.done)frame=requestAnimationFrame(animate);}if(sequence&&!sequence.done)frame=requestAnimationFrame(animate);
    return{motionReady:!!controller,sequence,dispose};
  }catch(e){dispose();throw e;}
}
