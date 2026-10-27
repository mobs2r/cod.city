// Measures cape vertices against spine, chest, shoulder and arm capsules for
// every operator emote. The legacy solver is the old back-plane collide.
// Run: node tools/measure-cape-clip.mjs
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import * as THREE from '../web/vendor/three/three.module.js';
import { createEmoteRetargeter, combineOperatorEmoteLibraries, OPERATOR_EMOTES } from '../web/operator-emotes.mjs';
import { fitCapeGrid, poseCapeAnchors } from '../web/loadout-cape.mjs';
import { createCapeCloth } from '../web/cape-cloth.mjs';
import { CAPE_BONES, buildCapeCapsules, capePenetration, poseCapeFrame, poseCapePolicy, settleCapePoints } from '../web/cape-clearance.mjs';

const SPEC = [
  ['j_mainroot', 0, 0, 37], ['j_spinelower', 0, 0, 41], ['j_spineupper', 0, 0, 47], ['j_spine4', 0, 0, 53], ['j_neck', 0, 0, 58], ['j_head', 0, 0, 63],
  ['j_clavicle_le', 0, 3, 55], ['j_shoulder_le', 0, 8, 56], ['j_elbow_le', 3, 16, 48], ['j_wrist_le', 11, 19, 44],
  ['j_clavicle_ri', 0, -3, 55], ['j_shoulder_ri', 0, -8, 56], ['j_elbow_ri', 3, -16, 48], ['j_wrist_ri', 11, -19, 44],
  ['j_hip_le', 0, 4, 34], ['j_knee_le', 1, 5, 18], ['j_ankle_le', 0, 4, 4], ['j_ball_le', 3, 4, 2],
  ['j_hip_ri', 0, -4, 34], ['j_knee_ri', 1, -5, 18], ['j_ankle_ri', 0, -4, 4], ['j_ball_ri', 3, -4, 2],
];
const COLUMNS = 24, ROWS = 32, WIDTH = COLUMNS + 1;

function ciaTarget() {
  return { bones: SPEC.map(row => row[0]), bind: SPEC.map(([, x, y, z]) => [0, 0, 0, 1, x, y, z]) };
}

async function library() {
  const files = ['mesh2motion-emotes.json', 'quaternius-emotes.json', 'kaykit-emotes.json', 'cmu-emotes.json', '100style-emotes.json'];
  const parts = await Promise.all(files.map(async file => JSON.parse(await readFile(new URL('../web/motion/' + file, import.meta.url), 'utf8'))));
  return combineOperatorEmoteLibraries(parts);
}

function legacyCollide(point, { inverse, spine, hips, rest, scratch, hipPoint }) {
  scratch.fromArray(point).applyMatrix4(inverse);
  if (scratch.z < 20 || scratch.z > 60 || Math.abs(scratch.y) > 12.5 || scratch.x > 10) return;
  const row = Math.max(0, Math.min(ROWS, Math.round((59.5 - scratch.z) / 38.5 * ROWS)));
  const col = Math.max(0, Math.min(COLUMNS, Math.round((scratch.y / 12 + 1) * .5 * COLUMNS)));
  const body = rest[row * WIDTH + col];
  const blend = Math.max(0, Math.min(1, (49 - scratch.z) / 12));
  const hip = hipPoint.fromArray(body).applyMatrix4(hips).applyMatrix4(inverse);
  const limit = body[0] * (1 - blend) + hip.x * blend;
  if (scratch.x > limit) {
    scratch.x = limit;
    scratch.applyMatrix4(spine);
    point[0] = scratch.x; point[1] = scratch.y; point[2] = scratch.z;
  }
}

export async function measureCapeClips({ legacy = true, hz = 10, ids = null } = {}) {
  const target = ciaTarget();
  const retarget = createEmoteRetargeter(THREE, await library(), target);
  const rest = fitCapeGrid([]);
  const index = new Map(target.bones.map((name, i) => [name, i]));
  const bindInv = target.bind.map(b => new THREE.Matrix4().compose(new THREE.Vector3(b[4], b[5], b[6]), new THREE.Quaternion(b[0], b[1], b[2], b[3]), new THREE.Vector3(1, 1, 1)).invert());
  const bindPose = target.bind.map(b => new THREE.Matrix4().compose(new THREE.Vector3(b[4], b[5], b[6]), new THREE.Quaternion(b[0], b[1], b[2], b[3]), new THREE.Vector3(1, 1, 1)));
  const spine = new THREE.Matrix4(), neck = new THREE.Matrix4(), hips = new THREE.Matrix4(), inverse = new THREE.Matrix4();
  const scratch = new THREE.Vector3(), hipPoint = new THREE.Vector3();
  const keyOf = Object.fromEntries(CAPE_BONES);
  const wanted = ids ? new Set(ids) : null;

  function jointsFrom(pose) {
    const joints = {};
    for (const [key, bone] of CAPE_BONES) {
      const at = pose[index.get(bone)];
      if (!at) continue;
      const e = at.elements;
      joints[key] = [e[12], e[13], e[14]];
    }
    return joints;
  }
  function attach(out, pose, bone) {
    return out.multiplyMatrices(pose[index.get(bone)], bindInv[index.get(bone)]);
  }
  function run(id, duration, sample, mode) {
    const cloth = createCapeCloth(rest, { pinnedRows: 2 });
    const anchors = rest.map(p => p.slice());
    let worst = { max: 0, count: 0, id: null, time: 0, upright: 1, armBack: 0, pinned: 0 };
    const steps = Math.max(1, Math.ceil(duration * hz));
    for (let s = 0; s <= steps; s++) {
      const time = duration * (s / steps);
      const pose = sample(time);
      attach(spine, pose, 'j_spine4');
      attach(neck, pose, 'j_neck');
      const skinned = poseCapeAnchors(THREE, rest, spine, neck);
      for (let i = 0; i < skinned.length; i++) anchors[i] = skinned[i];
      const joints = jointsFrom(pose);
      const built = buildCapeCapsules(joints);
      if (mode === 'legacy') {
        attach(hips, pose, 'j_mainroot');
        inverse.copy(spine).invert();
        if (s === 0) cloth.reset(anchors);
        cloth.step(1 / hz, anchors, { time, collide: p => legacyCollide(p, { inverse, spine, hips, rest, scratch, hipPoint }) });
      } else {
        const frame = poseCapeFrame({ anchors, joints, emote: id === 'idle' ? null : id, columns: COLUMNS, rows: ROWS, pinnedRows: 2 });
        if (s === 0) cloth.reset(anchors);
        cloth.step(1 / hz, anchors, { time, collide: frame.collide, iterations: 6 });
        settleCapePoints(cloth.points, frame.collide, { columns: COLUMNS, pinnedRows: 2 });
      }
      const pen = capePenetration(cloth.points, built.capsules, { skipPinned: 2, width: WIDTH });
      const pinned = capePenetration(cloth.points, built.capsules, { skipPinned: -1, width: WIDTH });
      if (pen.max > worst.max || (pen.max === worst.max && pen.count > worst.count)) {
        const policy = poseCapePolicy(joints, built.axes);
        worst = { max: pen.max, count: pen.count, id: pen.id, time, upright: policy.upright ?? 1, armBack: policy.armBack ?? 0, pinned: pinned.max };
      }
    }
    return { emote: id, mode, ...worst, bone: keyOf };
  }

  const clips = [{ id: 'idle', seconds: 1, sample: () => bindPose }, ...OPERATOR_EMOTES.filter(emote => !wanted || wanted.has(emote.id)).map(emote => ({ id: emote.id, seconds: emote.seconds, sample: time => retarget.sample(emote.id, time) }))];
  const rows = [];
  for (const clip of clips) {
    const fixed = run(clip.id, clip.seconds, clip.sample, 'fixed');
    const before = legacy ? run(clip.id, clip.seconds, clip.sample, 'legacy') : null;
    rows.push({ id: clip.id, fixed, before });
  }
  return rows;
}

function printRows(rows) {
  const clipped = [];
  for (const row of rows) {
    const before = row.before ? ` legacy ${row.before.max.toFixed(2)}/${row.before.id ?? '-'}@${row.before.time.toFixed(2)}s n=${row.before.count}` : '';
    const flag = row.fixed.max > 0.5 || (row.before && row.before.max > 0.5);
    if (row.before && row.before.max > 0.5) clipped.push(row.id);
    console.log(`${flag ? 'CLIP' : 'ok  '} ${row.id.padEnd(22)} fixed ${row.fixed.max.toFixed(2)} ${row.fixed.id ?? '-'} n=${String(row.fixed.count).padStart(4)} pin ${row.fixed.pinned.toFixed(2)} up ${row.fixed.upright.toFixed(2)} arm ${row.fixed.armBack.toFixed(1)}${before}`);
  }
  console.log('legacy clips:', clipped.filter(id => id !== 'idle').join(', ') || '(none)');
  console.log('fixed still inside:', rows.filter(row => row.fixed.max > 0.5).map(row => row.id).join(', ') || '(none)');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const hz = Number(process.env.CAPE_HZ || 10);
  const ids = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
  const legacy = !process.argv.includes('--fixed-only');
  console.time('cape-clip');
  const rows = await measureCapeClips({ legacy, hz, ids: ids.length ? ids : null });
  printRows(rows);
  console.timeEnd('cape-clip');
}
