import {loadPlayerWeapon} from './player-weapon.mjs';
import {resolveLoadoutPreview} from './loadout-preview-state.mjs';
import {sha256Hex} from './runtime/slice-loader.mjs';
// One shared offscreen WebGL context, visible cards only. No animation loops,
// dozens of iframes or generated art: these are the real equipped gun meshes.
export function mountWeaponThumbnails(host,{catalog,fetchImpl=fetch}={}){
 let disposed=false,running=false,renderer,THREE;const queue=[],assets=new Map(),seen=new WeakSet();
 const get=async(route,sha)=>{if(!assets.has(route))assets.set(route,fetchImpl(route).then(async r=>{if(!r.ok)throw Error('Thumbnail asset unavailable');const b=new Uint8Array(await r.arrayBuffer());if(await sha256Hex(b)!==sha)throw Error('Thumbnail verification failed');return b;}));return assets.get(route);};
 async function render(canvas){
  THREE??=await import('./vendor/three/three.module.js');if(disposed)return;
  renderer??=new THREE.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});renderer.setSize(384,192);renderer.outputColorSpace=THREE.SRGBColorSpace;
  const {weapon,finish}=resolveLoadoutPreview(catalog,{weapon:canvas.dataset.weapon,finish:canvas.dataset.finish}),item=await loadPlayerWeapon(THREE,weapon,finish,get);
  try{
   if(disposed)return;const scene=new THREE.Scene(),pivot=new THREE.Group();scene.add(pivot);pivot.add(item.root);pivot.rotation.x=-Math.PI/2;pivot.rotation.y=-.3;pivot.updateMatrixWorld(true);
   const bounds=new THREE.Box3();pivot.traverse(object=>{if(object.isMesh&&object.visible)bounds.union(new THREE.Box3().setFromObject(object));});const center=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3()),radius=Math.max(size.x,size.y,size.z);
   const camera=new THREE.PerspectiveCamera(32,2,.01,1000);camera.position.copy(center).add(new THREE.Vector3(radius*.07,radius*.06,radius*1.15));camera.lookAt(center);
   scene.add(new THREE.HemisphereLight(0xf3fff8,0x283b32,2.8));const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(3,8,10);scene.add(light);
   renderer.render(scene,camera);canvas.width=384;canvas.height=192;canvas.getContext('2d').drawImage(renderer.domElement,0,0);canvas.dataset.ready='true';
  }finally{item.dispose();}
 }
 async function drain(){if(running)return;running=true;try{while(queue.length&&!disposed){const canvas=queue.shift();if(!canvas.isConnected)continue;try{await render(canvas);}catch(error){canvas.dataset.ready='false';canvas.dataset.error=String(error.message).slice(0,160);canvas.setAttribute('aria-label','Weapon preview unavailable');}}}finally{running=false;}}
 const add=canvas=>{if(seen.has(canvas)||disposed)return;seen.add(canvas);queue.push(canvas);void drain();};
 const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting){observer.unobserve(e.target);add(e.target);}},{rootMargin:'120px'}):null;
 host.querySelectorAll('canvas[data-weapon-thumbnail]').forEach(canvas=>observer?observer.observe(canvas):add(canvas));
 return ()=>{disposed=true;observer?.disconnect();queue.length=0;assets.clear();renderer?.dispose();renderer?.forceContextLoss();};
}
