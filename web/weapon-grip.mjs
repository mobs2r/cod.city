let pending;
export async function loadWeaponGrips(fetcher=fetch){
 pending??=fetcher('/web/motion/weapon-grips.json').then(r=>{if(!r.ok)throw Error('Grip measurements unavailable');return r.json();}).then(data=>{if(data.schema!==1||!data.grips||Object.keys(data.grips).length>512)throw Error('Invalid weapon grips');for(const g of Object.values(data.grips))for(const key of ['right','left'])if(!Array.isArray(g[key])||g[key].length!==16||g[key].some(n=>!Number.isFinite(n)||Math.abs(n)>10000))throw Error('Invalid weapon grip');return data.grips;}).catch(error=>{pending=null;throw error;});return pending;
}
export function weaponGripTransform(THREE,grip,wrist,target=new THREE.Matrix4(),orientation=null){
 if(!orientation)return target.copy(wrist).multiply(new THREE.Matrix4().fromArray(grip.right).invert());
 // Native MP wrists and first-person wrists have different authored frames.
 // Keep the third-person gun tag's aim, solve translation from the measured
 // trigger grip, then fit the hand to that frame (not the other way around).
 target.extractRotation(orientation);
 const gripPoint=new THREE.Vector3().fromArray(grip.right,12).applyMatrix4(target);
 return target.setPosition(new THREE.Vector3().setFromMatrixPosition(wrist).sub(gripPoint));
}
