// Native private assets; loopback-only renderer QA. Does not contact Omerta
// or grant progression. Screenshots/temp belong on the caller's D: workspace.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:4189';
const server = spawn(process.execPath, ['server.mjs','--host','127.0.0.1','--port','4189'], { cwd: new URL('..',import.meta.url), windowsHide:true, env:{...process.env,PORT:'',ILLICIT_API_URL:origin}, stdio:'pipe' });
let browser, log=''; server.stdout.on('data',b=>log+=b);server.stderr.on('data',b=>log+=b);
try {
  for(let i=0;i<100;i++){try{if((await fetch(origin+'/api/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE});
  const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/api/health');
  await page.setContent('<body style="margin:0;background:#111d1b"><canvas></canvas><div id="label" style="position:absolute;left:24px;top:24px;color:#b7e4d6;font:18px sans-serif"></div></body>');
  await page.evaluate(async()=>{
    const THREE=await import('/web/vendor/three/three.module.js');
    const {createRigLibrary}=await import('/web/game/kino-adapter.mjs');
    const {VIEWMODEL_OFFSET}=await import('/web/game/kino-renderer.mjs');
    const renderer=new THREE.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true}); renderer.setSize(1280,720);
    const scene=new THREE.Scene();scene.background=new THREE.Color('#111d1b');
    const camera=new THREE.PerspectiveCamera(40,1280/720,.5,200);camera.up.set(0,0,1);camera.lookAt(1,0,0);
    scene.add(new THREE.HemisphereLight(0xf2ece2,0x3a342e,2.1));const light=new THREE.DirectionalLight(0xffffff,1.6);light.position.set(-2,3,6);scene.add(light);
    const mount=new THREE.Group();mount.position.set(...VIEWMODEL_OFFSET);scene.add(mount);
    window.qa={THREE,createRigLibrary,renderer,scene,camera,mount};
  });
  const map = JSON.parse(await readFile(new URL('../build/kino-map.json', import.meta.url)));
  const wallGuns = map.wallBuys.filter(b => !['frag_grenade_zm','claymore_zm','bowie_knife_zm'].includes(b.weapon));
  const weapons=[...new Set([...wallGuns.flatMap(b => [b.weapon, map.weapons[b.weapon].upgrade]),'commando_zm','commando_upgraded_zm','ray_gun_zm','thundergun_zm','crossbow_explosive_zm','claymore_zm','knife_ballistic_zm'])];
  for(const [gloves,tint] of [['c_usa_cia_mp_body_standard','#adb8aa'],['c_rus_spet_mp_body_standard','#6cf5c8'],['c_usa_cia_mp_body_camo','#ff70bb']]) {
    await page.evaluate(({gloves,tint})=>{qa.library=qa.createRigLibrary(qa.THREE,{gloves,accessoryColors:{gloves:{tint}}});},{gloves,tint});
    for(const id of weapons) {
      const result=await page.evaluate(async({id,gloves,tint})=>{
        const entry=await qa.library.load(id);qa.mount.clear();qa.mount.add(entry.rig.root);
        if(!entry.hands||entry.rig.root.userData.gloveStyle!==gloves||entry.rig.root.userData.gloveColor.tint!==tint)throw Error(id+' glove mismatch');
        const actions=[];
        for(const action of ['idle','fire','reload','ads_up','sprint','dtp_in']) {
          if(!entry.viewmodel.supports(action))continue;actions.push(action);entry.viewmodel.play(action);
          for(let frame=0;frame<8;frame++) {
            const sample=entry.viewmodel.update(.05);entry.rig.applyPose(sample.pose);qa.renderer.render(qa.scene,qa.camera);
            entry.rig.root.traverse(mesh=>{
              if(!mesh.isSkinnedMesh||!mesh.visible)return;mesh.skeleton.update();
              const v=new qa.THREE.Vector3();for(let i=0;i<mesh.geometry.attributes.position.count;i+=37){mesh.getVertexPosition(i,v);if(![v.x,v.y,v.z].every(Number.isFinite)||v.length()>2000)throw Error(id+' corrupt skinned vertex');}
            });
          }
        }
        entry.viewmodel.play('idle');entry.rig.applyPose(entry.viewmodel.update(.01).pose);qa.renderer.render(qa.scene,qa.camera);
        document.querySelector('#label').textContent=id+' · '+gloves+' · '+tint;
        return {id,gloves,tint,actions,drawCalls:qa.renderer.info.render.calls};
      },{id,gloves,tint});
      console.log(JSON.stringify(result));
      if(process.env.WEAPON_SCREENSHOT_DIR&&['m14_zm','commando_zm','mp40_zm','ray_gun_zm'].includes(id)) await page.screenshot({path:process.env.WEAPON_SCREENSHOT_DIR+'/'+id+'-'+gloves+'.png'});
    }
    await page.evaluate(async()=>{qa.mount.clear();await qa.library.dispose();});
  }
  if(errors.length)throw Error(errors.join('\n'));
  console.log(`PASS: ${weapons.length * 3} native weapon/glove combinations, sampled action poses, zero browser errors. Visual deformation still requires screenshot review.`);
}catch(error){console.error(log);throw error;}finally{await browser?.close();server.kill();}
