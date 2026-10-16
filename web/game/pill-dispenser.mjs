// Original cod.city pharmacy cabinet. No donor-game model is claimed here:
// Havana medical props are not present in the currently prepared Wii pack.
export function dispenserPlacement(spawn,trace){
  const yaw=(spawn.angles?.[1]??0)*Math.PI/180,f=[Math.cos(yaw),Math.sin(yaw)],r=[-f[1],f[0]];
  for(const [forward,side] of [[12,72],[12,-72],[80,50],[80,-50]]){
    const p=[spawn.origin[0]+f[0]*forward+r[0]*side,spawn.origin[1]+f[1]*forward+r[1]*side,spawn.origin[2]];
    const path=trace({start:spawn.origin.map((n,i)=>n+(i===2?32:0)),end:p.map((n,i)=>n+(i===2?32:0)),mins:[-15,-15,-25],maxs:[15,15,25],mask:1});
    if(path.startSolid||path.fraction<.99)continue;
    const floor=trace({start:p.map((n,i)=>n+(i===2?24:0)),end:p.map((n,i)=>n-(i===2?64:0)),mins:[-14,-14,0],maxs:[14,14,1],mask:1});
    if(floor.startSolid||floor.fraction>=1||floor.normal?.[2]<.7)continue;
    return {origin:[p[0],p[1],p[2]+24-88*floor.fraction],yaw:yaw+Math.PI};
  }
  return null;
}
export function createPillDispenser({THREE,scene,spawn,trace,run,collision}){
  const place=dispenserPlacement(spawn,trace);if(!place)return null;
  const group=new THREE.Group(),resources=[];
  group.position.set(...place.origin);group.rotation.z=place.yaw;scene.add(group);
  collision?.addBox('pill-dispenser',{mins:place.origin.map((n,i)=>n-(i===2?0:17)),maxs:place.origin.map((n,i)=>n+(i===2?55:17))});
  const metal=new THREE.MeshStandardMaterial({color:0x96aa9e,roughness:.9,metalness:.25});
  const dark=new THREE.MeshStandardMaterial({color:0x18241e,roughness:.85}),trim=new THREE.MeshStandardMaterial({color:0x324c3e,roughness:.75});
  const lamp=new THREE.MeshBasicMaterial({color:0xb5efce});resources.push(metal,dark,trim,lamp);
  const box=(size,pos,material)=>{const g=new THREE.BoxGeometry(...size),m=new THREE.Mesh(g,material);resources.push(g);m.position.set(...pos);group.add(m);return m;};
  box([26,30,53],[0,0,28],metal);box([28,32,4],[0,0,2],trim);box([2,26,29],[-14,0,34],dark);
  box([2,18,3],[-15,0,21],trim);box([2,7,2],[-15,0,10],dark);
  box([2,18,3],[-15,0,46],lamp);box([2,3,13],[-15,0,46],lamp);
  for(let y=-8;y<=8;y+=8)box([1,2,2],[-15.5,y,28],trim);
  // The small capsule rises in the collection tray while a pill is held.
  const capsule=new THREE.Mesh(new THREE.CapsuleGeometry(1.1,2.4,4,8),lamp.clone());resources.push(capsule.geometry,capsule.material);capsule.rotation.z=Math.PI/2;capsule.position.set(-16,0,24);group.add(capsule);
  const origin=place.origin.map((n,i)=>n+(i===2?34:0));
  const interactable={kind:'pill-dispenser',label:'Dr. Naughty’s PiLLS',origin,radius:96,
    enabled:()=>true,hint:()=>run.available?'E · Collect equipped pill':run.busy?'Dispensing…':run.state.held?'5 / D-pad ← · Swallow held pill':run.state.active?'PiLL active':'Sign in and equip PiLLS',
    use(){if(run.available)void run.collect();return {bought:false};}};
  return {interactable,update(){capsule.visible=!!run.state.held;capsule.material.color.set(run.color);},dispose(){group.removeFromParent();collision?.remove('pill-dispenser');for(const r of resources)r.dispose();}};
}
