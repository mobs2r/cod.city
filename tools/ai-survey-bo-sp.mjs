import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { parseEntityString } from '../web/runtime/native-map-ents.mjs';

// Black Ops SP survey, AI side, without the native database: per level (SC7E52 <level>.ff/.pak)
//  - the MapEnts text: the .pak entry that parses as an entity string with a worldspawn
//  - its census: AI spawners (actor_*), path nodes, color triggers, flags, vehicles and vehicle nodes
//  - GSC rawfile names found in the decompressed zone (maps/<level>*.gsc strings)
//  - zone block size (the native heap the level needs)
// Writes build/ai-bo-sp-survey.json.   node tools/ai-survey-bo-sp.mjs [levels...]
const root = new URL('../', import.meta.url), files = new URL('.runtime/host/SC7E52/DATA/files/', root);
const LEVELS = process.argv.slice(2).length ? process.argv.slice(2) : ['int_escape', 'cuba_a', 'cuba_b', 'vorkuta_a', 'vorkuta_b', 'pentagon', 'flashpoint', 'khe_sanh_a', 'khe_sanh_b', 'hue_city_a', 'hue_city_b', 'kowloon', 'fullahead_a', 'fullahead_b', 'creek_1', 'river', 'wmd_sr71', 'wmd', 'pow', 'rebirth_a', 'rebirth_b', 'underwaterbase_a', 'underwaterbase_b', 'outro'];
const deadline = Date.now() + 170000;
const out = {};
for (const level of LEVELS) {
  if (Date.now() > deadline) { out[level] = { skipped: 'time cap' }; continue; }
  const r = { level };
  try {
    const ff = await readFile(new URL(`${level}.ff`, files)), zone = inflateSync(ff.subarray(12)), h = new DataView(zone.buffer, zone.byteOffset);
    let blocks = 0; for (let i = 0; i < 8; i++) blocks += Math.ceil((h.getUint32(8 + i * 4) + 128) / 128) * 128;
    r.zoneMB = Math.round(blocks / 104857.6) / 10;
    const text = zone.toString('latin1');
    r.gsc = [...new Set([...text.matchAll(/maps\/[a-z0-9_]+\.gsc/g)].map(m => m[0]))].filter(n => !/\/_/.test(n)).sort();
    r.gscCommon = [...new Set([...text.matchAll(/maps\/_[a-z0-9_]+\.gsc/g)].map(m => m[0]))].length;
    // MapEnts: the pak entry that is an entity string (BO keeps it streamed for SP levels like Kino)
    let ents = null;
    try {
      const pak = await readFile(new URL(`${level}.pak`, files));
      for (const e of readWiiPak(pak)) {
        if (e.size < 1000) continue;
        let b = pak.subarray(e.offset, e.offset + e.size);
        if (b[0] !== 0x7b) { try { b = inflateSync(b); } catch { continue; } if (b[0] !== 0x7b) continue; }
        const s = b.toString('latin1'); if (!/"classname" "worldspawn"/.test(s.slice(0, 4000))) continue;
        ents = parseEntityString(s.replace(/\0+$/, '')); r.mapEntsBytes = b.length; break;
      }
    } catch (error) { r.pakError = error.message; }
    if (ents) {
      const c = cls => ents.filter(e => cls.test(e.classname ?? '')).length;
      r.entities = ents.length;
      r.spawners = c(/^actor_/); r.axisSpawners = c(/^actor_(enemy|axis)/); r.allySpawners = c(/^actor_(ally|friendly)/);
      r.pathNodes = c(/^node_/); r.negotiation = c(/^node_negotiation/);
      r.colorTriggers = ents.filter(e => e.script_color_allies || e.script_color_axis).length;
      r.flagTriggers = ents.filter(e => e.script_flag || e.script_flag_set).length;
      r.vehicles = c(/^script_vehicle$/); r.vehicleNodes = c(/^info_vehicle_node/);
      r.vehicleTypes = [...new Set(ents.filter(e => e.classname === 'script_vehicle').map(e => e.vehicletype ?? e.model))].slice(0, 8);
      r.playerStart = ents.find(e => e.classname === 'info_player_start')?.origin ?? null;
      r.spawnerClasses = [...new Set(ents.filter(e => /^actor_/.test(e.classname)).map(e => e.classname))].slice(0, 6);
    } else r.mapEnts = 'not found in pak';
  } catch (error) { r.error = error.message; }
  out[level] = r; console.error(level, JSON.stringify({ zoneMB: r.zoneMB, entities: r.entities, spawners: r.spawners, pathNodes: r.pathNodes, color: r.colorTriggers, vehicles: r.vehicles, gsc: r.gsc?.length }));
}
await writeFile(new URL('build/ai-bo-sp-survey.json', root), JSON.stringify({ schemaVersion: 1, status: 'bo-sp-survey', source: 'SC7E52 <level>.ff (block sizes, rawfile names) + <level>.pak (MapEnts text)', levels: out }, null, 1) + '\n');
