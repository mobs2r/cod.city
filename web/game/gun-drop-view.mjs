// Dropped guns live in the world scene. The viewmodel is drawn afterwards with
// the depth buffer cleared, and the HUD is DOM, so a mesh outline stays under both.
// The glow is an inverted hull on the gun itself: depth-tested, so it cannot show through walls.
import { readCvars } from './client-cvars.mjs';
import { gunOutlineStrength } from './gun-drops.mjs';

const SHELL = 0x8cc6f2;

export function applyCarryLook(root, cosmetic = {}) {
  if (!root?.traverse) return;
  const wear = Number.isFinite(cosmetic.wear) ? Math.min(1, Math.max(0, cosmetic.wear)) : 0;
  const seed = Number.isFinite(cosmetic.seed) ? Math.min(1000, Math.max(0, cosmetic.seed)) : 0;
  const tint = ((Math.round(seed) % 17) - 8) / 80;
  root.traverse(obj => {
    if (!obj.isMesh || obj.userData?.gunShell) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of list) {
      if (!material?.color) continue;
      if (!material.userData.baseColor) {
        material.userData.baseColor = material.color.clone();
        material.userData.baseRough = Number.isFinite(material.roughness) ? material.roughness : 0.78;
      }
      material.color.copy(material.userData.baseColor);
      material.color.offsetHSL(tint, 0, -wear * 0.28);
      if ('roughness' in material) material.roughness = Math.min(1, material.userData.baseRough + wear * 0.4);
    }
  });
}

function shellsFor(THREE, root) {
  const shells = [];
  root.traverse(obj => {
    if (!obj.isMesh || obj.userData?.gunShell) return;
    const material = new THREE.MeshBasicMaterial({
      color: SHELL, side: THREE.BackSide, transparent: true, opacity: 0.85,
      depthTest: true, depthWrite: false,
    });
    const shell = new THREE.Mesh(obj.geometry, material);
    shell.userData.gunShell = true;
    shell.scale.setScalar(1.035);
    shell.renderOrder = obj.renderOrder || 0;
    shell.frustumCulled = false;
    obj.add(shell);
    shells.push(shell);
  });
  return shells;
}

function outlineOn(now) {
  outlineOn.cache ??= { at: -1e9, on: true };
  if (now - outlineOn.cache.at < 400) return outlineOn.cache.on;
  let on = true;
  try { on = readCvars().cl_gun_outline !== 0; } catch { on = true; }
  outlineOn.cache = { at: now, on };
  return on;
}

export function createGunDropView({ THREE, scene, loadGun, trace = null, players = () => [], now = () => performance.now() }) {
  const shown = new Map();
  let disposed = false;
  function remove(id) {
    const entry = shown.get(id);
    if (!entry) return;
    shown.delete(id);
    entry.group?.removeFromParent();
    entry.shells?.forEach(shell => shell.material.dispose());
    try { entry.dispose?.(); } catch { /* rig already released */ }
  }
  return {
    sync(drops, camera) {
      if (disposed || !camera?.position || !camera?.forward) return;
      const live = new Set();
      const glow = outlineOn(now());
      const blockers = [];
      for (const person of players() ?? []) {
        const p = person?.position;
        if (!p || person.you) continue;
        blockers.push({ mins: [p[0] - 16, p[1] - 16, p[2]], maxs: [p[0] + 16, p[1] + 16, p[2] + 72] });
      }
      for (const drop of drops ?? []) {
        if (!drop?.id) continue;
        live.add(drop.id);
        let entry = shown.get(drop.id);
        if (!entry) {
          entry = { id: drop.id, group: null, shells: [], promise: null };
          shown.set(drop.id, entry);
          entry.promise = Promise.resolve().then(() => loadGun(drop)).then(loaded => {
            if (disposed || shown.get(drop.id) !== entry || !loaded?.root) { loaded?.dispose?.(); return; }
            const group = new THREE.Group();
            group.add(loaded.root);
            entry.shells = shellsFor(THREE, loaded.root);
            applyCarryLook(loaded.root, drop.cosmetic ?? drop);
            scene.add(group);
            entry.group = group;
            entry.dispose = loaded.dispose;
          }).catch(() => { if (shown.get(drop.id) === entry) shown.delete(drop.id); });
        }
        const group = entry.group;
        if (!group) continue;
        group.position.set(drop.origin[0], drop.origin[1], drop.origin[2]);
        const angles = drop.angles ?? [0, 0, 0];
        group.rotation.set(angles[0] || 0, angles[1] || 0, angles[2] || 0);
        const fade = Number.isFinite(drop.fade) ? Math.min(1, Math.max(0, drop.fade)) : 0;
        const scale = Math.max(0.08, 1 - fade * 0.72);
        group.scale.setScalar(scale);
        const strength = glow ? gunOutlineStrength({
          eye: camera.position, forward: camera.forward, fov: camera.fov ?? 75, aspect: camera.aspect ?? (16 / 9),
          target: drop.origin, trace, blockers,
        }) : 0;
        const opacity = strength * (1 - fade);
        for (const shell of entry.shells) {
          shell.visible = opacity > 0.04;
          shell.material.opacity = opacity;
        }
      }
      for (const id of [...shown.keys()]) if (!live.has(id)) remove(id);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const id of [...shown.keys()]) remove(id);
    },
  };
}
