// World-space shells, tracers, and the short muzzle light. Render offsets only.
import { addKick, ejectsShell, kickImpulse, shellSpawn, stepKick, tracerSegment } from './feel-presentation.mjs';

export function createFeelLayer(THREE, scene) {
  const shellGeo = new THREE.BoxGeometry(0.55, 0.22, 1.35);
  const shellMat = new THREE.MeshBasicMaterial({ color: 0xd6b15e });
  const worldFlash = new THREE.PointLight(0xffc070, 0, 260, 2);
  scene.add(worldFlash);
  const shells = [];
  const tracers = [];
  let kick = { view: 0, cam: 0 };
  const basisPos = [0, 0, 0], basisFwd = [0, 0, 0];
  let basis = null;

  function noteBasis(position, forward) {
    if (!(position?.length >= 3) || !(forward?.length >= 3)) return;
    basisPos[0] = position[0]; basisPos[1] = position[1]; basisPos[2] = position[2];
    basisFwd[0] = forward[0]; basisFwd[1] = forward[1]; basisFwd[2] = forward[2];
    basis = { position: basisPos, forward: basisFwd };
  }
  function impulse(weapon, enabled) {
    if (enabled) kick = addKick(kick, kickImpulse(weapon));
  }
  function decay(dt) { kick = stepKick(kick, dt); }
  function shell(weapon, enabled, shot) {
    const pose = shot?.origin?.length >= 3 && shot?.dir?.length >= 3 ? { position: shot.origin, forward: shot.dir } : basis;
    if (!enabled || !ejectsShell(weapon) || !pose || shells.length > 14) return;
    const spawn = shellSpawn(pose);
    if (!spawn) return;
    const mesh = new THREE.Mesh(shellGeo, shellMat);
    mesh.position.set(...spawn.origin);
    mesh.userData.velocity = new THREE.Vector3(...spawn.velocity);
    mesh.userData.spin = spawn.spin;
    mesh.userData.life = 0.85;
    scene.add(mesh);
    shells.push(mesh);
  }
  function tracer(shot, enabled, fallback = {}) {
    if (!enabled || tracers.length > 16) return;
    const segment = tracerSegment(shot, fallback);
    if (!segment) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([...segment.start, ...segment.end], 3));
    const material = new THREE.LineBasicMaterial({ color: segment.color, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
    const line = new THREE.Line(geometry, material);
    line.frustumCulled = false;
    line.userData.life = 0.07;
    line.userData.span = 0.07;
    scene.add(line);
    tracers.push(line);
  }
  function update(dt) {
    for (let i = shells.length - 1; i >= 0; i--) {
      const mesh = shells[i];
      mesh.userData.life -= dt;
      mesh.userData.velocity.z -= 520 * dt;
      mesh.position.addScaledVector(mesh.userData.velocity, dt);
      mesh.rotation.x += mesh.userData.spin * dt;
      mesh.rotation.z += mesh.userData.spin * 0.6 * dt;
      if (mesh.userData.life <= 0) { scene.remove(mesh); shells.splice(i, 1); }
    }
    for (let i = tracers.length - 1; i >= 0; i--) {
      const line = tracers[i];
      line.userData.life -= dt;
      line.material.opacity = Math.max(0, line.userData.life / line.userData.span);
      if (line.userData.life <= 0) {
        scene.remove(line);
        line.geometry.dispose();
        line.material.dispose();
        tracers.splice(i, 1);
      }
    }
  }
  function dispose() {
    for (const mesh of shells) scene.remove(mesh);
    for (const line of tracers) { scene.remove(line); line.geometry.dispose(); line.material.dispose(); }
    scene.remove(worldFlash);
    shellGeo.dispose();
    shellMat.dispose();
    shells.length = 0;
    tracers.length = 0;
  }
  return { worldFlash, noteBasis, impulse, decay, shell, tracer, update, dispose, get kick() { return kick; } };
}
