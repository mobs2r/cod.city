export const FLASHLIGHT_SECONDS = 90;

export function createFlashlightBattery({seconds=FLASHLIGHT_SECONDS}={}) {
  let remaining=seconds,on=false;
  return {
    get state(){return {on,remaining,capacity:seconds};},
    toggle(){if(on)on=false;else if(remaining>0)on=true;return on;},
    step(dt,{paused=false,dead=false}={}){if(on&&!paused&&!dead){remaining=Math.max(0,remaining-Math.max(0,Math.min(.1,Number.isFinite(dt)?dt:0)));if(remaining===0)on=false;}return {on: on&&!dead,remaining,capacity:seconds};},
    refill(){remaining=seconds;return remaining;},
  };
}

export function mountOperatorFlashlight({THREE,scene,canvas}) {
  const battery=createFlashlightBattery();
  const light=new THREE.SpotLight(0xd8fff0,65,900,Math.PI/8,.62,1.3);
  light.name='cod-city-jacket-flashlight';light.visible=false;light.castShadow=false;
  scene.add(light);scene.add(light.target);
  const lens=new THREE.Mesh(new THREE.SphereGeometry(.75,8,6),new THREE.MeshBasicMaterial({color:0xc6ffe8}));
  lens.name='cod-city-jacket-flashlight-lens';lens.visible=false;scene.add(lens);
  const hud=canvas?.parentElement?.appendChild(canvas.ownerDocument.createElement('div'))??null;
  if(hud){hud.className='operator-flashlight-status';hud.style.cssText='position:absolute;left:18px;bottom:112px;z-index:18;padding:5px 8px;background:#09251fbd;border:1px solid #8ce4c566;border-radius:5px;color:#caffe9;font:12px monospace;pointer-events:none;text-shadow:0 1px 2px #000';}
  const set=({position,viewForward,dead=false,paused=false},dt)=>{
    const state=battery.step(dt,{dead,paused}),p=position??[0,0,0],f=Array.isArray(viewForward)&&viewForward.every(Number.isFinite)?viewForward:[1,0,0];
    const len=Math.hypot(...f)||1,forward=f.map(n=>n/len);
    light.position.set(p[0]+forward[0]*8,p[1]+forward[1]*8,p[2]+58+forward[2]*8);
    light.target.position.set(light.position.x+forward[0]*600,light.position.y+forward[1]*600,light.position.z+forward[2]*600);
    light.target.updateMatrixWorld();light.visible=lens.visible=state.on;
    lens.position.copy(light.position);lens.material.color.set(state.on?0xb9ffe0:0x37574a);
    if(hud){hud.textContent=`F · LIGHT ${state.on?'ON':'OFF'} · ${Math.ceil(state.remaining/state.capacity*100)}%`;hud.style.color=state.remaining<=15?'#ffb6a9':'#caffe9';}
    return state;
  };
  return {get state(){return battery.state;},toggle:()=>battery.toggle(),refill:()=>battery.refill(),step:set,dispose(){hud?.remove();light.removeFromParent();light.target.removeFromParent();lens.removeFromParent();lens.geometry.dispose();lens.material.dispose();light.dispose?.();}};
}
