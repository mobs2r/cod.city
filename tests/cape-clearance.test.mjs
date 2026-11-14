import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../web/vendor/three/three.module.js';
import { createEmoteRetargeter, combineOperatorEmoteLibraries, OPERATOR_EMOTES } from '../web/operator-emotes.mjs';
import { fitCapeGrid, poseCapeAnchors } from '../web/loadout-cape.mjs';
import { createCapeCloth } from '../web/cape-cloth.mjs';
import { readFile } from 'node:fs/promises';
import {
  capePenetration, capeUsesCloth, clampCapeSwing, emoteCapeOverride,
  mergeCapePolicy, noteCapeCrowd, poseCapeFrame, poseCapePolicy, pushCapsule, resetCapeCrowd,
  resolveCapePoint, segmentDistance, settleCapePoints,
} from '../web/cape-clearance.mjs';

const arm = { id: 'arm-r', a: [0, -8, 56], b: [3, -16, 48], radius: 2.9, gap: 0.45, back: null };
const chest = { id: 'chest', a: [0, 0, 47], b: [0, 0, 53], radius: 5.45, gap: 0.8, back: [-1, 0, 0] };

test('arm and chest capsules push cape vertices back outside the body', () => {
  const insideArm = [1.5, -12, 52];
  assert.ok(pushCapsule(insideArm, arm) > 0);
  assert.ok(segmentDistance(insideArm, arm.a, arm.b) >= arm.radius + arm.gap - 1e-4);
  const throughChest = [4, 1, 50];
  resolveCapePoint(throughChest, [chest]);
  assert.ok(throughChest[0] < 0, 'a point inside the chest stays behind the spine');
  assert.ok(segmentDistance(throughChest, chest.a, chest.b) >= chest.radius - 1e-4);
  const behind = [-12, 2, 40];
  assert.equal(pushCapsule(behind, chest), 0);
});

test('swing clamp keeps an extreme hem on the cone and leaves a quiet drape alone', () => {
  const collar = [0, 0, 59], anchor = [-8, 0, 22], quiet = [-9, 2, 24];
  assert.equal(clampCapeSwing(quiet, collar, anchor, 0.95), 0);
  const flung = [18, 0, 30];
  assert.ok(clampCapeSwing(flung, collar, anchor, 0.4) > 0);
  const ax = anchor[0] - collar[0], ay = anchor[1] - collar[1], az = anchor[2] - collar[2];
  const px = flung[0] - collar[0], py = flung[1] - collar[1], pz = flung[2] - collar[2];
  const cos = (ax * px + ay * py + az * pz) / (Math.hypot(ax, ay, az) * Math.hypot(px, py, pz));
  assert.ok(cos >= Math.cos(0.4) - 1e-4, cos);
});

test('folded emotes tuck harder than a loose pose, and quality gates skip the solver', () => {
  const upright = poseCapePolicy({ spine4: [0, 0, 53], spinelower: [0, 0, 41], elbowL: [3, 8, 48], elbowR: [3, -8, 48] }, { up: [0, 0, 1], forward: [1, 0, 0], back: [-1, 0, 0] });
  const flat = poseCapePolicy({ spine4: [12, 0, 40], spinelower: [0, 0, 41], elbowL: [6, 8, 36], elbowR: [6, -8, 36] }, { up: [0.2, 0, 0.1], forward: [0, 0, -1], back: [0, 0, 1] });
  assert.ok(flat.tuck > upright.tuck && flat.lift > upright.lift);
  const pushup = mergeCapePolicy(upright, emoteCapeOverride('pushup'));
  assert.ok(pushup.lift >= 0.9 && pushup.swing < 0.3);
  assert.equal(emoteCapeOverride('salute'), null);
  assert.equal(capeUsesCloth({ tier: 'low' }), false);
  assert.equal(capeUsesCloth({ pointer: true }), false);
  assert.equal(capeUsesCloth({ reducedMotion: true }), false);
  assert.equal(capeUsesCloth({ staticPose: true }), false);
  assert.equal(capeUsesCloth({ crowd: 'stiff' }), false);
  assert.equal(capeUsesCloth({ tier: 'high', crowd: 'light' }), true);
  resetCapeCrowd();
  for (let i = 0; i < 6; i++) assert.equal(noteCapeCrowd(0), 'full');
  assert.equal(noteCapeCrowd(16), 'light');
  resetCapeCrowd();
  for (let i = 0; i < 8; i++) noteCapeCrowd(100);
  assert.equal(noteCapeCrowd(116), 'stiff');
});

const SPEC = [
  ['j_mainroot', 0, 0, 37], ['j_spinelower', 0, 0, 41], ['j_spineupper', 0, 0, 47], ['j_spine4', 0, 0, 53], ['j_neck', 0, 0, 58], ['j_head', 0, 0, 63],
  ['j_clavicle_le', 0, 3, 55], ['j_shoulder_le', 0, 8, 56], ['j_elbow_le', 3, 16, 48], ['j_wrist_le', 11, 19, 44],
  ['j_clavicle_ri', 0, -3, 55], ['j_shoulder_ri', 0, -8, 56], ['j_elbow_ri', 3, -16, 48], ['j_wrist_ri', 11, -19, 44],
  ['j_hip_le', 0, 4, 34], ['j_knee_le', 1, 5, 18], ['j_ankle_le', 0, 4, 4], ['j_ball_le', 3, 4, 2],
  ['j_hip_ri', 0, -4, 34], ['j_knee_ri', 1, -5, 18], ['j_ankle_ri', 0, -4, 4], ['j_ball_ri', 3, -4, 2],
];

test('every emote keeps the dev-cape sheet outside the spine, chest and arms', async () => {
  const files = ['mesh2motion-emotes.json', 'quaternius-emotes.json', 'kaykit-emotes.json', 'cmu-emotes.json', '100style-emotes.json'];
  const parts = await Promise.all(files.map(async file => JSON.parse(await readFile(new URL('../web/motion/' + file, import.meta.url), 'utf8'))));
  const target = { bones: SPEC.map(row => row[0]), bind: SPEC.map(([, x, y, z]) => [0, 0, 0, 1, x, y, z]) };
  const retarget = createEmoteRetargeter(THREE, combineOperatorEmoteLibraries(parts), target);
  const rest = fitCapeGrid([]);
  const index = new Map(target.bones.map((name, i) => [name, i]));
  const bindInv = target.bind.map(b => new THREE.Matrix4().compose(new THREE.Vector3(b[4], b[5], b[6]), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)).invert());
  const spine = new THREE.Matrix4(), neck = new THREE.Matrix4();
  const cloth = createCapeCloth(rest, { pinnedRows: 2 });
  let worst = { id: '', max: 0 };
  for (const emote of OPERATOR_EMOTES) {
    for (const u of [0.15, 0.4, 0.65, 0.9]) {
      const pose = retarget.sample(emote.id, emote.seconds * u);
      spine.multiplyMatrices(pose[index.get('j_spine4')], bindInv[index.get('j_spine4')]);
      neck.multiplyMatrices(pose[index.get('j_neck')], bindInv[index.get('j_neck')]);
      const anchors = poseCapeAnchors(THREE, rest, spine, neck);
      const joints = {};
      for (const [key, bone] of [['mainroot', 'j_mainroot'], ['spinelower', 'j_spinelower'], ['spineupper', 'j_spineupper'], ['spine4', 'j_spine4'], ['neck', 'j_neck'], ['clavicleL', 'j_clavicle_le'], ['shoulderL', 'j_shoulder_le'], ['elbowL', 'j_elbow_le'], ['wristL', 'j_wrist_le'], ['clavicleR', 'j_clavicle_ri'], ['shoulderR', 'j_shoulder_ri'], ['elbowR', 'j_elbow_ri'], ['wristR', 'j_wrist_ri']]) {
        const e = pose[index.get(bone)].elements;
        joints[key] = [e[12], e[13], e[14]];
      }
      const frame = poseCapeFrame({ anchors, joints, emote: emote.id, columns: 24, rows: 32, pinnedRows: 2 });
      cloth.reset(anchors);
      cloth.step(1 / 60, anchors, { time: emote.seconds * u, collide: frame.collide, iterations: 3 });
      settleCapePoints(cloth.points, frame.collide, { columns: 24, pinnedRows: 2 });
      const pen = capePenetration(cloth.points, frame.capsules, { skipPinned: -1, width: 25 });
      if (pen.max > worst.max) worst = { id: emote.id, max: pen.max, bone: pen.id };
      assert.ok(pen.max < 0.35, `${emote.id} @ ${u} penetrates ${pen.id} by ${pen.max.toFixed(2)}`);
    }
  }
  assert.ok(worst.max < 0.35, worst);
});
