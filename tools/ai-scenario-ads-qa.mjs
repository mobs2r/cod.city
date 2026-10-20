// Private local visual check. Screenshots remain under build/screenshots/.
export default async function ({evaluate,screenshot,log}) {
  await evaluate(`(async()=>{
    document.body.insertAdjacentHTML('beforeend','<canvas id="ads-qa" style="position:fixed;inset:0;z-index:99999;width:1280px;height:720px"></canvas>');
    const THREE=await import('/web/vendor/three/three.module.js');
    const {createRigLibrary}=await import('/web/game/kino-adapter.mjs');
    const {VIEWMODEL_OFFSET}=await import('/web/game/kino-renderer.mjs');
    const renderer=new THREE.WebGLRenderer({canvas:document.querySelector('#ads-qa'),antialias:true,preserveDrawingBuffer:true});renderer.setSize(1280,720);
    const scene=new THREE.Scene();scene.background=new THREE.Color('#1d2523');
    scene.add(new THREE.HemisphereLight(0xffffff,0x56635b,3));const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(-5,4,8);scene.add(light);
    const camera=new THREE.PerspectiveCamera(65,1280/720,.5,500);camera.up.set(0,0,1);camera.position.set(0,0,0);camera.lookAt(1,0,0);
    const mount=new THREE.Group();mount.position.set(...VIEWMODEL_OFFSET);scene.add(mount);
    window.adsQa={THREE,renderer,scene,camera,mount,library:createRigLibrary(THREE,{model:'c_usa_cia_mp_body_camo',gloves:'outfit'})};
    return true;
  })()`);
  for (const id of ['m1911_zm','m14_zm','ak74u_zm','mp5k_zm','galil_zm']) {
    for (const ads of [false,true]) {
      const result=await evaluate(`(async()=>{const id=${JSON.stringify(id)},ads=${ads};const q=adsQa,e=await q.library.load(id);q.mount.clear();q.mount.add(e.rig.root);e.viewmodel.ads=ads;e.viewmodel.adsBlend=Number(ads);e.viewmodel.resting();e.viewmodel.update(.01);q.camera.fov=ads?65:72;q.camera.updateProjectionMatrix();q.mount.updateMatrixWorld(true);const weapon=new q.THREE.Box3();for(const mesh of e.rig.meshes){mesh.geometry.computeBoundingBox();weapon.expandByPoint(mesh.geometry.boundingBox.min.clone().applyMatrix4(mesh.matrixWorld));weapon.expandByPoint(mesh.geometry.boundingBox.max.clone().applyMatrix4(mesh.matrixWorld));}const grip=q.mount.getObjectByName('cod-city-fallback-grip');q.renderer.render(q.scene,q.camera);return {id,ads,draws:q.renderer.info.render.calls,nativeHands:e.hands.nativeHands,weaponBounds:[weapon.min.toArray(),weapon.max.toArray()],gripPosition:grip?.getWorldPosition(new q.THREE.Vector3()).toArray(),sight:e.hands.sightMeasurement};})()`);
      log(JSON.stringify(result));await screenshot(`${id}-${ads?'ads':'hip'}`);
    }
  }
  for(const part of ['uniform','gloves','skin','none']){
    log(await evaluate(`(async()=>{const q=adsQa,e=await q.library.load('mp5k_zm');q.mount.clear();q.mount.add(e.rig.root);e.viewmodel.ads=true;e.viewmodel.adsBlend=1;e.viewmodel.resting();e.viewmodel.update(.01);for(const m of e.hands.meshes)m.visible=${JSON.stringify(part)}==='none'?false:m.userData.viewmodelPart===${JSON.stringify(part)};q.renderer.render(q.scene,q.camera);return e.hands.meshes.map(m=>({part:m.userData.viewmodelPart,count:m.geometry.attributes.position.count,visible:m.visible}));})()`));
    await screenshot(`mp5k-isolate-${part}`);
  }
  await evaluate(`adsQa.library.dispose()`);
}
