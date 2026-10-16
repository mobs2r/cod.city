// Two-bone support-hand correction. It changes pose matrices, never mesh
// vertices or gameplay aim. Finger offsets follow the authored wrist frame.
export function fitGripWrist(THREE,bones,names,side,target){
 const wi=names.indexOf(`j_wrist_${side}`);if(wi<0)return;
 const delta=target.clone().multiply(bones[wi].matrix.clone().invert());
 const match=new RegExp(`^j_(?:wrist|index|mid|thumb|pinky|ring|webbing).*_${side}(?:_|$)`);
 for(let i=0;i<bones.length;i++)if(i===wi||match.test(names[i])||names[i]===`tag_weapon_${side==='ri'?'right':'left'}`){bones[i].matrix.premultiply(delta);bones[i].matrixWorldNeedsUpdate=true;}
}
export function fitSupportHand(THREE,bones,names,targetMatrix){
 const index=name=>names.indexOf(name),si=index('j_shoulder_le'),ei=index('j_elbow_le'),wi=index('j_wrist_le');if(Math.min(si,ei,wi)<0)return null;
 const vector=i=>new THREE.Vector3().setFromMatrixPosition(bones[i].matrix),s=vector(si),e=vector(ei),w=vector(wi),goal=new THREE.Vector3().setFromMatrixPosition(targetMatrix),l1=s.distanceTo(e),l2=e.distanceTo(w),direction=goal.clone().sub(s),wanted=direction.length();if(l1<.01||l2<.01||wanted<.01)return null;
 direction.normalize();const distance=Math.max(Math.abs(l1-l2)+.01,Math.min(l1+l2-.01,wanted)),bend=e.clone().sub(s).addScaledVector(direction,-e.clone().sub(s).dot(direction));if(bend.lengthSq()<1e-6)bend.set(0,0,1).addScaledVector(direction,-direction.z);bend.normalize();
 const x=(l1*l1-l2*l2+distance*distance)/(2*distance),y=Math.sqrt(Math.max(0,l1*l1-x*x)),nextE=s.clone().addScaledVector(direction,x).addScaledVector(bend,y),nextW=s.clone().addScaledVector(direction,distance),upper=new THREE.Quaternion().setFromUnitVectors(e.clone().sub(s).normalize(),nextE.clone().sub(s).normalize()),lower=new THREE.Quaternion().setFromUnitVectors(w.clone().sub(e).normalize(),nextW.clone().sub(nextE).normalize());
 const desired=targetMatrix.clone().setPosition(nextW),wristDelta=desired.clone().multiply(bones[wi].matrix.clone().invert()),q=new THREE.Quaternion(),p=new THREE.Vector3(),scale=new THREE.Vector3();
 for(let i=0;i<bones.length;i++){
  const name=names[i];if(i===wi||/^j_(?:wrist|index|mid|thumb|pinky|ring|webbing).*_le(?:_|$)/.test(name)||name==='tag_weapon_left')bones[i].matrix.premultiply(wristDelta);
  else if(i===ei||name==='j_elbow_bulge_le'){bones[i].matrix.decompose(p,q,scale);p.sub(e).applyQuaternion(lower).add(nextE);q.premultiply(lower);bones[i].matrix.compose(p,q,scale);}
  else if(i===si||name==='j_shouldertwist_le'){bones[i].matrix.decompose(p,q,scale);p.sub(s).applyQuaternion(upper).add(s);q.premultiply(upper);bones[i].matrix.compose(p,q,scale);}else continue;
  bones[i].matrixWorldNeedsUpdate=true;
 }
 return {error:nextW.distanceTo(goal),position:nextW.toArray()};
}
