// Camera-space fallback for packs without usable retail viewhands. Both hands
// follow the rendered weapon bounds in hip and ADS, rather than fixed points
// beside the sight. The selected soldier's glove/sleeve maps tint it.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function viewmodelGripAnchors(bounds) {
  const min = bounds?.min ?? { x: 5, y: -1, z: -11 }, max = bounds?.max ?? { x: 19, y: 1, z: 0 };
  const length = Math.max(7, max.x - min.x), depth = Math.max(4, max.z - min.z);
  // The near receiver/grip is frequently below the view frustum in ADS.
  // Present the wrists where the weapon remains visible, then let its depth
  // occlude the fingers. Compact pistols need less lateral separation.
  const rear = min.x + length * .58, front = min.x + length * .83;
  const underside = clamp(min.z + depth * .48, -5.5, -3.5);
  const side = max.y - min.y < 1.6 ? 1 : 1.8;
  return {
    right: [rear, min.y - side, underside - .35],
    left: [front, max.y + side, underside + .2],
  };
}

export function createViewmodelGrip(THREE, { gloveMap = null, sleeveMap = null, gloveColor = {}, sleeveColor = {}, tint } = {}) {
  const root = new THREE.Group(), resources = [];
  root.name = 'cod-city-fallback-grip';
  const material = (map, color, custom) => {
    const value = new THREE.MeshLambertMaterial({ map, color, depthTest: true, depthWrite: true });
    if (custom) tint?.(value, custom);
    resources.push(value);
    return value;
  };
  const sleeve = material(sleeveMap, sleeveMap ? 0xffffff : 0x383c38, sleeveColor);
  const glove = material(gloveMap, gloveMap ? 0xffffff : 0x242a28, gloveColor);
  const tubeGeo = new THREE.CylinderGeometry(1, 1, 1, 10), palmGeo = new THREE.SphereGeometry(1, 12, 10);
  resources.push(tubeGeo, palmGeo);
  const up = new THREE.Vector3(0, 1, 0), from = new THREE.Vector3(), to = new THREE.Vector3();
  const segment = (group, mat, radius) => {
    const mesh = new THREE.Mesh(tubeGeo, mat); group.add(mesh);
    return (a, b) => {
      from.set(...a); to.set(...b); const direction = to.clone().sub(from);
      mesh.position.copy(from).add(to).multiplyScalar(.5);
      mesh.quaternion.setFromUnitVectors(up, direction.clone().normalize());
      mesh.scale.set(radius, direction.length(), radius);
    };
  };
  const hand = side => {
    const group = new THREE.Group(); root.add(group);
    const arm = segment(group, sleeve, 1.05), cuff = segment(group, glove, .94);
    const palm = new THREE.Mesh(palmGeo, glove); palm.scale.set(1.3, .85, .78); group.add(palm);
    const fingers = Array.from({ length: 4 }, () => segment(group, glove, .22));
    const thumb = segment(group, glove, .32);
    return anchor => {
      const sign = side === 'right' ? -1 : 1;
      const shoulder = [clamp(anchor[0] - 8, 2.5, 7), anchor[1] + sign * 3.4, -12.5];
      const wrist = [anchor[0] - 1.25, anchor[1] + sign * .5, anchor[2] - 1.15];
      arm(shoulder, wrist);
      cuff(wrist, [anchor[0] - .3, anchor[1], anchor[2] - .25]);
      palm.position.set(...anchor);
      for (let i = 0; i < fingers.length; i++) {
        const x = anchor[0] + (i - 1.5) * .44;
        fingers[i]([x, anchor[1] - sign * .15, anchor[2] + .22], [x + .25, anchor[1] - sign * 1.05, anchor[2] + .53]);
      }
      thumb([anchor[0] - .55, anchor[1], anchor[2] + .25], [anchor[0] - .1, anchor[1] - sign * .8, anchor[2] + .5]);
    };
  };
  const placeRight = hand('right'), placeLeft = hand('left');
  const box = new THREE.Box3(), corner = new THREE.Vector3();
  return {
    root,
    setAim(_aim, sourceMeshes, viewRoot, viewOffset, weaponMeshes = []) {
      for (const mesh of sourceMeshes) mesh.visible = false;
      const offset = viewRoot.parent?.position ?? { x: viewOffset[0], y: viewOffset[1], z: viewOffset[2] };
      const inv = viewRoot.quaternion.clone().invert();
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
      const anchors = viewmodelGripAnchors(box.isEmpty() ? null : box);
      placeRight(anchors.right); placeLeft(anchors.left);
      root.userData.anchors = anchors;
    },
    dispose() { root.removeFromParent(); for (const item of resources) item.dispose(); },
  };
}
