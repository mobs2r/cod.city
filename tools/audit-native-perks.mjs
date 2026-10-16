import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {inflateSync} from 'node:zlib';
import {parseFastfileEnvelope} from '../web/runtime/slice-loader.mjs';
const source=resolve(process.argv[2]||'D:/cod-city/.runtime/host/SC7E52/DATA/files');
const output=resolve(process.argv[3]||'.runtime/qa/native-perks-audit.json');
const targets={staminUp:/stamin(?:a|up|_up|[- ]up)?/ig,muleKick:/mule[_ -]?kick|additionalprimaryweapon|additional_primary_weapon|specialty_threeprimaries/ig,deadshot:/dead[_ -]?shot|daiquiri/ig};
const report={source,fastfiles:0,executables:0,scripts:0,failures:[],matches:{staminUp:[],muleKick:[],deadshot:[]},genericMarathon:[]};
function scan(bytes,file){const text=bytes.toString('latin1');for(const [kind,pattern] of Object.entries(targets))for(const hit of text.matchAll(pattern)){
 const offset=hit.index,start=Math.max(0,text.lastIndexOf('\0',offset)+1),end=text.indexOf('\0',offset);const context=text.slice(Math.max(start,offset-75),Math.min(end<0?offset+160:end,offset+160)).replace(/[^\x20-\x7e\r\n\t]/g,'?');
 report.matches[kind].push({file,offset,context});}
 for(const hit of text.matchAll(/specialty_marathon/ig))if(report.genericMarathon.length<12)report.genericMarathon.push({file,offset:hit.index,context:text.slice(hit.index,hit.index+70).replace(/[^\x20-\x7e]/g,'?')});
}
for(const file of (await readdir(source)).filter(f=>f.endsWith('.ff')).sort())try{const raw=await readFile(join(source,file));scan(inflateSync(raw.subarray(parseFastfileEnvelope(raw).zlibOffset)),file);report.fastfiles++;}catch(error){report.failures.push({file,error:error.message});}
for(const file of ['../sys/main.dol','wii_t5zombie_revf_rel.rel'])try{scan(await readFile(join(source,file)),file);report.executables++;}catch(error){report.failures.push({file,error:error.message});}
async function scripts(folder){for(const entry of await readdir(folder,{withFileTypes:true})){const file=join(folder,entry.name);if(entry.isDirectory())await scripts(file);else if(entry.name.endsWith('.gsc')){scan(await readFile(file),file);report.scripts++;}}}
await scripts(resolve(source,'../../../../kino-dependencies/scripts'));
await mkdir(resolve(output,'..'),{recursive:true});await writeFile(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,matches:Object.fromEntries(Object.entries(report.matches).map(([key,hits])=>[key,{count:hits.length,examples:hits.slice(0,12)}]))}));
