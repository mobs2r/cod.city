import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import dbFactory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { parseFastfileEnvelope } from '../web/runtime/slice-loader.mjs';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { findInlineWiiAnimations, resolveWiiAnimationStream, readWiiAnimationStreamLayout } from '../web/runtime/wii-animation.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { createNativeAnimationBinder } from '../web/runtime/native-animation.mjs';
import { packInlineAnimation } from './pack-inline-animation.mjs';

// Zombie motion pack for the Kino zombie body (c_ger_honorguard_body1_zt):
// every clip the Wii zombie scripts use (_zombiemode.gsc scr_anim / deaths /
// taunts / rise, _zombiemode_spawner.gsc get_tear_anim + window attacks,
// animscripts/traverse/zombie_*.gsc) is bound in the retail binder and
// sampled with the retail pose evaluator through the body skeleton. Streamed
// clips come from highanim.pak, inline ones are repacked from the DB-resolved
// XAnimParts. Root motion is the clip's XAnimDeltaPart (trans + yaw quat2).
// Output: build/ai-zombie-motion.json (+ .bin: int16 quats, float32 trans).
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const hash = b => createHash('sha256').update(b).digest('hex');
// `node tools/ai-build-zombie-motion.mjs dog` builds the hellhound pack
// (zombie_wolf skeleton, animscripts/zombie_dog_init.gsc clips) instead.
// `... quad` builds the Kino quad pack (c_zom_quad_body, _zombiemode_ai_quad.gsc clips).
const KIND = ['dog', 'quad'].includes(process.argv[2]) ? process.argv[2] : 'zombie', STEP = 2; // sample every 2nd authored frame (15 Hz) + the last
const BODY = KIND === 'dog' ? 'zombie_wolf' : KIND === 'quad' ? 'c_zom_quad_body' : 'c_ger_honorguard_body1_zt';
const OUT = KIND === 'dog' ? 'ai-dog-motion' : KIND === 'quad' ? 'ai-quad-motion' : 'ai-zombie-motion';
const QUAD_CLIPS = ['ai_zombie_quad_crawl', 'ai_zombie_quad_crawl_2', 'ai_zombie_quad_crawl_run', 'ai_zombie_quad_crawl_run_2', 'ai_zombie_quad_crawl_run_3', 'ai_zombie_quad_crawl_sprint', 'ai_zombie_quad_crawl_sprint_2',
  'ai_zombie_quad_idle', 'ai_zombie_quad_attack', 'ai_zombie_quad_attack_2', 'ai_zombie_quad_attack_double', 'ai_zombie_quad_attack_double_2', 'ai_zombie_quad_death', 'ai_zombie_quad_death_2',
  'ai_zombie_quad_attack_leap_loop_in', 'ai_zombie_quad_attack_leap_attack', 'ai_zombie_quad_attack_leap_loop_out',
  'ai_zombie_quad_crawl_sprint_wall_intro', 'ai_zombie_quad_crawl_sprint_wall_intro_2', 'ai_zombie_quad_crawl_sprint_wall_intro_quick', 'ai_zombie_quad_crawl_sprint_wall', 'ai_zombie_quad_wall_jump_off', 'ai_zombie_quad_jump_down_128',
  'ai_zombie_quad_traverse_ground_crawlfast', 'ai_zombie_quad_taunt'];
const DOG_CLIPS = ['zombie_dog_run', 'zombie_dog_trot', 'zombie_dog_idle', 'zombie_dog_attackidle', 'zombie_dog_attackidle_growl', 'zombie_dog_run_attack', 'zombie_dog_run_attack_low', 'zombie_dog_run_attack_miss', 'zombie_dog_run_stop',
  'zombie_dog_death_front', 'zombie_dog_death_hit_left', 'zombie_dog_death_hit_right', 'zombie_dog_death_hit_back',
  'zombie_dog_run_jump_40', 'zombie_dog_run_jump_window_40', 'zombie_dog_traverse_down_40', 'zombie_dog_traverse_down_126', 'zombie_dog_traverse_down_190', 'zombie_dog_traverse_up_40', 'zombie_dog_traverse_up_80'];
const CLIPS = KIND === 'dog' ? DOG_CLIPS : KIND === 'quad' ? QUAD_CLIPS : [
  ...[1, 2, 3, 4, 6, 7, 8, 9].map(v => `ai_zombie_walk_v${v}`), ...[1, 2, 3].map(v => `ai_zombie_walk_fast_v${v}`), ...[2, 3, 4].map(v => `ai_zombie_run_v${v}`), 'ai_zombie_sprint_v1', 'ai_zombie_sprint_v2',
  'ai_zombie_idle_v1', 'ai_zombie_attack_v1', 'ai_zombie_attack_v2', 'ai_zombie_attack_v4', 'ai_zombie_attack_v6', 'ai_zombie_attack_forward_v1', 'ai_zombie_attack_forward_v2',
  ...[1, 2, 3, 4].map(v => `ai_zombie_walk_attack_v${v}`), ...[1, 2, 3].map(v => `ai_zombie_run_attack_v${v}`),
  'ch_dazed_a_death', 'ch_dazed_b_death', 'ch_dazed_c_death', 'ch_dazed_d_death',
  ...['m', 'r', 'l'].flatMap(s => [1, 2, 3, 4, 5, 6].map(n => `ai_zombie_boardtear_${s}_${n}`)),
  'ai_zombie_window_attack_arm_l_out', 'ai_zombie_window_attack_arm_r_out',
  'ai_zombie_taunts_4', 'ai_zombie_taunts_7', 'ai_zombie_taunts_9', 'ai_zombie_taunts_5b', 'ai_zombie_taunts_5c', 'ai_zombie_taunts_5d', 'ai_zombie_taunts_5e', 'ai_zombie_taunts_5f',
  ...[1, 2, 3, 5, 6, 7].map(v => `ai_zombie_traverse_v${v}`),
  ...[40, 72, 120, 127, 190, 240, 286].map(h => `ai_zombie_jump_down_${h}`),
  'ai_zombie_traverse_ground_v1_walk', 'ai_zombie_traverse_ground_v1_run', 'ai_zombie_traverse_ground_climbout_fast', 'ai_zombie_traverse_ground_v2_walk_alta',
  'ai_zombie_traverse_ground_v1_deathinside', 'ai_zombie_traverse_ground_v1_deathoutside', 'ai_zombie_traverse_ground_v2_death_low', 'ai_zombie_traverse_ground_v2_death_high', // zombie_rise_death
  // Crawlers (zombie_gib_on_damage: crawl1-5, crawl_hand_1/2, crawl melee/deaths, crawl traversals and board tears).
  'ai_zombie_crawl', 'ai_zombie_crawl_v1', 'ai_zombie_crawl_v2', 'ai_zombie_crawl_v3', 'ai_zombie_crawl_v4', 'ai_zombie_walk_on_hands_a', 'ai_zombie_walk_on_hands_b',
  'ai_zombie_crawl_death_v1', 'ai_zombie_crawl_death_v2', 'ai_zombie_attack_crawl', 'ai_zombie_attack_crawl_lunge', 'ai_zombie_walk_on_hands_shot_a', 'ai_zombie_walk_on_hands_shot_b', 'ai_gib_bothlegs_gib',
  'ai_zombie_traverse_crawl_v1', 'ai_zombie_crawl_jump_down_72', 'ai_zombie_crawl_jump_down_127', 'ai_zombie_crawl_jump_down_189',
  ...['m', 'r', 'l'].flatMap(s => [1, 2, 3, 4, 5, 6].map(n => `ai_zombie_boardtear_crawl_${s}_${n}`)),
];

const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const actors = JSON.parse(await readFile(new URL('build/kino-actors.json', root), 'utf8')).actors;
const boneNames = actors[BODY].bones;
const [dol, rel, fst, pak] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin', 'files/highanim.pak'].map(p => readFile(new URL(p, host))));
// Zone records (headers, bone names, notifies) for every clip.
const records = new Map();
for (const file of ['common_zombie.ff', 'zombie_theater.ff']) {
  const c = await readFile(new URL('files/' + file, host)), zone = inflateSync(c.subarray(parseFastfileEnvelope(c).zlibOffset));
  for (const a of findInlineWiiAnimations(zone, parseT5WiiZone(zone).scriptStrings)) if (!records.has(a.name.toLowerCase())) records.set(a.name.toLowerCase(), { animation: a, zone });
}
const missing = CLIPS.filter(n => !records.has(n));
if (missing.length) throw new Error('Original zombie clips are absent: ' + missing.join(', '));

const db = createNativeDatabase(await dbFactory(), dol, rel, { zoneLifecycle: true });
const animFactory = (await import('../.runtime/animation-subset-wasm/animation-subset.mjs')).default;
const binder = createNativeAnimationBinder(await animFactory(), dol, rel), entries = readWiiPak(pak);
const quats = [], trans = [], clips = [];
let bindError = 0;
try {
  db.installFileTable(fst);
  for (const z of manifest.zones) db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host)));
  // Body skeleton bytes from DB memory: 252-byte XModel header, then the
  // parent-distance (+12), child quat (+16, 8 B) and trans (+20, 16 B) arrays.
  const asset = db.findAsset(5, BODY), mem = db.memory;
  const u32 = a => { const b = mem.view(a, 4); return new DataView(b.buffer, b.byteOffset, 4).getUint32(0); };
  const numBones = mem.view(asset.address + 4, 1)[0], numRoot = mem.view(asset.address + 5, 1)[0], children = numBones - numRoot;
  if (numBones !== boneNames.length) throw new Error('Body skeleton differs from build/kino-actors.json.');
  const header = mem.view(asset.address, 252).slice(), parents = mem.view(u32(asset.address + 12), children).slice();
  const q = mem.view(u32(asset.address + 16), children * 8).slice(), t = mem.view(u32(asset.address + 20), children * 16).slice();
  const bytes = new Uint8Array(252 + children + children * 8 + children * 16); let at = 0;
  const put = b => { const o = at; bytes.set(b, at); at += b.length; return o; };
  const model = { name: BODY, numBones, numRootBones: numRoot, headerOffset: put(header), parents: [...parents], boneOffsets: { parents: put(parents), quats: put(q), translations: put(t) } };
  // Unanimated pose must equal the XModel baseMat bind from kino-actors.json.
  const bind = binder.sampleModel(model, bytes, boneNames, null);
  bind.forEach((b, i) => { const ref = actors[BODY].bind[i]; bindError = Math.max(bindError, ...b.translation.map((v, k) => Math.abs(v - ref[4 + k]))); });
  if (bindError > .01) throw new Error(`Body bind pose differs from baseMat by ${bindError}.`);

  for (const name of CLIPS) {
    const { animation, zone } = records.get(name);
    let payload, layout;
    if (animation.streamBytes) {
      try { ({ payload, layout } = resolveWiiAnimationStream(pak, entries, animation)); }
      catch (error) {
        if (!/delta part is empty/.test(error.message)) throw error;
        // Empty XAnimDeltaPart (8 zero bytes, in-place clip): drop the flag and
        // re-pad the copy exactly as the PAK writer does.
        const entry = entries.find(e => e.key === animation.streamHash), raw = Uint8Array.from(pak.subarray(entry.offset, entry.offset + entry.size)), v = new DataView(raw.buffer);
        v.setUint32(20, v.getUint32(20) & ~4);
        let probe = raw, cursor = null;
        for (let len = raw.length; len >= 32; len -= 32) { try { readWiiAnimationStreamLayout(raw.subarray(0, len)); probe = raw.subarray(0, len); break; } catch {} }
        payload = probe.slice(); layout = readWiiAnimationStreamLayout(payload); cursor = layout.consumedBytes;
        if (cursor > raw.length) throw error;
      }
    }
    else {
      const parts = db.findAsset(4, animation.name);
      if (!parts) throw new Error(`Inline ${name} is not DB-resident.`);
      // A resolved deltaPart with neither trans nor quat2 is in-place motion:
      // pack it without the delta flag (the stream layout has no empty form).
      let head = zone.subarray(animation.headerOffset, animation.headerOffset + 108), packAs = animation;
      const dp = (animation.flagsWord & 4) ? u32(parts.address + 104) : 0;
      if (dp && !u32(dp) && !u32(dp + 4)) {
        head = Uint8Array.from(head); const hv = new DataView(head.buffer); hv.setUint32(20, hv.getUint32(20) & ~4);
        packAs = { ...animation, flagsWord: animation.flagsWord & ~4 };
      }
      try { ({ payload, layout } = packInlineAnimation(mem, parts.address, head, packAs)); }
      catch (error) { const d = u32(parts.address + 104); throw new Error(`${name}: ${error.message} (delta ${d.toString(16)} trans ${d ? u32(d).toString(16) : '-'} quat ${d ? u32(d + 4).toString(16) : '-'})`); }
    }
    // Inline clips are repacked with identity stream bone order.
    const bindAnimation = animation.streamBytes ? animation : { ...animation };
    binder.bind(bindAnimation, payload);
    const frames = animation.numFrames, samples = [], offset = quats.length / 4;
    for (let f = 0; f < frames; f += STEP) samples.push(f);
    if (samples[samples.length - 1] !== frames) samples.push(frames);
    for (const f of samples) {
      const pose = binder.sampleModel(model, bytes, boneNames, frames ? f / frames : 0);
      for (const b of pose) { const n = Math.hypot(...b.quaternion) || 1; quats.push(...b.quaternion.map(v => Math.round(v / n * 32767))); trans.push(...b.translation); }
    }
    // Root motion: delta trans keys (entity space at frame) and yaw quat2 (z,w).
    const delta = layout.delta ?? readWiiAnimationStreamLayout(payload).delta, root = [];
    const keyAt = (keys, f, width) => {
      if (!keys) return null; if (keys.length === 1) return keys[0].value;
      let i = 0; while (i < keys.length - 2 && keys[i + 1].frame <= f) i++;
      const a = keys[i], b = keys[i + 1], u = b.frame === a.frame ? 0 : Math.min(1, Math.max(0, (f - a.frame) / (b.frame - a.frame)));
      return Array.from({ length: width }, (_, k) => a.value[k] + (b.value[k] - a.value[k]) * u);
    };
    for (const f of samples) {
      const tr = keyAt(delta?.trans?.keys, f, 3) ?? [0, 0, 0], qz = keyAt(delta?.quat2?.keys, f, 2);
      const yaw = qz ? 2 * Math.atan2(qz[0], qz[1]) * 180 / Math.PI : 0;
      root.push([+tr[0].toFixed(3), +tr[1].toFixed(3), +tr[2].toFixed(3), +yaw.toFixed(3)]);
    }
    const duration = frames ? frames / animation.framerate : 0, end = root[root.length - 1], start = root[0];
    clips.push({ name, frames, framerate: animation.framerate, duration: +duration.toFixed(4), samples: samples.length, sampleFrames: samples, offset,
      speed: duration ? +(Math.hypot(end[0] - start[0], end[1] - start[1]) / duration).toFixed(2) : 0,
      root, notifies: animation.notifies.filter(n => !n.name.startsWith('sndnt#')).map(({ name, time }) => ({ name, time: +time.toFixed(4) })),
      source: animation.streamBytes ? 'highanim.pak' : 'zone-inline', payloadSha256: hash(payload) });
  }
} finally { binder.dispose(); db.dispose(); }

const q16 = new Int16Array(quats), f32 = new Float32Array(trans);
const binary = Buffer.concat([Buffer.from(q16.buffer), Buffer.from(f32.buffer)]);
const report = { schemaVersion: 1, status: 'original-kino-zombie-motion', model: BODY, boneNames, bones: boneNames.length,
  encoding: { quats: 'int16-le x4 per bone (unit quaternion * 32767), model space', translations: 'float32-le x3 per bone, model space, after the quats block', root: 'per-sample delta [x,y,z,yawDegrees] in entity space from the XAnimDeltaPart' },
  sampleStep: STEP, totalSamples: quats.length / 4 / boneNames.length, bindMaxError: bindError,
  data: { route: '/build/' + OUT + '.bin', kind: KIND, bytes: binary.length, sha256: hash(binary), quatBytes: q16.byteLength },
  clips, gameplayReady: false };
await writeFile(new URL('build/' + OUT + '.bin', root), binary);
await writeFile(new URL('build/' + OUT + '.json', root), JSON.stringify(report) + '\n');
console.log(JSON.stringify({ clips: clips.length, samples: report.totalSamples, bytes: binary.length, bindError, speeds: Object.fromEntries(clips.filter(c => /walk_v|run_v|sprint|walk_fast|dog_run$|dog_trot|quad_crawl/.test(c.name)).map(c => [c.name.replace('ai_zombie_', ''), c.speed])) }));
