// Isolated loopback fixture: never opens the user's tab or spends real COiNS.
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,join,extname,basename} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {projectPreviewHead,PREVIEW_HEADS} from '../runtime/preview-heads.mjs';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=resolve(new URL('..',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'));
const native=process.env.CODCITY_NATIVE_ASSETS||'D:/cod-city/.runtime/customization',nativeBuild=process.env.CODCITY_NATIVE_BUILD||'D:/cod-city-repo/build';
const output=join(root,'.runtime','qa','pills');await mkdir(output,{recursive:true});
const headFiles=new Map(),heads=[];
for(const id of PREVIEW_HEADS){const projection=projectPreviewHead(JSON.parse(await readFile(join(nativeBuild,'kino-director-actors',id+'.json'),'utf8')),await readFile(join(nativeBuild,'kino-director-actors',id+'.bin')));heads.push(projection.entry);for(const [route,file]of projection.files)headFiles.set(route,file);}
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');let path;
 if(url.pathname==='/'){
 res.setHeader('Content-Type','text/html');res.end('<!doctype html><link rel="stylesheet" href="/web/styles.css"><link rel="stylesheet" href="/web/city.css"><link rel="stylesheet" href="/web/brand.css"><link rel="stylesheet" href="/web/cod-menu.css"><link rel="stylesheet" href="/web/playercard-polish.css"><style>body{margin:0;background:#102019;color:white}canvas{display:block}#menu{height:100vh}</style><div id="menu"></div><canvas id="view"></canvas>');return;}
 if(['/api/customization/catalog','/api/backpack-preview/catalog'].includes(url.pathname)){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({...JSON.parse(await readFile(join(native,'catalog.json'),'utf8')),heads}));return;}
 if(url.pathname==='/api/backpack-preview/file')url.pathname=url.searchParams.get('route');
 if(headFiles.has(url.pathname)){const file=headFiles.get(url.pathname);res.setHeader('Content-Type',file.type);res.end(file.body);return;}
 if(/^\/api\/customization\/files\/[a-z0-9_-]+$/i.test(url.pathname)){
 const id=basename(url.pathname);for(const ext of ['.json','.bin','.png']){try{const bytes=await readFile(join(native,id+ext));res.setHeader('Content-Type',ext==='.json'?'application/json':ext==='.png'?'image/png':'application/octet-stream');res.end(bytes);return;}catch{}}throw Error('Missing native fixture');}
 else if(['/build/mp-player-motion.json','/build/mp-player-motion.bin'].includes(url.pathname))path=join(nativeBuild,basename(url.pathname));
 else if(/^\/build\/kino-director-actors\/[a-z0-9_]+\.(json|bin)$/.test(url.pathname))path=join(nativeBuild,'kino-director-actors',basename(url.pathname));
 else{path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'\\')&&!path.startsWith(root+'/'))throw Error('Path outside fixture');}
 res.setHeader('Content-Type',({'.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.bin':'application/octet-stream'}[extname(path)]||'application/octet-stream'));res.end(await readFile(path));
 }catch(error){res.writeHead(404);res.end(error.message);}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/THREE.WebGLProgram|Shader Error|VALIDATE_STATUS/.test(m.text()))errors.push(m.text());});
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 if(process.argv.includes('--editor-only')){
  await page.evaluate(async()=>{document.querySelector('#view').hidden=true;const{mountCustomizationMenu}=await import('/web/customization-menu.mjs');window.operatorEditorStorage={saved:JSON.stringify({hood:false,accessories:{helmet:true},head:'c_rus_spet_mp_body_standard'}),getItem(){return this.saved;},setItem(key,value){if(key==='cod.city.customization.v1')this.saved=value;}};window.closeOperatorEditor=mountCustomizationMenu(document.querySelector('#menu'),operatorEditorStorage,()=>{});});
  await page.waitForFunction(()=>document.querySelector('#appearance-preview')?.dataset.previewPhase==='player-idle');assert.equal(await page.locator('#custom-player,#player-hood').count(),0);assert.equal(await page.locator('#player-eye-controls').isVisible(),false);
  await page.locator('#player-head').selectOption('c_ger_zombie_head3');await page.locator('#player-eye-color').fill('#ad67ff');
  const saved=await page.evaluate(()=>JSON.parse(operatorEditorStorage.saved));assert.equal(saved.hood,true);assert.equal(saved.accessories.helmet,false);assert.equal(saved.zombieEyeColor,'#ad67ff');assert.ok(await page.locator('#player-eye-controls').isVisible());
  await page.waitForFunction(()=>document.querySelector('#appearance-preview').dataset.previewHead==='c_ger_zombie_head3'&&document.querySelector('#appearance-preview').dataset.previewPhase==='player-idle');await page.screenshot({path:join(output,'hooded-editor-glow-picker.png')});await page.evaluate(()=>closeOperatorEditor());assert.deepEqual(errors,[]);console.log(JSON.stringify({status:'forced-hood-editor-and-glow-settings-verified',output}));
 }else{
 await page.evaluate(async()=>{const {PILLS}=await import('/web/game/zombie-pills.mjs'),{renderCodMenu}=await import('/web/cod-menu.mjs');renderCodMenu(document.querySelector('#menu'),{mode:{id:'zombies',title:'ZOMBiES',tone:'mint'},screen:'pills',overlay:null,map:{id:'zombie_theater',name:'Kino der Toten'},launch:{status:'Ready',label:'Play'},playlist:{id:'zombies',name:'Zombies'},mm:{countdown:null,elapsed:0,players:[]},version:'0.1.0',profile:{name:'Fixture player',level:40,xp:10000},pills:{data:{balance:12345,slots:['mint-condition','quick-fix',null,null,null],catalog:PILLS.map(p=>({...p,quantity:3}))}}},{back:()=>{}});});
 for(const [width,height] of [[1280,720],[390,844]]){await page.setViewportSize({width,height});assert.equal(await page.locator('[data-pill-slot]').count(),5);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:join(output,`shop-${width}.png`)});}
 await page.setViewportSize({width:1280,height:720});
 await page.evaluate(async()=>{const {renderCodMenu}=await import('/web/cod-menu.mjs');renderCodMenu(document.querySelector('#menu'),{mode:{id:'zombies',title:'ZOMBiES',tone:'mint'},screen:'main',overlay:null,map:{id:'zombie_theater',name:'Kino der Toten'},launch:{status:'Ready',label:'Play'},playlist:{id:'zombies',name:'Zombies'},mm:{countdown:null,elapsed:0,players:[]},version:'0.1.0',profile:{name:'Fixture player',level:40,xp:10000},pills:{data:{pills_popped:27}}},{back:()=>{}});});
 assert.match(await page.locator('.cod-info').innerText(),/PiLLS POPPED: 27/);assert.doesNotMatch(await page.locator('#menu').innerText(),/Pill-assisted/);await page.screenshot({path:join(output,'zombies-menu-pills-popped.png')});
 const result=await page.evaluate(async()=>{
  document.querySelector('#menu').hidden=true;const THREE=await import('/web/vendor/three/three.module.js'),{attachViewmodelHands}=await import('/web/game/viewmodel-hands.mjs');
  const catalog=await fetch('/api/customization/catalog').then(r=>r.json()),entry=catalog.weapons.find(w=>w.id==='m1911_zm');
  const rig={root:new THREE.Group()},hands=await attachViewmodelHands({THREE,catalog,entry,appearance:{},rig,get:async route=>new Uint8Array(await fetch(route).then(r=>r.arrayBuffer()))});
  if(!hands?.palm)throw Error('Original palm was not built');const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,1280/720,.5,200);camera.up.set(0,0,1);camera.lookAt(1,0,0);scene.add(new THREE.HemisphereLight(0xffffff,0x394737,3));const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(2,4,9);scene.add(light);
  hands.palm.update(.5,'#9ce9c7');scene.add(hands.palm.root);const renderer=new THREE.WebGLRenderer({canvas:document.querySelector('#view'),preserveDrawingBuffer:true});renderer.setSize(1280,720);renderer.render(scene,camera);
  window.pillQA={renderer,hands,scene,camera};return {meshes:hands.palm.root.children.length,triangles:renderer.info.render.triangles};
 });
 assert.ok(result.meshes>1&&result.triangles>200);await page.screenshot({path:join(output,'native-open-palm.png')});
 await page.evaluate(()=>{pillQA.hands.palm.update(1,'#9ce9c7');pillQA.renderer.render(pillQA.scene,pillQA.camera);});await page.screenshot({path:join(output,'native-palm-swallow.png')});
 const bottles=await page.evaluate(async()=>{
  const THREE=await import('/web/vendor/three/three.module.js'),{createRigLibrary}=await import('/web/game/kino-adapter.mjs'),{createPerkBottleView,PERK_BOTTLES}=await import('/web/game/perk-bottle-view.mjs');
  const library=createRigLibrary(THREE,{}),sounds=[];
  const view=createPerkBottleView({library,sound:alias=>sounds.push(alias)});await Promise.all(PERK_BOTTLES.map(id=>view.warm(id)));
  if(!PERK_BOTTLES.every(id=>view.ready(id)))throw Error('An original soda bottle or its hand animation failed to load.');
  const scene=new THREE.Scene(),mount=new THREE.Group();mount.position.set(10,-3.4,-3.9);scene.add(mount);scene.add(new THREE.HemisphereLight(0xffffff,0x334433,3));const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(2,4,9);scene.add(light);
  window.sodaQA={library,view,sounds,mount,scene,render(id,elapsed){const rig=view.step({weapon:id,duration:2.8,elapsed});mount.clear();if(rig)mount.add(rig.rig.root);pillQA.renderer.render(scene,pillQA.camera);return {id,elapsed,triangles:pillQA.renderer.info.render.triangles,hands:rig.hands.meshes.length};}};
  return PERK_BOTTLES;
 });
 for(const id of bottles){for(const elapsed of [.65,1.35,2.55]){const frame=await page.evaluate(({id,elapsed})=>sodaQA.render(id,elapsed),{id,elapsed});assert.ok(frame.triangles>100&&frame.hands>0);await page.screenshot({path:join(output,`${id}-${elapsed}.png`)});}await page.evaluate(()=>sodaQA.view.step(null));}
 const cues=await page.evaluate(()=>sodaQA.sounds);assert.equal(cues.filter(c=>c==='evt_perk_bottle_open').length,4);assert.equal(cues.filter(c=>c==='evt_perk_swallow').length,4);
 const cloth=await page.evaluate(async()=>{
  const THREE=await import('/web/vendor/three/three.module.js'),{mountPlayerPreview}=await import('/web/player-preview.mjs'),{mountLoadoutCape}=await import('/web/loadout-cape.mjs');
  const catalog=await fetch('/api/customization/catalog').then(r=>r.json()),scene=new THREE.Scene();scene.background=new THREE.Color('#13231b');scene.add(new THREE.HemisphereLight(0xffffff,0x405040,3));const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(-70,-50,100);scene.add(light);
  const status=document.createElement('span'),entry=catalog.players.find(p=>p.id==='c_usa_cia_mp_body_camo'),weapon=catalog.weapons.find(w=>w.id==='aug_acog_mk_upgraded_zm');
  const rig=await mountPlayerPreview(document.querySelector('#view'),entry,status,()=>true,{}, {hideBackpack:true,weapon,worldScene:scene});
  const cape=mountLoadoutCape(THREE,rig,'developer-spectrum'),camera=new THREE.PerspectiveCamera(35,1280/720,.1,1000);camera.up.set(0,0,1);camera.position.set(-10,-120,52);camera.lookAt(-2,0,36);
  const start=performance.now();for(let i=0;i<180;i++){rig.update(i/60);cape.update(i/60);}const ms=(performance.now()-start)/180;
  pillQA.renderer.render(scene,camera);window.capeQA={rig,cape,camera,scene,render(x,y){camera.position.set(x,y,52);camera.lookAt(-2,0,36);pillQA.renderer.render(scene,camera);}};
  return {removed:rig.backpackTrianglesRemoved,weaponReady:rig.weaponReady,msPerClothFrame:ms};
 });
 assert.ok(cloth.removed>200&&cloth.weaponReady);await page.screenshot({path:join(output,'cia-cape-side.png')});
 await page.evaluate(()=>capeQA.render(-110,-65));await page.screenshot({path:join(output,'cia-cape-back.png')});
 const masterkey=await page.evaluate(async()=>{const entry=await sodaQA.library.load('mk_aug_upgraded_zm');return {hands:entry.hands.meshes.length,clips:entry.motion.pack.clips.length};});assert.ok(masterkey.hands>0&&masterkey.clips>3);
 const customization=await page.evaluate(async()=>{
  const THREE=await import('/web/vendor/three/three.module.js'),{mountPlayerPreview}=await import('/web/player-preview.mjs'),{loadCustomizationCatalog}=await import('/web/customization-preview.mjs'),{createEditorAssetFetch}=await import('/web/editor-assets.mjs');
  const catalog=await loadCustomizationCatalog(),fetchImpl=createEditorAssetFetch(),scene=new THREE.Scene();scene.background=new THREE.Color('#13231b');scene.add(new THREE.HemisphereLight(0xffffff,0x405040,3));const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(80,-60,100);scene.add(light);
  const camera=new THREE.PerspectiveCamera(35,1280/720,.1,1000);camera.up.set(0,0,1);camera.position.set(85,-75,63);camera.lookAt(0,0,49);
  const entry=catalog.players.find(p=>p.id==='c_usa_cia_mp_body_camo'),status=document.createElement('span'),appearance={tint:'#7e2735',hood:false,accessoryColors:{pants:{tint:'#274a77'},boots:{tint:'#202228'}}};
  window.operatorQA={THREE,catalog,fetchImpl,scene,camera,entry,status,appearance,rig:null,async show(head=null,firstPerson=false){this.rig?.dispose();this.rig=await mountPlayerPreview(document.querySelector('#view'),entry,status,()=>true,appearance,{head,firstPerson,hideBackpack:true,worldScene:scene,fetchImpl});this.rig.update(1);pillQA.renderer.render(scene,camera);return {parts:this.rig.parts,hood:this.rig.hasHood};}};
  return operatorQA.show();
 });
 assert.ok(customization.hood&&customization.parts.includes('pants')&&customization.parts.includes('boots')&&!customization.parts.includes('gear'));await page.screenshot({path:join(output,'cia-separated-colors-forced-hood.png')});
 for(const head of ['outfit','c_rus_spet_mp_body_standard',...PREVIEW_HEADS]){
  const visible=await page.evaluate(async id=>{await operatorQA.show([...operatorQA.catalog.players,...operatorQA.catalog.heads].find(h=>h.id===id));operatorQA.rig.root.updateMatrixWorld(true);const face=operatorQA.rig.root.children.find(m=>m.userData.operatorPart==='skin'),center=new operatorQA.THREE.Box3().setFromObject(face).getCenter(new operatorQA.THREE.Vector3());operatorQA.camera.up.set(0,0,1);operatorQA.camera.position.copy(center).add(new operatorQA.THREE.Vector3(33,-16,1));operatorQA.camera.lookAt(center);operatorQA.camera.fov=32;operatorQA.camera.updateProjectionMatrix();pillQA.renderer.render(operatorQA.scene,operatorQA.camera);return {parts:operatorQA.rig.parts,hood:operatorQA.rig.root.children.filter(m=>m.isMesh&&m.visible).length};},head);
  assert.ok(visible.parts.includes('hood')&&!visible.parts.includes('helmet'));await page.screenshot({path:join(output,'hooded-head-'+head+'.png')});
 }
 const glow=await page.evaluate(()=>{operatorQA.rig.setAppearance({...operatorQA.appearance,zombieEyeColor:'#ff518a'});pillQA.renderer.render(operatorQA.scene,operatorQA.camera);return operatorQA.rig.root.children.filter(m=>m.isMesh&&m.material.userData.setZombieEyeColor).map(m=>m.material.emissive.getHexString());});assert.deepEqual(glow,['ff518a']);await page.screenshot({path:join(output,'hooded-zombie-selected-glow.png')});
 await page.evaluate(()=>{operatorQA.camera.position.set(85,-75,63);operatorQA.camera.lookAt(0,0,49);operatorQA.camera.fov=35;operatorQA.camera.updateProjectionMatrix();});
 const local=await page.evaluate(async()=>{const result=await operatorQA.show(null,true);operatorQA.rig.root.position.x=-4;operatorQA.camera.fov=60;operatorQA.camera.near=4;operatorQA.camera.updateProjectionMatrix();operatorQA.camera.position.set(0,0,60);operatorQA.camera.lookAt(6,0,0);pillQA.renderer.render(operatorQA.scene,operatorQA.camera);return result;});assert.ok(!local.parts.includes('skin')&&!local.parts.includes('hood'));await page.screenshot({path:join(output,'first-person-body-look-down.png')});
 await page.evaluate(async()=>{operatorQA.rig.dispose();document.querySelector('#view').hidden=true;const host=document.createElement('div');host.id='thumbnail-qa';host.style='display:grid;grid-template-columns:repeat(3,1fr);gap:15px;padding:30px';host.innerHTML=['whiteout','red','yukon','city-mint-condition','city-gilded','digital'].map(f=>`<article style="background:#10251d;border:1px solid #8bbfaa;padding:12px"><canvas style="width:100%;height:160px" data-weapon-thumbnail data-weapon="galil" data-finish="${f}"></canvas><b>${f}</b></article>`).join('');document.body.append(host);const {mountWeaponThumbnails}=await import('/web/weapon-thumbnails.mjs');window.stopThumbnails=mountWeaponThumbnails(host,{catalog:operatorQA.catalog,fetchImpl:operatorQA.fetchImpl});});
 await page.evaluate(()=>{document.querySelector('#view').style.display='none';document.querySelector('#thumbnail-qa').scrollIntoView();});
 await page.waitForFunction(()=>document.querySelectorAll('#thumbnail-qa canvas[data-ready="true"]').length===6,{},{timeout:30000}).catch(async error=>{console.log(await page.locator('#thumbnail-qa canvas').evaluateAll(nodes=>nodes.map(n=>({finish:n.dataset.finish,ready:n.dataset.ready,error:n.dataset.error}))));throw error;});await page.screenshot({path:join(output,'gun-camo-thumbnails.png')});
 await page.evaluate(async()=>{window.stopThumbnails();document.querySelector('#thumbnail-qa').remove();document.querySelector('#view').style.display='block';document.querySelector('#view').hidden=false;const THREE=operatorQA.THREE,scene=new THREE.Scene();scene.background=new THREE.Color('#13231b');scene.add(new THREE.HemisphereLight(0xffffff,0x405040,3));const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(60,-70,100);scene.add(light);const {createOperatorBodies}=await import('/web/game/operator-bodies.mjs');const bodies=await createOperatorBodies({THREE,scene,onError:error=>{throw error;}}),local={pos:[0,0,-1000],vel:[0,0,0],yaw:0,out:true},remote={id:'buddy',pos:[0,0,0],vel:[0,0,0],yaw:0,perks:['specialty_armorvest','specialty_fastreload','specialty_rof','specialty_quickrevive'],appearance:operatorQA.appearance};bodies.step(0,local,[remote]);window.beltQA={scene,bodies,local,remote};});
 await page.waitForFunction(()=>beltQA.bodies.ready('buddy'));
 await page.evaluate(()=>beltQA.bodies.step(1/60,beltQA.local,[beltQA.remote]));
 await page.waitForFunction(()=>beltQA.scene.getObjectByName('cod-city-operator:buddy')?.getObjectByName('perk-belt')?.children.length===4);
 await page.evaluate(()=>{operatorQA.camera.position.set(65,-50,48);operatorQA.camera.lookAt(0,0,40);operatorQA.camera.fov=32;operatorQA.camera.updateProjectionMatrix();pillQA.renderer.render(beltQA.scene,operatorQA.camera);});await page.screenshot({path:join(output,'teammate-perk-belt.png')});
 const cleared=await page.evaluate(()=>{beltQA.remote.perks=[];beltQA.bodies.step(1/60,beltQA.local,[beltQA.remote]);return beltQA.scene.getObjectByName('cod-city-operator:buddy').getObjectByName('perk-belt').children.length;});assert.equal(cleared,0);await page.evaluate(()=>beltQA.bodies.dispose());
 const eyes=await page.evaluate(async()=>{
  const THREE=operatorQA.THREE,{loadDirectorActors}=await import('/web/game/director-actors.mjs'),scene=new THREE.Scene();scene.background=new THREE.Color('#08120e');scene.add(new THREE.HemisphereLight(0xffffff,0x1b2820,.5));
  const actors=await loadDirectorActors({THREE,scene,makeTexture:image=>{const t=new THREE.DataTexture(image.rgba,image.width,image.height);t.colorSpace=THREE.SRGBColorSpace;t.needsUpdate=true;return t;},materialPresentation:()=>({})});
  const head=await actors.spawn({model:'c_ger_honorguard_body1_zt',attachments:['c_ger_zombie_head1'],origin:[0,-10,0]}),quad=await actors.spawn({model:'c_zom_quad_body',attachments:['c_zom_quad_head'],origin:[0,10,0]});
  const green=head._parts().flatMap(p=>p.meshes).filter(m=>m.material.customProgramCacheKey()==='cod-city-zombie-eyes-v2').length,quadGlows=quad._parts().reduce((n,p)=>n+p.eyeGlows.length,0),focus=head.boneWorld('j_head');
  operatorQA.camera.position.set(focus[0]+100,0,focus[2]);operatorQA.camera.lookAt(focus[0],0,focus[2]-12);operatorQA.camera.fov=30;operatorQA.camera.updateProjectionMatrix();pillQA.renderer.render(scene,operatorQA.camera);
  return {green,quadGlows,triangles:pillQA.renderer.info.render.triangles};
 });assert.ok(eyes.green>0&&eyes.quadGlows===2&&eyes.triangles>100);await page.screenshot({path:join(output,'mint-zombie-eyes.png')});
 assert.deepEqual(errors,[]);console.log(JSON.stringify({status:'operator-soda-cape-camos-belt-eyes-verified',...result,...cloth,masterkey,customization,eyes,output}));
 }
}finally{await browser?.close();await new Promise(r=>server.close(r));}
