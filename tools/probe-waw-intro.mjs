// Inspect the original Makin cinematic without claiming a playable cutscene.
// No retail payloads are written: stdout contains timing/readiness metadata.
import { probeT4Zones } from './probe-t4-zones.mjs';
import { T4_SCRIPT_STRINGS } from '../web/runtime/native-t4-actors.mjs';
import { readNativeT4Animation } from '../web/runtime/native-t4-animation.mjs';
import { readNativeCharacterModel, T4_XMODEL_LAYOUT } from '../web/runtime/native-xmodel.mjs';
import { stat } from 'node:fs/promises';

const report = await probeT4Zones('mak', {withCollision: false});
try {
  if (report.status !== 'zones-loaded') throw Error(report.message);
  const db = report.db, animations = [], models = [];
  const ptr = db.memory.view(T4_SCRIPT_STRINGS.bufferPointer, 4);
  const strings = new DataView(ptr.buffer, ptr.byteOffset, 4).getUint32(0);
  const stringForId = id => {
    // Animation notes may contain spaces; the bone-name helper rejects them.
    const b = db.memory.view(strings + id * T4_SCRIPT_STRINGS.stride + T4_SCRIPT_STRINGS.offset, 256), end = b.indexOf(0);
    if (end <= 0) return null;
    const text = new TextDecoder('latin1').decode(b.subarray(0, end));
    return /^[\x20-\x7e]+$/.test(text) ? text : null;
  };
  for (const zone of report.loaded) {
    for (const asset of db.zoneAssets(zone, 4).filter(a => /^(ch_makinraid_intro_|int_makinraid_intro$)/.test(a.name))) {
      let a;
      try { a = readNativeT4Animation(db.memory, asset.address, stringForId); }
      catch (error) { throw Error(`${asset.name}: ${error.message}`, {cause:error}); }
      animations.push({name:asset.name, frames:a.numFrames, fps:a.framerate, seconds:a.duration, bones:a.numBones,
        cameraBone:a.boneNames.includes('tag_player'), notifies:a.notifies});
    }
    for (const asset of db.zoneAssets(zone, 5).filter(a => /pow|officer|interrogator|raider_player|cigarette|beating_stick|katana_short/.test(a.name))) {
      try {
        const m = readNativeCharacterModel(db.memory, asset.address, {layout:T4_XMODEL_LAYOUT});
        models.push({name:asset.name, bones:m.numBones, surfaces:m.surfaces.length, geometryDecoded:true});
      } catch (error) {
        const path = `.runtime/host/RVYE52/DATA/files/wii_char_usa_jap/${asset.name}.xgm`;
        let streamBytes = null;
        try { streamBytes = (await stat(new URL('../' + path, import.meta.url))).size; } catch (e) { if (e.code !== 'ENOENT') throw e; }
        models.push({name:asset.name, geometryDecoded:false, error:error.message, looseStream:streamBytes ? {path,bytes:streamBytes} : null});
      }
    }
  }
  if (!animations.some(a => a.name === 'int_makinraid_intro' && a.cameraBone)) throw Error('Original intro camera animation is missing.');
  console.log(JSON.stringify({level:'mak', animations, models, playbackReady:false,
    pending:['T4 authored pose evaluation and camera binding', 'Loose WaW XGM binding for the officer, prisoners and interrogator', 'Cinematic actor and prop mounting', 'Original dialogue and animation-notify synchronization', 'Rescue handoff and replay/skip validation']}, null, 2));
} finally { report.db.dispose(); }
