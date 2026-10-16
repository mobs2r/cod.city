// Isolated loopback fixture: never opens the user's tab or spends real COiNS.
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,join,extname,basename} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=resolve(new URL('..',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'));
const native=process.env.CODCITY_NATIVE_ASSETS||'D:/cod-city/.runtime/customization',nativeBuild=process.env.CODCITY_NATIVE_BUILD||'D:/cod-city-repo/build';
const output=join(root,'.runtime','qa','pills');await mkdir(output,{recursive:true});
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');let path;
 if(url.pathname==='/'){
 res.setHeader('Content-Type','text/html');res.end('<!doctype html><link rel="stylesheet" href="/web/styles.css"><link rel="stylesheet" href="/web/brand.css"><link rel="stylesheet" href="/web/cod-menu.css"><style>body{margin:0;background:#102019;color:white}canvas{display:block}#menu{height:100vh}</style><div id="menu"></div><canvas id="view"></canvas>');return;}
 if(url.pathname==='/api/customization/catalog')path=join(native,'catalog.json');
 else if(/^\/api\/customization\/files\/[a-z0-9_-]+$/i.test(url.pathname)){
 const id=basename(url.pathname);for(const ext of ['.json','.bin','.png']){try{const bytes=await readFile(join(native,id+ext));res.setHeader('Content-Type',ext==='.json'?'application/json':ext==='.png'?'image/png':'application/octet-stream');res.end(bytes);return;}catch{}}throw Error('Missing native fixture');}
 else if(['/build/mp-player-motion.json','/build/mp-player-motion.bin'].includes(url.pathname))path=join(nativeBuild,basename(url.pathname));
 else{path=resolve(root,'.'+url.pathname);if(!path.startsWith(root+'\\')&&!path.startsWith(root+'/'))throw Error('Path outside fixture');}
 res.setHeader('Content-Type',({'.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.bin':'application/octet-stream'}[extname(path)]||'application/octet-stream'));res.end(await readFile(path));
 }catch(error){res.writeHead(404);res.end(error.message);}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.evaluate(async()=>{const {PILLS}=await import('/web/game/zombie-pills.mjs'),{renderCodMenu}=await import('/web/cod-menu.mjs');renderCodMenu(document.querySelector('#menu'),{mode:{id:'zombies',title:'ZOMBiES',tone:'mint'},screen:'pills',overlay:null,map:{id:'zombie_theater',name:'Kino der Toten'},launch:{status:'Ready',label:'Play'},playlist:{id:'zombies',name:'Zombies'},mm:{countdown:null,elapsed:0,players:[]},version:'0.1.0',profile:{name:'Fixture player',level:40,xp:10000},pills:{data:{balance:12345,slots:['mint-condition','quick-fix',null,null,null],catalog:PILLS.map(p=>({...p,quantity:3}))}}},{back:()=>{}});});
 for(const [width,height] of [[1280,720],[390,844]]){await page.setViewportSize({width,height});assert.equal(await page.locator('[data-pill-slot]').count(),5);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:join(output,`shop-${width}.png`)});}
 await page.setViewportSize({width:1280,height:720});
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
 assert.deepEqual(errors,[]);console.log(JSON.stringify({status:'pills-soda-cape-presentation-verified',...result,...cloth,masterkey,output}));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
