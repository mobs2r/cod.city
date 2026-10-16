// Preserve each donor's face proportions. Mapping separate facial bones onto
// a different face rig would warp lips/eyebrows; head cosmetics follow j_head
// rigidly and do not pretend to support cross-character facial animation.
export function retargetPlayerHead(THREE,parts,donor,target){
 const from=donor.bones.indexOf('j_head'),to=target.bones.indexOf('j_head');if(from<0||to<0)throw Error('This head has no compatible neck attachment');
 const matrix=p=>new THREE.Matrix4().compose(new THREE.Vector3(...p.slice(4)),new THREE.Quaternion(...p.slice(0,4)).normalize(),new THREE.Vector3(1,1,1));
 const transform=matrix(target.bind[to]).multiply(matrix(donor.bind[from]).invert()),p=new THREE.Vector3(),n=new THREE.Vector3();
 return parts.map(s=>({...s,positions:s.positions.flatMap((_,i)=>i%3?[]:p.fromArray(s.positions,i).applyMatrix4(transform).toArray()),normals:s.normals.flatMap((_,i)=>i%3?[]:n.fromArray(s.normals,i).transformDirection(transform).toArray()),skinIndex:Array.from({length:s.positions.length/3},()=>[to,0,0,0]).flat(),skinWeight:Array.from({length:s.positions.length/3},()=>[1,0,0,0]).flat()}));
}
