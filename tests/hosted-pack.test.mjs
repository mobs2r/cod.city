import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostedPack } from '../runtime/hosted-pack.mjs';
import { readFile } from 'node:fs/promises';
function fixture(){
  const calls=[],files=['/api/native-kino','/api/native-mp','/api/playable-slices','/api/customization/catalog','/api/slice/files/kino-pak'].map((route,i)=>({route,path:`data/file${i}.bin`,bytes:10,type:'application/octet-stream'}));
  const service=createHostedPack({gateway:{configured:true,manifest:()=> 'https://fixed.test/index',url:path=>'https://fixed.test/'+path},fetchImpl:async(url,options)=>{
    calls.push({url,options});return url.endsWith('/index')?Response.json({schema:1,product:'cod.city',files}):new Response(options.headers.Range?'234':'0123456789',{status:options.headers.Range?206:200});
  }});return {service,calls};
}

test('missing protected index reports a safe diagnostic without leaking its signed URL', async () => {
  const service = createHostedPack({ gateway: { configured: true, manifest: () => 'https://fixed.test/index?token=secret' }, fetchImpl: async () => new Response('missing', { status: 404 }) });
  await assert.rejects(service.entry('/api/playable-slices'), error => error.code === 'pack_index_http_404' && !error.message.includes('secret'));
});
test('host assets resolve exact release entries, cache only index and pass validated ranges',async()=>{
  const {service,calls}=fixture();assert.equal(await (await service.read('/api/playable-slices')).response.text(),'0123456789');
  assert.equal(await (await service.read('/api/slice/files/kino-pak','bytes=2-4')).response.text(),'234');
  assert.equal(calls.filter(c=>c.url.endsWith('/index')).length,1);assert.equal(calls.at(-1).options.headers.Range,'bytes=2-4');
  for(const route of ['/api/account','/api/customization/files/missing','https://evil.test/asset','/build/../../secret'])await assert.rejects(service.read(route),{statusCode:404});
  for(const range of ['bytes=-2','bytes=2-11','bytes=7-2','bytes=0-1,3-4'])await assert.rejects(service.read('/api/playable-slices',range),{statusCode:416});
});
test('hosted data path is server-authorized, developer-only and never opens raw arbitrary paths',async()=>{
  const source=await readFile(new URL('../server.mjs',import.meta.url),'utf8');
  const section=source.slice(source.indexOf("if (config.hosted && request.method === 'GET' && packRoute"),source.indexOf('if (retailRoute(requestUrl.pathname) && !retailAllowed'));
  assert.match(section,/await authenticatedAccess\(request\)/);assert.match(section,/if \(hasDeveloperAccess\(status\)\)/);assert.match(section,/developerPack.read\(requestUrl.pathname/);
  const app=await readFile(new URL('../web/app.mjs',import.meta.url),'utf8');assert.match(app,/const previewFor = \(\) => devPreview\(\) \|\| hasDeveloperAccess/);
  assert.match(app,/developerHost: hasDeveloperAccess/);assert.doesNotMatch(app,/previewFor = \(\) => true/);
});
