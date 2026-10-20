// Isolated visual check: the local gameplay rig stays legs-only while the
// selected full-body operator and a collision-aware third-person camera are
// active for a real Mesh2Motion emote. No sign-in or match simulation needed.
export default async function ({ evaluate, screenshot, sleep, log }) {
  await evaluate(`(async()=>{
    document.body.insertAdjacentHTML('beforeend','<canvas id="emote-qa" style="position:fixed;inset:0;z-index:99999;width:1280px;height:720px"></canvas>');
    const THREE=await import('/web/vendor/three/three.module.js');
    const {createOperatorBodies}=await import('/web/game/operator-bodies.mjs');
    const canvas=document.querySelector('#emote-qa'),renderer=new THREE.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});renderer.setSize(1280,720);
    const scene=new THREE.Scene();scene.background=new THREE.Color('#20342d');scene.add(new THREE.HemisphereLight(0xffffff,0x52675e,2.7));
    const key=new THREE.DirectionalLight(0xffffff,2.1);key.position.set(90,-80,160);scene.add(key);
    const floor=new THREE.Mesh(new THREE.PlaneGeometry(400,400),new THREE.MeshLambertMaterial({color:0x2e4b3e}));scene.add(floor);
    const camera=new THREE.PerspectiveCamera(46,1280/720,1,1000);camera.up.set(0,0,1);
    const operator=await createOperatorBodies({THREE,scene,canvas,appearance:{model:'c_usa_cia_mp_body_camo'},groundTrace:()=>({fraction:1,startSolid:false})});
    window.emoteQa={THREE,scene,camera,renderer,operator};return true;
  })()`);
  for(let i=0;i<60 && !(await evaluate(`emoteQa.operator.ready('local-emote')`));i++) await sleep(250);
  const ready=await evaluate(`emoteQa.operator.ready('local-emote')`);
  if(!ready)throw Error('Full-body emote rig did not load');
  const state={position:[0,0,0],velocity:[0,0,0],yaw:0,viewForward:[1,0,0],perks:[],out:false,dead:false,ads:false,firing:false};
  log('emote played',await evaluate(`emoteQa.operator.playEmote('dance-simple')`));
  for(let i=0;i<30;i++){
    await evaluate(`(()=>{const q=emoteQa;q.operator.step(1/60,${JSON.stringify(state)});const full=q.scene.getObjectByName('cod-city-operator:local-emote'),pose=full?.userData.emoteCamera;if(pose){q.camera.position.fromArray(pose.position);q.camera.lookAt(...pose.target);}q.renderer.render(q.scene,q.camera);return true;})()`);
    await sleep(16);
  }
  log('rig state',await evaluate(`(()=>{const s=emoteQa.scene,full=s.getObjectByName('cod-city-operator:local-emote'),legs=s.getObjectByName('cod-city-operator:local');return {full:full?.visible,legs:legs?.visible,emote:full?.userData.emote,camera:full?.userData.emoteCamera};})()`));
  await screenshot('third-person-emote');
  await evaluate(`emoteQa.operator.dispose()`);
}
