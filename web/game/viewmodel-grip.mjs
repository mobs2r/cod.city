// Procedural first-person arms used when the retail viewhands mesh is absent.
// Proportions follow a gloved hand on the weapon grip: upper arm, forearm,
// a flat palm, and separate proximal/middle/distal bones per finger so the
// digits wrap the gun instead of a single tube. Retail clips replace this
// the moment a usable viewhands model is resident. No downloaded art.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const FINGER_SPREAD = [
  { finger: 'index', spread: -1.5 },
  { finger: 'mid', spread: -0.5 },
  { finger: 'ring', spread: 0.5 },
  { finger: 'pinky', spread: 1.5 },
];
const SEGMENT_LENGTH = [0.64, 0.5, 0.4];
const SEGMENT_RADIUS = [0.2, 0.168, 0.138];

export function viewmodelGripAnchors(bounds, out = null) {
  const min = bounds?.min ?? { x: 5, y: -1, z: -11 }, max = bounds?.max ?? { x: 19, y: 1, z: 0 };
  const length = Math.max(7, max.x - min.x), depth = Math.max(4, max.z - min.z);
  // The near receiver/grip is frequently below the view frustum in ADS.
  // Present the wrists where the weapon remains visible, then let its depth
  // occlude the fingers. Compact pistols need less lateral separation.
  const rear = min.x + length * .58, front = min.x + length * .83;
  const underside = clamp(min.z + depth * .48, -5.5, -3.5);
  const side = max.y - min.y < 1.6 ? 1 : 1.8;
  const right = out?.right ?? [0, 0, 0];
  const left = out?.left ?? [0, 0, 0];
  right[0] = rear; right[1] = min.y - side; right[2] = underside - .35;
  left[0] = front; left[1] = max.y + side; left[2] = underside + .2;
  if (out) return out;
  return { right, left };
}

// Curl in radians. The firing hand closes on the shot; the support hand
// opens for a reload; sprint tucks both fists. Driven by the weapon action
// the viewmodel state machine already chose.
export function fingerCurl(action, aim = 0, clipTime = 0, side = 'right') {
  const aimCurl = (side === 'left' ? 0.46 : 0.82) + Math.max(0, Math.min(1, aim)) * 0.16;
  if (action === 'fire' || action === 'ads_fire' || action === 'lastshot') return aimCurl + Math.exp(-Math.max(0, clipTime) * 16) * 0.42;
  if (action === 'reload' || action === 'reload_empty') return side === 'left' ? 0.14 : aimCurl;
  if (action === 'sprint' || action === 'empty_sprint') return aimCurl + 0.38;
  if (action === 'pullout' || action === 'putaway' || action === 'first_raise') return 0.28 + aimCurl * 0.25;
  return aimCurl;
}

export function createViewmodelGrip(THREE, { gloveMap = null, sleeveMap = null, gloveColor = {}, sleeveColor = {}, tint } = {}) {
  const root = new THREE.Group(), resources = [];
  root.name = 'cod-city-fallback-grip';
  const material = (map, color, custom, part, name) => {
    const value = new THREE.MeshLambertMaterial({ map, color: map ? 0xffffff : color, depthTest: true, depthWrite: true });
    value.name = name;
    value.userData.viewmodelPart = part;
    if (custom) tint?.(value, custom);
    resources.push(value);
    return value;
  };
  const sleeveMat = material(sleeveMap, 0x6b5b48, sleeveColor, 'uniform', 'viewmodel_sleeve');
  const gloveMat = material(gloveMap, 0x3e4a40, gloveColor, 'gloves', 'viewmodel_glove');
  const fingerMat = material(gloveMap, 0x4a564c, gloveColor, 'gloves', 'viewmodel_glove_finger');
  const tipMat = material(gloveMap, 0x2c3832, gloveColor, 'gloves', 'viewmodel_glove_tip');
  const tube = new THREE.CylinderGeometry(1, 1, 1, 12);
  const palmGeo = new THREE.BoxGeometry(1, 1, 1);
  const knuckleGeo = new THREE.SphereGeometry(1, 10, 8);
  resources.push(tube, palmGeo, knuckleGeo);
  const up = new THREE.Vector3(0, 1, 0);
  const hands = [];

  function addSegment(parent, mat) {
    const bone = new THREE.Bone();
    parent.add(bone);
    const mesh = new THREE.Mesh(tube, mat);
    mesh.userData.proceduralHand = true;
    mesh.frustumCulled = false;
    bone.add(mesh);
    return bone;
  }

  // `from` and `to` are in grip-root space. The hand group sits at the root
  // origin, so a bone parented to the group uses those numbers directly. A
  // bone parented to another bone converts through that parent's world pose.
  // Scratch vectors are reused every frame. placeSegment copies its inputs
  // before writing, so callers may pass these same objects.
  const start = new THREE.Vector3(), end = new THREE.Vector3(), direction = new THREE.Vector3();
  const parentQuat = new THREE.Quaternion(), parentPos = new THREE.Vector3();
  const worldStart = new THREE.Vector3(), worldDir = new THREE.Vector3(), inverse = new THREE.Quaternion();
  const shoulder = new THREE.Vector3(), elbow = new THREE.Vector3(), wristPoint = new THREE.Vector3();
  const across = new THREE.Vector3(), bendAxis = new THREE.Vector3(), zAxis = new THREE.Vector3(0, 0, 1);
  const point = new THREE.Vector3(), next = new THREE.Vector3(), fingerDir = new THREE.Vector3();
  const thumbPoint = new THREE.Vector3(), thumbDir = new THREE.Vector3(), thumbAxis = new THREE.Vector3();
  const shifted = [0, 0, 0];
  function placeSegment(bone, from, to, radius) {
    start.copy(from);
    end.copy(to);
    direction.copy(end).sub(start);
    const length = Math.max(0.04, direction.length());
    direction.multiplyScalar(1 / length);
    if (bone.parent?.isBone) {
      bone.parent.updateMatrixWorld(true);
      bone.parent.getWorldQuaternion(parentQuat);
      bone.parent.getWorldPosition(parentPos);
      worldStart.copy(start);
      root.localToWorld(worldStart);
      worldDir.copy(direction).transformDirection(root.matrixWorld);
      inverse.copy(parentQuat).invert();
      bone.position.copy(worldStart.sub(parentPos).applyQuaternion(inverse));
      bone.quaternion.setFromUnitVectors(up, worldDir.applyQuaternion(inverse).normalize());
    } else {
      bone.position.copy(start);
      bone.quaternion.setFromUnitVectors(up, direction);
    }
    bone.scale.set(1, 1, 1);
    const mesh = bone.children[0];
    mesh.scale.set(radius, length, radius);
    mesh.position.set(0, length * 0.5, 0);
    bone.updateMatrixWorld(true);
  }

  function buildHand(side) {
    const group = new THREE.Group();
    group.name = side === 'right' ? 'hand_ri' : 'hand_le';
    root.add(group);
    const tag = side === 'right' ? 'ri' : 'le';
    const upper = addSegment(group, sleeveMat); upper.name = `j_shoulder_${tag}`;
    const fore = addSegment(group, sleeveMat); fore.name = `j_elbow_${tag}`;
    const wrist = new THREE.Bone(); wrist.name = `j_wrist_${tag}`; group.add(wrist);
    const palm = new THREE.Mesh(palmGeo, gloveMat);
    palm.userData.proceduralHand = true;
    palm.frustumCulled = false;
    wrist.add(palm);
    const fingers = FINGER_SPREAD.map(({ finger }) => {
      let parent = wrist;
      return [0, 1, 2].map(joint => {
        const bone = addSegment(parent, joint === 2 ? tipMat : fingerMat);
        bone.name = `j_${finger}_${tag}_${joint}`;
        parent = bone;
        return bone;
      });
    });
    let thumbParent = wrist;
    const thumb = [0, 1].map(joint => {
      const bone = addSegment(thumbParent, joint === 1 ? tipMat : fingerMat);
      bone.name = `j_thumb_${tag}_${joint}`;
      thumbParent = bone;
      return bone;
    });
    const knuckles = FINGER_SPREAD.map(() => {
      const mesh = new THREE.Mesh(knuckleGeo, fingerMat);
      mesh.userData.proceduralHand = true;
      mesh.frustumCulled = false;
      wrist.add(mesh);
      return mesh;
    });
    if (side === 'right') {
      const weapon = new THREE.Bone();
      weapon.name = 'tag_weapon';
      wrist.add(weapon);
    }
    hands.push({ side, upper, fore, wrist, palm, fingers, thumb, knuckles });
  }

  buildHand('right');
  buildHand('left');

  function placeHand(hand, anchor, curl, action, clipTime) {
    const sign = hand.side === 'right' ? -1 : 1;
    const drop = action === 'sprint' || action === 'empty_sprint' ? 2.4 : action === 'pullout' || action === 'putaway' || action === 'first_raise' ? 1.3 : 0;
    const kick = (action === 'fire' || action === 'ads_fire' || action === 'lastshot') ? Math.exp(-Math.max(0, clipTime) * 16) : 0;
    const reload = action === 'reload' || action === 'reload_empty';
    shifted[0] = anchor[0] - kick * 0.7 - (reload ? (hand.side === 'left' ? 1.1 : 0) : 0);
    shifted[1] = anchor[1];
    shifted[2] = anchor[2] - drop - kick * 0.28 - (reload ? (hand.side === 'left' ? 1.8 : 0) : 0);
    shoulder.set(clamp(shifted[0] - 8.6, 1.2, 8), shifted[1] + sign * 4.1, shifted[2] - 6.8);
    elbow.set(shifted[0] - 4.4, shifted[1] + sign * 2.15, shifted[2] - 2.6);
    wristPoint.set(shifted[0] - 1.15, shifted[1] + sign * 0.42, shifted[2] - 0.72);
    placeSegment(hand.upper, shoulder, elbow, 0.9);
    placeSegment(hand.fore, elbow, wristPoint, 0.66);
    hand.wrist.position.copy(wristPoint);
    hand.wrist.quaternion.identity();
    hand.wrist.scale.set(1, 1, 1);
    hand.wrist.updateMatrixWorld(true);
    hand.palm.position.set(0.15, sign * -0.05, 0.05);
    hand.palm.scale.set(1.55, 1.05, 0.58);
    hand.palm.rotation.set(0.25 * -sign, 0.35, 0);
    across.set(0.12, -sign * 0.62, 0.22).normalize();
    bendAxis.crossVectors(across, zAxis).normalize();
    FINGER_SPREAD.forEach(({ spread }, index) => {
      point.set(shifted[0] + spread * 0.16, shifted[1] + sign * 0.08, shifted[2] + 0.28);
      fingerDir.copy(across);
      hand.knuckles[index].position.copy(point).sub(wristPoint);
      hand.knuckles[index].scale.setScalar(0.16);
      for (let segment = 0; segment < 3; segment++) {
        if (segment) fingerDir.applyAxisAngle(bendAxis, curl * (segment === 1 ? 0.9 : 1.05));
        next.copy(point).addScaledVector(fingerDir, SEGMENT_LENGTH[segment]);
        placeSegment(hand.fingers[index][segment], point, next, SEGMENT_RADIUS[segment]);
        point.copy(next);
      }
    });
    thumbPoint.set(shifted[0] - 0.55, shifted[1] + sign * 0.15, shifted[2] + 0.18);
    thumbDir.set(0.35, -sign * 0.55, 0.45).normalize();
    thumbAxis.crossVectors(thumbDir, zAxis).normalize();
    for (let segment = 0; segment < 2; segment++) {
      if (segment) thumbDir.applyAxisAngle(thumbAxis, curl * 0.7);
      next.copy(thumbPoint).addScaledVector(thumbDir, segment === 0 ? 0.58 : 0.46);
      placeSegment(hand.thumb[segment], thumbPoint, next, segment === 0 ? 0.22 : 0.17);
      thumbPoint.copy(next);
    }
    const weapon = hand.wrist.getObjectByName('tag_weapon');
    if (weapon) {
      weapon.position.set(0.2, -sign * 0.15, 0.12);
      weapon.quaternion.identity();
    }
  }

  const box = new THREE.Box3(), corner = new THREE.Vector3(), inv = new THREE.Quaternion();
  const anchors = { right: [0, 0, 0], left: [0, 0, 0] };
  const curlState = { right: 0, left: 0, action: 'idle' };
  return {
    root,
    setAim(aim, sourceMeshes, viewRoot, viewOffset, weaponMeshes = [], frame = {}) {
      for (const mesh of sourceMeshes) mesh.visible = false;
      const offset = viewRoot.parent?.position ?? { x: viewOffset[0], y: viewOffset[1], z: viewOffset[2] };
      inv.copy(viewRoot.quaternion).invert();
      root.position.set(-offset.x - viewRoot.position.x, -offset.y - viewRoot.position.y, -offset.z - viewRoot.position.z).applyQuaternion(inv);
      root.quaternion.copy(inv);
      box.makeEmpty();
      for (const mesh of weaponMeshes) {
        if (!mesh?.geometry) continue;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const bounds = mesh.geometry.boundingBox;
        for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
          corner.set(x, y, z).applyMatrix4(mesh.matrixWorld); box.expandByPoint(corner);
        }
      }
      viewmodelGripAnchors(box.isEmpty() ? null : box, anchors);
      root.updateMatrixWorld(true);
      const action = frame?.action ?? 'idle';
      const clipTime = Number.isFinite(frame?.clipTime) ? frame.clipTime : 0;
      const rightCurl = fingerCurl(action, aim, clipTime, 'right');
      const leftCurl = fingerCurl(action, aim, clipTime, 'left');
      for (const hand of hands) placeHand(hand, hand.side === 'right' ? anchors.right : anchors.left, hand.side === 'right' ? rightCurl : leftCurl, action, clipTime);
      root.userData.anchors = anchors;
      curlState.right = rightCurl; curlState.left = leftCurl; curlState.action = action;
      root.userData.curl = curlState;
      root.updateMatrixWorld(true);
    },
    dispose() { root.removeFromParent(); for (const item of resources) item.dispose(); },
  };
}
