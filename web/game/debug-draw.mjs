// Cheat overlays: grenade paths, the landing mark, and clip boxes.
// Mode 1 is a translucent box. Mode 2 is the edges. Lines stay bright so a
// Wii pointer and a low pixel ratio can still read them.

export function createDebugDraw(THREE, scene) {
  const group = new THREE.Group();
  group.name = 'cod-debug-draw';
  group.frustumCulled = false;
  scene.add(group);
  const owned = [];
  const drop = object => {
    object.geometry?.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) material?.dispose();
  };
  return {
    clear() {
      for (const object of owned) { group.remove(object); drop(object); }
      owned.length = 0;
    },
    path(points, { color = 0xffb15a, dashed = false } = {}) {
      if (!points || points.length < 2) return;
      const drawn = dashed ? points.filter((_, index) => Math.floor(index / 2) % 2 === 0) : points;
      if (drawn.length < 2) return;
      const geometry = new THREE.BufferGeometry().setFromPoints(drawn.map(p => new THREE.Vector3(p[0], p[1], p[2])));
      const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 }));
      line.frustumCulled = false;
      group.add(line); owned.push(line);
    },
    marker(point, color = 0x9fd0ff) {
      if (!point) return;
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(8, 10, 8), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }));
      mesh.position.set(point[0], point[1], point[2]);
      group.add(mesh); owned.push(mesh);
    },
    box(mins, maxs, { color = 0xff8a3d, mode = 1 } = {}) {
      const size = [0, 1, 2].map(i => Math.max(0.5, maxs[i] - mins[i]));
      const center = [0, 1, 2].map(i => (mins[i] + maxs[i]) * 0.5);
      const geometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
      const object = mode === 2
        ? new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color }))
        : new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.33, depthWrite: false }));
      if (mode === 2) geometry.dispose();
      object.position.set(center[0], center[1], center[2]);
      object.frustumCulled = false;
      group.add(object); owned.push(object);
    },
    dispose() { this.clear(); scene.remove(group); },
  };
}
