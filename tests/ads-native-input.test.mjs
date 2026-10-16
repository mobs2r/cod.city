import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadViewmodelMotion,WeaponViewmodel} from '../web/game/viewmodel-motion.mjs';
test('mouse ADS and firing together retain the original aimed state during sustained fire',async context=>{
  const base=process.env.CODCITY_TEST_ASSETS;if(!base)return context.skip('Set CODCITY_TEST_ASSETS to the prepared native armory.');
  const pack=JSON.parse(await readFile(`${base}/playable-pack/cod-city-pack.json`)),routes=new Map(pack.files.map(f=>[f.route,f]));
  const fetcher=async route=>{const f=routes.get(route);return f?new Response(await readFile(`${base}/playable-pack/${f.path}`)):new Response('',{status:404});};
  const catalog=await(await fetcher('/api/customization/catalog')).json();
  for(const id of ['mp40_zm','mp5k_zm','ray_gun_zm']){
    const entry=catalog.weapons.find(e=>e.id===id),motion=await loadViewmodelMotion(entry.motion,fetcher),v=new WeaponViewmodel(motion.pack,motion.data);
    for(let i=0;i<30;i++)v.update(.1);
    v.command({ads:true},{adsAllowed:true,fireAccepted:true});assert.equal(v.ads,true,id+' aims on the same command as fire');
    let last=0;
    for(let i=0;i<60;i++){v.command({ads:true},{adsAllowed:true,fireAccepted:i%12===0});const frame=v.update(1/60);assert.ok(frame.adsBlend>=last,id+' ADS blend never falls to hip on a shot');last=frame.adsBlend;}
    assert.equal(last,1,id+' reaches ADS');v.command({ads:false},{adsAllowed:true,fireAccepted:true});assert.equal(v.ads,false);assert.ok(v.update(1/60).adsBlend<1);
  }
});
