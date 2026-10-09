import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { probeMpZones, MP_ZONE_CHAIN } from './probe-mp-zones.mjs';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { findInlineWiiAnimations, resolveWiiAnimationStream, readWiiAnimationStreamLayout } from '../web/runtime/wii-animation.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { createNativeAnimationBinder } from '../web/runtime/native-animation.mjs';
import { packInlineAnimation } from './pack-inline-animation.mjs';

// Third-person player motion for multiplayer bodies (remote players, Survival
// infantry stand-ins): the original pb_* clips from the multiplayer zones,
// bound and sampled by the retail XAnim evaluator (the verified animation
// subset; XAnimParts are a common T5 Wii format, the clip bytes come from the
// multiplayer DB / PAKs) through the body skeleton in build/mp-actors.json.
// Same encoding as the zombie motion packs. Output: build/mp-player-motion.{json,bin}.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root), map = process.argv[2] ?? 'mp_nuked';
const hash = b => createHash('sha256').update(b).digest('hex');
// `node tools/build-mp-player-motion.mjs mp_nuked dog` builds the attack-dog
// pack (german_shepherd skeleton, every german_shepherd_* clip) instead.
const KIND = process.argv[3] === 'dog' ? 'dog' : 'player';
const BODY = KIND === 'dog' ? 'german_shepherd' : 'c_usa_cia_mp_body_standard', STEP = 2, OUT = KIND === 'dog' ? 'mp-dog-motion' : 'mp-player-motion';
export const MP_PLAYER_CLIPS = Object.freeze([
  'pb_stand_alert', 'pb_stand_ads', 'pb_combatrun_forward_loop', 'pb_combatrun_back_loop', 'pb_combatrun_left_loop', 'pb_combatrun_right_loop', 'pb_sprint',
  'pb_stand_shoot_walk_forward', 'pb_stand_shoot_walk_back', 'pb_stand_shoot_walk_left', 'pb_stand_shoot_walk_right',
  'pb_crouch_alert', 'pb_crouch_ads', 'pb_crouch_run_forward', 'pb_crouch_run_back', 'pb_crouch_run_left', 'pb_crouch_run_right',
  'pb_prone_aim', 'pb_prone_crawl', 'pb_prone_crawl_back', 'pb_prone_crawl_left', 'pb_prone_crawl_right',
  'pb_standjump_takeoff', 'pb_standjump_land', 'pb_runjump_takeoff', 'pb_runjump_land',
  'pb_death_flyback', 'pb_death_faceplant', 'pb_stand_death_head_collapse', 'pb_death_run_forward_crumple', 'pb_crouch_death_clutchchest', 'pb_prone_death_quickdeath', 'pb_death_legsout_left', 'pb_death_legsout_right',
]);
const actors = JSON.parse(await readFile(new URL('build/mp-actors.json', root), 'utf8')).actors, boneNames = actors[BODY].bones;
const [dol, zrel] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel'].map(p => readFile(new URL(p, host))));
const paks = [];
for (const file of ['common_mp.pak', `${map}.pak`, 'highanim.pak']) { try { const bytes = await readFile(new URL('files/' + file, host)); paks.push({ file, bytes, entries: readWiiPak(bytes) }); } catch {} }
const records = new Map();
for (const name of MP_ZONE_CHAIN(map)) {
  const c = await readFile(new URL('files/' + name + '.ff', host)), zone = inflateSync(c.subarray(parseFastfileEnvelope(c).zlibOffset));
  for (const a of findInlineWiiAnimations(zone, parseT5WiiZone(zone).scriptStrings)) if (!records.has(a.name.toLowerCase())) records.set(a.name.toLowerCase(), { animation: a, zone });
}
const CLIPS = KIND === 'dog' ? [...records.keys()].filter(n => n.startsWith('german_shepherd_')).sort() : MP_PLAYER_CLIPS;
const missing = CLIPS.filter(n => !records.has(n));
if (missing.length) throw new Error('Original player clips are absent: ' + missing.join(', '));
const report = await probeMpZones(map);
if (report.status !== 'collision-loaded') throw new Error(`${map}: ${report.status}`);
const db = report.db;
const animFactory = (await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default;
const binder = createNativeAnimationBinder(await animFactory(), dol, zrel);
const quats = [], trans = [], clips = [];
let bindError = 0;
try {
  const asset = db.findAsset(5, BODY), mem = db.memory;
  const u32 = a => { const b = mem.view(a, 4); return new DataView(b.buffer, b.byteOffset, 4).getUint32(0); };
  const numBones = mem.view(asset.address + 4, 1)[0], numRoot = mem.view(asset.address + 5, 1)[0], children = numBones - numRoot;
  if (numBones !== boneNames.length) throw new Error('Body skeleton differs from build/mp-actors.json.');
  const header = mem.view(asset.address, 252).slice(), parents = mem.view(u32(asset.address + 12), children).slice();
  const q = mem.view(u32(asset.address + 16), children * 8).slice(), t = mem.view(u32(asset.address + 20), children * 16).slice();
  const bytes = new Uint8Array(252 + children + children * 8 + children * 16); let at = 0;
  const put = b => { const o = at; bytes.set(b, at); at += b.length; return o; };
  const model = { name: BODY, numBones, numRootBones: numRoot, headerOffset: put(header), parents: [...parents], boneOffsets: { parents: put(parents), quats: put(q), translations: put(t) } };
  const bind = binder.sampleModel(model, bytes, boneNames, null);
  bind.forEach((b, i) => { const ref = actors[BODY].bind[i]; bindError = Math.max(bindError, ...b.translation.map((v, k) => Math.abs(v - ref[4 + k]))); });
  if (bindError > .01) throw new Error(`Body bind pose differs from baseMat by ${bindError}.`);
  for (const name of CLIPS) {
    const { animation, zone } = records.get(name);
    let payload, layout, source;
    if (animation.streamBytes) {
      const pak = paks.find(p => p.entries.some(e => e.key === animation.streamHash));
      if (!pak) throw new Error(`${name}: streamed clip not found in ${paks.map(p => p.file).join(', ')}.`);
      try { ({ payload, layout } = resolveWiiAnimationStream(pak.bytes, pak.entries, animation)); }
      catch (error) {
        if (!/delta part is empty/.test(error.message)) throw error;
        const entry = pak.entries.find(e => e.key === animation.streamHash), raw = Uint8Array.from(pak.bytes.subarray(entry.offset, entry.offset + entry.size)), v = new DataView(raw.buffer);
        v.setUint32(20, v.getUint32(20) & ~4);
        let probe = raw; for (let len = raw.length; len >= 32; len -= 32) { try { readWiiAnimationStreamLayout(raw.subarray(0, len)); probe = raw.subarray(0, len); break; } catch {} }
        payload = probe.slice(); layout = readWiiAnimationStreamLayout(payload);
      }
      source = pak.file;
    } else {
      const parts = db.findAsset(4, animation.name);
      if (!parts) throw new Error(`Inline ${name} is not DB-resident.`);
      let head = zone.subarray(animation.headerOffset, animation.headerOffset + 108), packAs = animation;
      const dp = (animation.flagsWord & 4) ? u32(parts.address + 104) : 0;
      if (dp && !u32(dp) && !u32(dp + 4)) { head = Uint8Array.from(head); const hv = new DataView(head.buffer); hv.setUint32(20, hv.getUint32(20) & ~4); packAs = { ...animation, flagsWord: animation.flagsWord & ~4 }; }
      ({ payload, layout } = packInlineAnimation(mem, parts.address, head, packAs));
      source = 'zone-inline';
    }
    binder.bind(animation.streamBytes ? animation : { ...animation }, payload);
    const frames = animation.numFrames, samples = [], offset = quats.length / 4;
    for (let f = 0; f < frames; f += STEP) samples.push(f);
    if (samples[samples.length - 1] !== frames) samples.push(frames);
    for (const f of samples) {
      const pose = binder.sampleModel(model, bytes, boneNames, frames ? f / frames : 0);
      for (const b of pose) { const n = Math.hypot(...b.quaternion) || 1; quats.push(...b.quaternion.map(v => Math.round(v / n * 32767))); trans.push(...b.translation); }
    }
    const delta = layout.delta ?? readWiiAnimationStreamLayout(payload).delta, rootMotion = [];
    const keyAt = (keys, f, width) => {
      if (!keys) return null; if (keys.length === 1) return keys[0].value;
      let i = 0; while (i < keys.length - 2 && keys[i + 1].frame <= f) i++;
      const a = keys[i], b = keys[i + 1], u = b.frame === a.frame ? 0 : Math.min(1, Math.max(0, (f - a.frame) / (b.frame - a.frame)));
      return Array.from({ length: width }, (_, k) => a.value[k] + (b.value[k] - a.value[k]) * u);
    };
    for (const f of samples) {
      const tr = keyAt(delta?.trans?.keys, f, 3) ?? [0, 0, 0], qz = keyAt(delta?.quat2?.keys, f, 2);
      rootMotion.push([+tr[0].toFixed(3), +tr[1].toFixed(3), +tr[2].toFixed(3), +(qz ? 2 * Math.atan2(qz[0], qz[1]) * 180 / Math.PI : 0).toFixed(3)]);
    }
    const duration = frames ? frames / animation.framerate : 0, end = rootMotion[rootMotion.length - 1], start = rootMotion[0];
    clips.push({ name, frames, framerate: animation.framerate, duration: +duration.toFixed(4), samples: samples.length, sampleFrames: samples, offset,
      speed: duration ? +(Math.hypot(end[0] - start[0], end[1] - start[1]) / duration).toFixed(2) : 0, root: rootMotion,
      notifies: animation.notifies.filter(n => !n.name.startsWith('sndnt#')).map(({ name, time }) => ({ name, time: +time.toFixed(4) })), source, payloadSha256: hash(payload) });
  }
} finally { binder.dispose(); db.dispose(); }
const q16 = new Int16Array(quats), f32 = new Float32Array(trans), binary = Buffer.concat([Buffer.from(q16.buffer), Buffer.from(f32.buffer)]);
const out = { schemaVersion: 1, status: 'original-multiplayer-player-motion', kind: KIND, model: BODY, boneNames, bones: boneNames.length,
  encoding: { quats: 'int16-le x4 per bone (unit quaternion * 32767), model space', translations: 'float32-le x3 per bone, model space, after the quats block', root: 'per-sample delta [x,y,z,yawDegrees] in entity space from the XAnimDeltaPart' },
  sampleStep: STEP, totalSamples: quats.length / 4 / boneNames.length, bindMaxError: bindError,
  data: { route: `/build/${OUT}.bin`, bytes: binary.length, sha256: hash(binary), quatBytes: q16.byteLength }, clips, gameplayReady: false };
await writeFile(new URL(`build/${OUT}.bin`, root), binary);
await writeFile(new URL(`build/${OUT}.json`, root), JSON.stringify(out) + '\n');
console.log(JSON.stringify({ clips: clips.length, samples: out.totalSamples, bytes: binary.length, bindError, speeds: Object.fromEntries(clips.filter(c => /run|sprint|walk|crawl/.test(c.name)).map(c => [c.name.replace('pb_', ''), c.speed])) }));
