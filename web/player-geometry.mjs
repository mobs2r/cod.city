export const PLAYER_STRIDES = Object.freeze({positions:3,normals:3,uvs:2,skinIndex:4,skinWeight:4});
// Authored disconnected islands identify accessories without cutting the body.
export function playerComponents(surface,bundle){
 const count=surface.positions.length/9,parents=Array.from({length:count},(_,i)=>i),vertices=new Map();
 const root=i=>parents[i]===i?i:(parents[i]=root(parents[i]));
 for(let t=0;t<count;t++)for(let v=0;v<3;v++){const key=surface.positions.slice(t*9+v*3,t*9+v*3+3).map(n=>n.toFixed(3)).join(',');if(vertices.has(key))parents[root(t)]=root(vertices.get(key));else vertices.set(key,t);}
 const groups=new Map();for(let t=0;t<count;t++){const key=root(t);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t);}
 return [...groups.values()].map(triangles=>{
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity],weights={};
  for(const t of triangles)for(let v=0;v<3;v++){const i=t*3+v;for(let a=0;a<3;a++){lo[a]=Math.min(lo[a],surface.positions[i*3+a]);hi[a]=Math.max(hi[a],surface.positions[i*3+a]);}for(let k=0;k<4;k++){const name=bundle.bones[surface.skinIndex[i*4+k]];weights[name]=(weights[name]||0)+surface.skinWeight[i*4+k]/(triangles.length*3);}}
  return {triangles,lo,hi,weight:pattern=>Object.entries(weights).reduce((n,[bone,w])=>n+(pattern.test(bone)?w:0),0)};
 });
}
export function playerSurfaceSubset(surface,triangles,extra={}){
 const result={...surface,...extra,...Object.fromEntries(Object.keys(PLAYER_STRIDES).map(k=>[k,[]]))};
 for(const t of triangles)for(const [key,stride]of Object.entries(PLAYER_STRIDES))result[key].push(...surface[key].slice(t*3*stride,(t+1)*3*stride));
 return result;
}
