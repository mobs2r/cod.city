// Preserve each donor's face proportions. Mapping separate facial bones onto
// a different face rig would warp lips/eyebrows; head cosmetics follow j_head
// rigidly and do not pretend to support cross-character facial animation.
export function retargetPlayerHead(THREE,parts,donor,target){
 const bone=list=>['j_head','j_neck'].map(name=>list.indexOf(name)).find(i=>i>=0)??-1;
 const from=bone(donor.bones),to=bone(target.bones);if(from<0||to<0)throw Error('This head has no compatible neck attachment');
 const matrix=p=>new THREE.Matrix4().compose(new THREE.Vector3(...p.slice(4)),new THREE.Quaternion(...p.slice(0,4)).normalize(),new THREE.Vector3(1,1,1));
 const transform=matrix(target.bind[to]).multiply(matrix(donor.bind[from]).invert()),p=new THREE.Vector3(),n=new THREE.Vector3();
 return parts.map(s=>({...s,positions:s.positions.flatMap((_,i)=>i%3?[]:p.fromArray(s.positions,i).applyMatrix4(transform).toArray()),normals:s.normals.flatMap((_,i)=>i%3?[]:n.fromArray(s.normals,i).transformDirection(transform).toArray()),skinIndex:Array.from({length:s.positions.length/3},()=>[to,0,0,0]).flat(),skinWeight:Array.from({length:s.positions.length/3},()=>[1,0,0,0]).flat()}));
}

// Fit the whole head, never individual facial features, inside the stock face
// envelope. A little clearance covers the hood's mixed head/neck animation.
export function fitHoodedHead(parts,reference){
 const bounds=list=>{const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(const s of list)for(let i=0;i<s.positions.length;i++){const k=i%3;lo[k]=Math.min(lo[k],s.positions[i]);hi[k]=Math.max(hi[k],s.positions[i]);}return {lo,hi};};
 const from=bounds(parts.filter(s=>s.part==='skin')),to=bounds(reference.filter(s=>s.part==='skin'));
 if(![...from.lo,...from.hi,...to.lo,...to.hi].every(Number.isFinite))throw Error('Head has no supported face envelope');
 const scale=Math.min(1,...from.lo.map((v,k)=>(to.hi[k]-to.lo[k])*.91/Math.max(.001,from.hi[k]-v))),center=from.lo.map((v,k)=>(v+from.hi[k])/2),target=to.lo.map((v,k)=>(v+to.hi[k])/2);
 return parts.map(s=>({...s,positions:s.positions.map((v,i)=>(v-center[i%3])*scale+target[i%3])}));
}

// Retarget onto the body head or neck, then scale and recenter inside the
// stock face envelope. An optional catalog scale/offset is applied after that.
export function attachRetailHead(THREE,parts,donor,target,reference,fit={}){
 let placed=retargetPlayerHead(THREE,parts,donor,target);
 if(reference?.some?.(s=>s.part==='skin'))placed=fitHoodedHead(placed,reference);
 const scale=Number.isFinite(fit.scale)?Math.min(1.35,Math.max(.35,fit.scale)):1;
 const offset=Array.isArray(fit.offset)&&fit.offset.length===3&&fit.offset.every(n=>Number.isFinite(n)&&Math.abs(n)<80)?fit.offset:[0,0,0];
 if(scale===1&&offset.every(n=>n===0))return placed;
 return placed.map(s=>({...s,positions:s.positions.map((v,i)=>v*scale+offset[i%3])}));
}
