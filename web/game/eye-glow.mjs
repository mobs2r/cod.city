import {ZOMBIE_EYE_COLOR,zombieEyeMaterial} from './zombie-eyes.mjs';
export function eyeSurfaceCenters(surfaces){
 const samples=[];for(const s of surfaces)if(zombieEyeMaterial(typeof s.material==='string'?s.material:s.material?.name??''))for(let i=0;i<s.positions.length;i+=3)samples.push({p:Array.from(s.positions.slice(i,i+3)),n:Array.from(s.normals?.slice(i,i+3)??[0,0,0])});
 if(!samples.length)return [];
 const lo=[0,1,2].map(k=>Math.min(...samples.map(v=>v.p[k]))),hi=[0,1,2].map(k=>Math.max(...samples.map(v=>v.p[k]))),axis=[0,1,2].sort((a,b)=>(hi[b]-lo[b])-(hi[a]-lo[a]))[0],middle=(lo[axis]+hi[axis])/2;
 return [false,true].map(side=>samples.filter(v=>(v.p[axis]>middle)===side)).filter(a=>a.length).map(a=>{const p=[0,1,2].map(k=>a.reduce((n,v)=>n+v.p[k],0)/a.length),normal=[0,1,2].map(k=>a.reduce((n,v)=>n+v.n[k],0)),length=Math.hypot(...normal)||1;return p.map((v,k)=>v+normal[k]/length*.2);});
}
// Depth-tested additive billboards: luminous cores plus soft falloff, not
// giant textured eye polygons. No scene lights or wall-penetrating sprites.
export function createEyeGlow(THREE,centers,color=ZOMBIE_EYE_COLOR){
 const size=32,rgba=new Uint8Array(size*size*4);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){const r=Math.hypot((x+.5-size/2)/(size/2),(y+.5-size/2)/(size/2)),i=(y*size+x)*4;rgba.set([255,255,255,Math.round(Math.max(0,Math.exp(-r*r*5)-Math.exp(-5))*255)],i);}
 const texture=new THREE.DataTexture(rgba,size,size);texture.needsUpdate=true;
 const root=new THREE.Group();root.name='eye-light-halos';const materials=[];
 for(const center of centers)for(const [diameter,opacity]of [[2.6,.62],[.68,.94]]){const m=new THREE.SpriteMaterial({map:texture,color,transparent:true,opacity,blending:THREE.AdditiveBlending,depthTest:true,depthWrite:false,toneMapped:false,fog:false});materials.push(m);const s=new THREE.Sprite(m);s.position.fromArray(center);s.scale.set(diameter,diameter,1);root.add(s);}
 const baseOpacity=new Float32Array(materials.length);for(let i=0;i<materials.length;i++)baseOpacity[i]=materials[i].opacity;
 const setColor=value=>{const safe=typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value:ZOMBIE_EYE_COLOR;materials.forEach(m=>m.color.set(safe));};
 let strength=1;const setStrength=value=>{const next=value>1?1:value>0?value:0;if(Math.abs(next-strength)<0.002)return;strength=next;for(let i=0;i<materials.length;i++)materials[i].opacity=baseOpacity[i]*next;};
 return {root,setColor,setStrength,dispose(){root.removeFromParent();materials.forEach(m=>m.dispose());texture.dispose();}};
}
