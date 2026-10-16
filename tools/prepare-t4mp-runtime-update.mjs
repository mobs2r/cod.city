// Prepare a private upload without replacing or deleting the old release.
// Optional second argument is a freshly downloaded CURRENT CDN pack index.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {validatePack} from '../web/runtime/local-pack.mjs';
const root=resolve(import.meta.dirname,'..'),runtime=resolve(root,'.runtime',process.env.CODCITY_T4MP_RUNTIME_DIR??'database-t4mp-subset-wasm');
const output=resolve(process.argv[2]??join(root,'.runtime','asylum-runtime-update'));
const manifest=JSON.parse(await readFile(join(root,'build','native-t4mp-status.json'))),updates=[];
await mkdir(join(output,'data'),{recursive:true});
for(const [name,extension,type] of [['module','mjs','text/javascript'],['wasm','wasm','application/wasm']]){
  const bytes=await readFile(join(runtime,`database-t4mp-subset.${extension}`)),sha=createHash('sha256').update(bytes).digest('hex');
  if(manifest.executable[name].sha256!==sha||manifest.executable[name].bytes!==bytes.length)throw Error('Runtime and verified manifest differ. Verify the runtime before packaging.');
  const path=`data/${sha.slice(0,24)}.${extension}`;
  await writeFile(join(output,path),bytes);updates.push({route:manifest.executable[name].route,path,bytes:bytes.length,type});
}
await writeFile(join(output,'route-updates.json'),JSON.stringify({schema:1,updates},null,2)+'\n');
// Never use an old local pack index as a replacement for a newer live index.
// Merge only these exact routes, leaving every other live asset untouched.
if(process.argv[3]){
  const index=validatePack(JSON.parse(await readFile(resolve(process.argv[3]))));
  for(const update of updates){const entry=index.files.find(e=>e.route===update.route);if(!entry)throw Error('Current pack is missing the expected runtime route.');Object.assign(entry,update);}
  validatePack(index);await writeFile(join(output,'cod-city-pack.json'),JSON.stringify(index)+'\n');
}
console.log(JSON.stringify({output,updates,indexPrepared:!!process.argv[3]}));
