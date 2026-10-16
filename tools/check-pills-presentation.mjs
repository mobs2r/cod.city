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
 assert.deepEqual(errors,[]);console.log(JSON.stringify({status:'pills-presentation-verified',...result,output}));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
