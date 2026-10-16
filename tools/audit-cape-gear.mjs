import {readFile} from 'node:fs/promises';
const bundle=JSON.parse(await readFile(process.argv[2] || 'D:/cod-city/.runtime/customization/player-c_usa_cia_mp_body_camo.json','utf8'));
for(const surface of bundle.surfaces){
 const n=surface.positions.length/9,parents=Array.from({length:n},(_,i)=>i),vertices=new Map(),root=i=>parents[i]===i?i:(parents[i]=root(parents[i]));
 for(let t=0;t<n;t++)for(let v=0;v<3;v++){const key=surface.positions.slice(t*9+v*3,t*9+v*3+3).map(n=>n.toFixed(3)).join(',');if(vertices.has(key))parents[root(t)]=root(vertices.get(key));else vertices.set(key,t);}
 const groups=new Map();for(let t=0;t<n;t++){const key=root(t);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t);}
 for(const triangles of groups.values()){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity],weights={};
  for(const t of triangles)for(let v=0;v<3;v++){const i=t*3+v;for(let a=0;a<3;a++){lo[a]=Math.min(lo[a],surface.positions[i*3+a]);hi[a]=Math.max(hi[a],surface.positions[i*3+a]);}for(let k=0;k<4;k++){const bone=bundle.bones[surface.skinIndex[i*4+k]];weights[bone]=(weights[bone]||0)+surface.skinWeight[i*4+k]/(triangles.length*3);}}
  if(triangles.length>4)console.log(JSON.stringify({material:surface.material,triangles:triangles.length,lo:lo.map(n=>+n.toFixed(2)),hi:hi.map(n=>+n.toFixed(2)),bones:Object.fromEntries(Object.entries(weights).filter(([,w])=>w>.02).map(([k,w])=>[k,+w.toFixed(2)]))}));
 }
}
