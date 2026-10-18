// Third-person player animation for multiplayer bodies: samples the original
// pb_* clips (build/mp-player-motion.json/.bin, retail XAnim evaluator output)
// into model-space poses for the actor service, and picks the locomotion clip
// from a networked player state (stance, velocity relative to facing, sprint,
// ads, death). Selection mirrors the multiplayer playeranim tables in shape
// (stand/crouch/prone x idle/move direction, sprint, death); exact blend
// weights and aim layers are not reproduced.
import { sha256Hex } from '../runtime/slice-loader.mjs';

export async function loadMpPlayerMotion(fetcher = fetch, { kind = 'player' } = {}) {
  const file = kind === 'dog' ? 'mp-dog-motion' : 'mp-player-motion';
  const meta = await fetcher(`/build/${file}.json`, { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error(`Original ${kind} motion is not built. Run node tools/build-mp-player-motion.mjs.`); return r.json(); });
  if (meta?.schemaVersion !== 1 || meta.status !== 'original-multiplayer-player-motion' || meta.gameplayReady !== false) throw new Error('Invalid original player motion.');
  const bytes = new Uint8Array(await fetcher(meta.data.route, { cache: 'no-store' }).then(r => r.arrayBuffer()));
  if (bytes.length !== meta.data.bytes || await sha256Hex(bytes) !== meta.data.sha256) throw new Error('Original player motion data failed verification.');
  return createMpPlayerMotion(meta, bytes);
}

export function createMpPlayerMotion(meta, bytes) {
  const bones = meta.bones, quats = new Int16Array(bytes.buffer, bytes.byteOffset, meta.data.quatBytes / 2), trans = new Float32Array(bytes.buffer.slice(bytes.byteOffset + meta.data.quatBytes, bytes.byteOffset + bytes.length));
  const clips = new Map(meta.clips.map(c => [c.name, c]));
  function sample(name, time, { loop = true, out = new Float32Array(bones * 8) } = {}) {
    const c = clips.get(name); if (!c) throw new Error(`No original player clip ${name}.`);
    const frames = c.frames, frame = !frames ? 0 : loop ? ((time * c.framerate) % frames + frames) % frames : Math.min(frames, Math.max(0, time * c.framerate));
    let i = 0; while (i < c.samples - 2 && c.sampleFrames[i + 1] <= frame) i++;
    const a = c.sampleFrames[i], b = c.sampleFrames[Math.min(i + 1, c.samples - 1)], u = b === a ? 0 : Math.min(1, Math.max(0, (frame - a) / (b - a)));
    const s0 = c.offset + i * bones, s1 = c.offset + Math.min(i + 1, c.samples - 1) * bones;
    for (let k = 0; k < bones; k++) {
      const q0 = (s0 + k) * 4, q1 = (s1 + k) * 4, t0 = (s0 + k) * 3, t1 = (s1 + k) * 3, o = k * 8;
      let dot = 0; for (let j = 0; j < 4; j++) dot += quats[q0 + j] * quats[q1 + j];
      const sign = dot < 0 ? -1 : 1; let n = 0;
      for (let j = 0; j < 4; j++) { const v = (quats[q0 + j] * (1 - u) + sign * quats[q1 + j] * u) / 32767; out[o + j] = v; n += v * v; }
      n = Math.sqrt(n) || 1; for (let j = 0; j < 4; j++) out[o + j] /= n;
      for (let j = 0; j < 3; j++) out[o + 4 + j] = trans[t0 + j] * (1 - u) + trans[t1 + j] * u;
      out[o + 7] = 1;
    }
    return out;
  }
  return { bones, boneNames: meta.boneNames, clips, sample, duration: name => clips.get(name)?.duration ?? 0 };
}

// Motion bones -> a body's skeleton by bone name (team bodies differ: the CIA
// body has 90 bones, Spetsnaz 79); unmatched bones keep the body's bind pose.
export function createPoseMapper(motionBoneNames, skeleton) {
  const names = skeleton.names;
  if (names.length === motionBoneNames.length && names.every((n, i) => n === motionBoneNames[i])) return sampled => sampled;
  const index = new Map(motionBoneNames.map((n, i) => [n, i])), from = names.map(n => index.get(n) ?? -1);
  const out = new Float32Array(skeleton.bind.flatMap(b => [b[0], b[1], b[2], b[3], b[4], b[5], b[6], 1]));
  return sampled => { from.forEach((src, i) => { if (src >= 0) out.set(sampled.subarray(src * 8, src * 8 + 8), i * 8); }); return out; };
}

const MOVE = { stand: { forward: 'pb_combatrun_forward_loop', back: 'pb_combatrun_back_loop', left: 'pb_combatrun_left_loop', right: 'pb_combatrun_right_loop' },
  ads: { forward: 'pb_stand_shoot_walk_forward', back: 'pb_stand_shoot_walk_back', left: 'pb_stand_shoot_walk_left', right: 'pb_stand_shoot_walk_right' },
  crouch: { forward: 'pb_crouch_run_forward', back: 'pb_crouch_run_back', left: 'pb_crouch_run_left', right: 'pb_crouch_run_right' },
  prone: { forward: 'pb_prone_crawl', back: 'pb_prone_crawl_back', left: 'pb_prone_crawl_left', right: 'pb_prone_crawl_right' } };
const IDLE = { stand: 'pb_stand_alert', ads: 'pb_stand_ads', crouch: 'pb_crouch_alert', crouchAds: 'pb_crouch_ads', prone: 'pb_prone_aim' };
export const DEATHS = Object.freeze({ stand: ['pb_death_flyback', 'pb_death_faceplant', 'pb_stand_death_head_collapse', 'pb_death_legsout_left', 'pb_death_legsout_right'], run: ['pb_death_run_forward_crumple'], crouch: ['pb_crouch_death_clutchchest'], prone: ['pb_prone_death_quickdeath'] });

// state: { vel:[x,y,z], yaw (degrees), stance 'stand'|'crouch'|'prone', sprint, ads, alive }
export function selectPlayerClip(state) {
  if (state.dead || state.alive === false) {
    const speed = Math.hypot(state.vel?.[0] ?? 0, state.vel?.[1] ?? 0);
    const stance = state.stance === 'crouch' || state.stance === 'prone' ? state.stance : 'stand';
    const list = speed > 140 ? DEATHS.run : DEATHS[stance];
    return { clip: list[(state.deathIndex ?? 0) % list.length], loop: false, rate: 1 };
  }
  const stance = ['crouch', 'prone'].includes(state.stance) ? state.stance : 'stand';
  const speed = Math.hypot(state.vel?.[0] ?? 0, state.vel?.[1] ?? 0);
  if (speed < 20) return { clip: stance === 'stand' ? (state.ads ? IDLE.ads : IDLE.stand) : stance === 'crouch' ? (state.ads ? IDLE.crouchAds : IDLE.crouch) : IDLE.prone, loop: true, rate: 1 };
  if (stance === 'stand' && state.sprint) return { clip: 'pb_sprint', loop: true, rate: 1 };
  const r = (state.yaw ?? 0) * Math.PI / 180, fwd = (state.vel[0] * Math.cos(r) + state.vel[1] * Math.sin(r)) / speed, side = (state.vel[0] * Math.sin(r) - state.vel[1] * Math.cos(r)) / speed;
  const dir = Math.abs(fwd) >= Math.abs(side) ? (fwd >= 0 ? 'forward' : 'back') : (side >= 0 ? 'right' : 'left');
  const table = stance === 'stand' && state.ads ? MOVE.ads : MOVE[stance];
  return { clip: table[dir], loop: true, rate: 1 };
}
