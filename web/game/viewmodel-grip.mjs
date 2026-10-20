// Stable camera-space grip for streamed weapons whose retail viewhands are not
// available. The selected soldier's glove and sleeve maps still drive color.
export function createViewmodelGrip(THREE,{gloveMap=null,sleeveMap=null,gloveColor={},sleeveColor={},tint}={}){
  const root=new THREE.Group(),resources=[];
  root.name='cod-city-fallback-grip';
  const material=(map,color,custom)=>{
    const m=new THREE.MeshLambertMaterial({map,color,transparent:true,opacity:0,depthTest:true,depthWrite:false});
    if(custom)tint?.(m,custom);resources.push(m);return m;
  };
  const sleeve=material(sleeveMap,sleeveMap?0xffffff:0x383c38,sleeveColor);
  const glove=material(gloveMap,gloveMap?0xffffff:0x242a28,gloveColor);
  const right=new THREE.Group(),left=new THREE.Group();root.add(right,left);
  const palmGeo=new THREE.SphereGeometry(1,10,8);resources.push(palmGeo);
  const tubeGeo=new THREE.CylinderGeometry(1,1,1,9);resources.push(tubeGeo);
  const point=v=>new THREE.Vector3(...v),up=new THREE.Vector3(0,1,0);
  function tube(a,b,r,mat,group){
    const from=point(a),to=point(b),dir=to.clone().sub(from),mesh=new THREE.Mesh(tubeGeo,mat);
    mesh.position.copy(from).add(to).multiplyScalar(.5);mesh.quaternion.setFromUnitVectors(up,dir.clone().normalize());mesh.scale.set(r,dir.length(),r);group.add(mesh);return mesh;
  }
  function palm(at,scale,group){const mesh=new THREE.Mesh(palmGeo,glove);mesh.position.set(...at);mesh.scale.set(...scale);group.add(mesh);}
  // The sight line is +X, Y=0, Z=0. Fingers stay below and to either side.
  tube([3,-6.8,-9.5],[10,-3.5,-4.5],1.05,sleeve,right);
  tube([3,6.8,-9.5],[15,2.7,-4.4],.92,sleeve,left);
  tube([9,-3.8,-5.1],[10,-3.5,-4.4],1.02,glove,right);
  tube([14,2.9,-5.0],[15,2.7,-4.3],.96,glove,left);
  palm([10,-3.2,-3.9],[1.32,1.08,.7],right);
  palm([15,2.4,-3.9],[1.46,1.02,.67],left);
  for(let i=0;i<4;i++){
    const dx=(i-1.5)*.42;
    tube([10.4+dx,-2.85,-3.65],[11.5+dx,-2.65,-3.28],.2,glove,right);
    tube([15.3+dx,2.1,-3.65],[16.3+dx,1.8,-3.23],.19,glove,left);
  }
  root.visible=true;
  return {root,setAim(aim,sourceMeshes,viewRoot,viewOffset){
    const blend=Math.max(0,Math.min(1,aim));
    left.position.y=-3*(1-blend);
    sleeve.opacity=glove.opacity=1;
    for(const mesh of sourceMeshes)mesh.visible=false;
    const inv=viewRoot.quaternion.clone().invert();
    root.position.set(-viewOffset[0]-viewRoot.position.x,-viewOffset[1]-viewRoot.position.y-3*(1-blend),-viewOffset[2]-viewRoot.position.z-3*(1-blend)).applyQuaternion(inv);
    root.quaternion.copy(inv);
  },dispose(){root.removeFromParent();for(const r of resources)r.dispose();}};
}
