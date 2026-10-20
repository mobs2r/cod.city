// Browser-side compile/readback smoke test for the baked-world flashlight.
export default async function ({ evaluate, log }) {
  const result = await evaluate(`(async()=>{
    const THREE=await import('/web/vendor/three/three.module.js');
    const {createMapAtmosphere}=await import('/web/game/map-atmosphere.mjs');
    const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;document.body.append(canvas);
    const renderer=new THREE.WebGLRenderer({canvas,antialias:false,preserveDrawingBuffer:true});renderer.setSize(64,64);
    const scene=new THREE.Scene();scene.background=new THREE.Color(0,0,0);scene.fog=new THREE.Fog(0x000000,1000,2000);
    const atmo=createMapAtmosphere(THREE,{map:'zombie_theater',outdoor:false});
    const material=new THREE.MeshBasicMaterial({color:0x202820,side:THREE.DoubleSide});atmo.decorate(material);
    const cube=new THREE.Mesh(new THREE.BoxGeometry(32,32,32),material);cube.position.set(100,0,0);scene.add(cube);
    const camera=new THREE.PerspectiveCamera(65,1,.1,1000);camera.up.set(0,0,1);camera.lookAt(1,0,0);
    const gl=renderer.getContext(),pixel=new Uint8Array(4),sample=()=>{renderer.render(scene,camera);gl.readPixels(32,32,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);return [...pixel];};
    const dark=sample();atmo.setFlashlight([0,0,0],[1,0,0],true);const lit=sample();const error=gl.getError();
    renderer.dispose();cube.geometry.dispose();material.dispose();canvas.remove();return {dark,lit,error};
  })()`);
  log(JSON.stringify(result));
  if (result.error !== 0 || result.lit[1] <= result.dark[1] + 15) throw new Error('Baked-world flashlight shader failed compile or readback');
  const damage = await evaluate(`(async()=>{
    const {createDamageFeedback}=await import('/web/game/damage-feedback.mjs');
    const hud=document.createElement('div');document.body.append(hud);
    const feedback=createDamageFeedback(hud);feedback.hit({amount:30,health:70,maxHealth:100,angle:90});
    const result={shade:hud.querySelector('.cod-damage-pulse')?.getAnimations().length,bearing:hud.querySelector('.cod-damage-bearing')?.getAnimations().length,rotation:hud.querySelector('.cod-damage-bearing')?.style.transform};
    feedback.dispose();hud.remove();return result;
  })()`);
  log(JSON.stringify(damage));
  if (!damage.shade || !damage.bearing || damage.rotation !== 'rotate(90deg)') throw new Error('Damage feedback did not animate in browser');
}
