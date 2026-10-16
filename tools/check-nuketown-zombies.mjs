// Isolated loopback QA. Uses an existing private playable pack; no account,
// inventory/economy mutation, upload, or user browser interaction.
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {readFile,mkdir} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,resolve,extname} from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url)),assets=process.env.CODCITY_TEST_ASSETS;
if(!assets)throw Error('Set CODCITY_TEST_ASSETS to the prepared private runtime');
const folder=join(assets,'playable-pack'),pack=JSON.parse(await readFile(join(folder,'cod-city-pack.json'))),files=new Map(pack.files.map(f=>[f.route,f]));
const out=join(root,'.runtime/qa/nuketown-remix');await mkdir(out,{recursive:true});
const types={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.wasm':'application/wasm'};
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost'),route=url.pathname;
 if(route==='/qa'){res.setHeader('Content-Type','text/html');res.end('<html><head><link rel="stylesheet" href="/web/game/kino-hud.css"></head><body style="margin:0;background:#102017"><main style="position:relative;width:1280px;height:720px"><canvas style="width:100%;height:100%"></canvas></main></body></html>');return;}
 const entry=files.get(route);let path=entry?join(folder,entry.path):resolve(root,'.'+route);
 if(!entry&&!path.startsWith(root)){res.writeHead(404).end();return;}
 const range=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range??'');
 if(range&&entry){res.writeHead(206,{'Content-Type':entry.type,'Content-Range':`bytes ${range[1]}-${range[2]}/${entry.bytes}`});createReadStream(path,{start:Number(range[1]),end:Number(range[2])}).pipe(res);return;}
 const bytes=await readFile(path);res.writeHead(200,{'Content-Type':entry?.type??types[extname(path)]??'application/octet-stream'});res.end(bytes);
 }catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try{
 const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400)console.log('unavailable:',new URL(r.url()).pathname);});page.on('console',m=>{if(m.type()==='error')console.log('browser:',m.text());});
 await page.goto(`http://127.0.0.1:${server.address().port}/qa`);
 const result=await page.evaluate(async()=>{
  const {createNuketownZombiesAdapter}=await import('/web/game/nuketown-zombies-adapter.mjs'),{FPSController}=await import('/web/game/fps-controller.mjs');
  const adapter=createNuketownZombiesAdapter(),config={mode:'zombies',mapId:'zm_nuketown',source:'SC7E52',players:1,player:{name:'QA',appearance:{}}};
  const initial=await adapter.initialize(config,null,{canvas:document.querySelector('canvas'),preview:true,test:{unlimitedPoints:true}});
  adapter.setCaptured?.(true);
  const controller=new FPSController({...initial.controllerSettings,movement:adapter.movement});window.qa={adapter,controller};
  for(let i=0;i<600;i++){const cmd={active:true,moveX:0,moveY:0,pressed:{}};const frame=controller.advance(cmd,1/60);adapter.step(cmd,1/60,null,frame);if(i%30===0){adapter.render(frame);await new Promise(r=>setTimeout(r,10));}}
  const debug=window.__codCityAsylum;debug.ai().debugPause(true);const buy=debug.buyPerk('specialty_armorvest');if(!buy?.bought)throw Error('Original Juggernog drink could not start');
  for(let i=0;i<240;i++){const cmd={active:true,moveX:0,moveY:0,pressed:{}},frame=controller.advance(cmd,1/60);adapter.step(cmd,1/60,null,frame);if(i%30===0){adapter.render(frame);await new Promise(r=>setTimeout(r,10));}}
  if(debug.state().maxHealth!==160||!debug.state().perks.includes('specialty_armorvest'))throw Error('Confirmed native drink did not grant Juggernog');
  if(!debug.equip('m14_zm'))throw Error('Decoded M14 remained blocked');
  for(let i=0;i<80;i++){const cmd={active:true,moveX:0,moveY:0,pressed:{}},frame=controller.advance(cmd,1/60);adapter.step(cmd,1/60,null,frame);if(i%20===0){adapter.render(frame);await new Promise(r=>setTimeout(r,10));}}
  for(let i=0;i<20;i++){const cmd={active:true,fire:true,moveX:0,moveY:0,pressed:{fire:i===0}},frame=controller.advance(cmd,1/60);adapter.step(cmd,1/60,null,frame);adapter.render(frame);await new Promise(r=>setTimeout(r,5));}
  const state=debug.state();if(state.weapon.shots<1)throw Error('M14 did not fire through the real inventory');return {report:adapter.report,round:state.round,alive:state.ai?.alive,player:state.player.position,health:state.health,perks:state.perks,weapon:state.weapon.weapon,shots:state.weapon.shots,phase:state.ai?.phase,points:state.points};
 });
 if(!result.report.ai||result.report.level!=='mp_nuked'||result.round<1||!result.player.every(Number.isFinite))throw Error('Nuketown simulation did not start: '+JSON.stringify(result));
 await page.waitForFunction(()=>window.__codCityAsylum?.state().presented==='m14_zm',null,{timeout:20000});
 await page.evaluate(()=>{const cmd={active:true,moveX:0,moveY:0,pressed:{}},frame=qa.controller.advance(cmd,1/60);qa.adapter.step(cmd,1/60,null,frame);qa.adapter.render(frame);});
 await page.screenshot({path:join(out,'nuketown-zombies.png')});console.log('presentation:',await page.evaluate(()=>({presented:__codCityAsylum.state().presented,visible:__codCityAsylum.state().modelVisible})));if(errors.length)throw Error(errors.join('\n'));
 console.log(JSON.stringify({status:'native-nuketown-remix-started',...result,output:out}));
 await page.evaluate(()=>qa.adapter.dispose());
}finally{await browser?.close();await new Promise(r=>server.close(r));}
