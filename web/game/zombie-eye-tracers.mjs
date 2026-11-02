// Zombies-mode eye glow trails. Two additive sprites stay parented to the eye
// bones (see kino-actors). This module draws every eye's ribbon from one
// preallocated buffer: a fixed ring of world points per eye, no per-frame
// allocations, distance and frustum culls, and a quick fade on death.
//
// Cvars (client presentation):
//   cl_zombie_eyeglow        0/1
//   cl_zombie_eyeglow_color  #rrggbb, empty uses classic amber
//   cl_zombie_eyeglow_trail  seconds of trail, 0 hides it
//
// setZombieEyeRoundState({ dogs, quads, color }) shifts the palette for a
// hellhound round, a quad round, or an explicit mode colour.

export const ZOMBIE_EYE_GLOW_DEFAULT = '#ff8c1a';
const DOG_TARGET = [255, 32, 12];
const QUAD_TARGET = [206, 255, 52];
const MAX_EYES = 96;
const RING = 12;
const SEGMENTS = RING - 1;
const VERTS = MAX_EYES * SEGMENTS * 6;
const FADE_NEAR = 1500;
const FADE_FAR = 2500;
const DEATH_FADE = 0.22;

const settings = { enabled: 1, color: '', trail: 0.3, rev: 1 };
const round = { dogs: false, quads: false, color: '' };
const palette = {
  rev: 0,
  hex: [ZOMBIE_EYE_GLOW_DEFAULT, ZOMBIE_EYE_GLOW_DEFAULT, ZOMBIE_EYE_GLOW_DEFAULT, ZOMBIE_EYE_GLOW_DEFAULT],
  rgb: new Float32Array(12),
};

const hexByte = (hex, shift) => parseInt(hex.slice(shift, shift + 2), 16);
function mixHex(hex, target, t) {
  const r = hexByte(hex, 1), g = hexByte(hex, 3), b = hexByte(hex, 5);
  const ch = (c, d) => Math.max(0, Math.min(255, Math.round(c + (d - c) * t)));
  return '#' + [ch(r, target[0]), ch(g, target[1]), ch(b, target[2])].map(v => v.toString(16).padStart(2, '0')).join('');
}
function writePalette(index, hex) {
  palette.hex[index] = hex;
  palette.rgb[index * 3] = hexByte(hex, 1) / 255;
  palette.rgb[index * 3 + 1] = hexByte(hex, 3) / 255;
  palette.rgb[index * 3 + 2] = hexByte(hex, 5) / 255;
}
function rebuildPalette() {
  const base = /^#[0-9a-f]{6}$/i.test(settings.color) ? settings.color.toLowerCase() : ZOMBIE_EYE_GLOW_DEFAULT;
  writePalette(0, base);
  writePalette(1, mixHex(base, DOG_TARGET, 0.72));
  writePalette(2, mixHex(base, QUAD_TARGET, 0.72));
  writePalette(3, /^#[0-9a-f]{6}$/i.test(round.color) ? round.color.toLowerCase() : base);
  palette.rev = settings.rev;
}
function colorIndex(kind) {
  if (round.color) return 3;
  if (round.dogs) return 1;
  if (round.quads) return 2;
  return kind === 1 || kind === 2 ? kind : 0;
}
export function zombieEyeGlowColor(kind = 0) {
  if (palette.rev !== settings.rev) rebuildPalette();
  return palette.hex[colorIndex(kind)];
}

export function zombieEyeKind(name) {
  const n = String(name || '');
  if (/wolf|hellhound|(^|_)dog($|_)/i.test(n)) return 1;
  if (/quad/i.test(n)) return 2;
  return 0;
}

// Hot path: three primitives, compared and returned. No object.
export function noteZombieEyeCvars(enabled, color, trail) {
  const on = enabled === 0 ? 0 : 1;
  const hex = typeof color === 'string' ? color : '';
  const length = typeof trail === 'number' && trail > 0 ? (trail > 1 ? 1 : trail) : trail === 0 ? 0 : 0.3;
  if (on === settings.enabled && hex === settings.color && length === settings.trail) return;
  settings.enabled = on;
  settings.color = hex;
  settings.trail = length;
  settings.rev++;
}

export function setZombieEyeRoundState(state = {}) {
  const dogs = !!state.dogs;
  const quads = !!state.quads && !dogs;
  const color = typeof state.color === 'string' && /^#[0-9a-f]{6}$/i.test(state.color) ? state.color.toLowerCase() : '';
  if (dogs === round.dogs && quads === round.quads && color === round.color) return;
  round.dogs = dogs;
  round.quads = quads;
  round.color = color;
  settings.rev++;
}

const VERT = `
attribute vec4 aTint;
varying vec4 vTint;
varying vec2 vUv;
void main() {
  vTint = aTint;
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const FRAG = `
varying vec4 vTint;
varying vec2 vUv;
void main() {
  float edge = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
  float hot = smoothstep(0.5, 0.0, abs(vUv.x - 0.5));
  float ribbon = edge * (0.4 + 0.6 * hot);
  float a = vTint.a * ribbon;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vTint.rgb * (a * 1.75), 1.0);
}
`;

export function createZombieEyeTracers(THREE, scene, options = {}) {
  const nowFn = options.now || (() => performance.now());
  const positions = new Float32Array(VERTS * 3);
  const tints = new Float32Array(VERTS * 4);
  const uvs = new Float32Array(VERTS * 2);
  for (let q = 0; q < MAX_EYES * SEGMENTS; q++) {
    const i = q * 6;
    uvs[i * 2] = 0; uvs[(i + 1) * 2] = 1; uvs[(i + 2) * 2] = 1;
    uvs[(i + 3) * 2] = 0; uvs[(i + 4) * 2] = 1; uvs[(i + 5) * 2] = 0;
    for (let k = 0; k < 6; k++) uvs[(i + k) * 2 + 1] = 0.5;
  }
  const pts = new Float32Array(MAX_EYES * RING * 4);
  const head = new Uint16Array(MAX_EYES);
  const count = new Uint8Array(MAX_EYES);
  const active = new Uint8Array(MAX_EYES);
  const alive = new Uint8Array(MAX_EYES);
  const shown = new Uint8Array(MAX_EYES);
  const kindOf = new Uint8Array(MAX_EYES);
  const fade = new Float32Array(MAX_EYES);
  const ox = new Float32Array(MAX_EYES);
  const oy = new Float32Array(MAX_EYES);
  const oz = new Float32Array(MAX_EYES);
  const drawn = new Uint8Array(MAX_EYES);
  const sideX = new Float32Array(MAX_EYES);
  const sideY = new Float32Array(MAX_EYES);
  const sideZ = new Float32Array(MAX_EYES);
  const bones = new Array(MAX_EYES);
  const glows = new Array(MAX_EYES);
  const materials = new Array(MAX_EYES);
  let used = 0, lastStamp = -1, frameId = 1;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('aTint', new THREE.BufferAttribute(tints, 4).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false, fog: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'zombie-eye-trails';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 2;
  mesh.visible = false;
  scene.add(mesh);

  const proj = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const sphere = new THREE.Sphere(new THREE.Vector3(), 36);
  const local = new THREE.Vector3();
  const camRight = new THREE.Vector3();

  function slotBase(slot) { return slot * SEGMENTS * 6; }
  function hideSlot(slot) {
    const base = slotBase(slot);
    for (let i = 0; i < SEGMENTS * 6; i++) tints[(base + i) * 4 + 3] = 0;
    drawn[slot] = 0;
  }
  function writePoint(slot, index, x, y, z, t) {
    const o = (slot * RING + index) * 4;
    pts[o] = x; pts[o + 1] = y; pts[o + 2] = z; pts[o + 3] = t;
  }
  function sample(slot, x, y, z, now, trail) {
    if (!(trail > 0)) { count[slot] = 0; return; }
    if (count[slot] === 0) {
      writePoint(slot, 0, x, y, z, now);
      head[slot] = 0; count[slot] = 1; return;
    }
    const tip = head[slot];
    const o = (slot * RING + tip) * 4;
    const dist = Math.hypot(x - pts[o], y - pts[o + 1], z - pts[o + 2]);
    const interval = trail / SEGMENTS;
    if (count[slot] === 1) {
      if (dist < 0.25 && now - pts[o + 3] < interval) { writePoint(slot, tip, x, y, z, now); return; }
      const next = (tip + 1) % RING;
      writePoint(slot, next, x, y, z, now);
      head[slot] = next; count[slot] = 2; return;
    }
    writePoint(slot, tip, x, y, z, now);
    const prev = (tip - 1 + RING) % RING;
    const p = (slot * RING + prev) * 4;
    const gap = Math.hypot(x - pts[p], y - pts[p + 1], z - pts[p + 2]);
    if (now - pts[p + 3] >= interval || gap >= 3.2) {
      const next = (tip + 1) % RING;
      writePoint(slot, next, x, y, z, now);
      head[slot] = next;
      if (count[slot] < RING) count[slot]++;
    }
  }
  function vert(i, x, y, z, r, g, b, a) {
    const p = i * 3, t = i * 4;
    positions[p] = x; positions[p + 1] = y; positions[p + 2] = z;
    tints[t] = r; tints[t + 1] = g; tints[t + 2] = b; tints[t + 3] = a;
  }
  function quad(i, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, r, g, b, a0, a1 = a0) {
    vert(i, ax, ay, az, r, g, b, a0);
    vert(i + 1, bx, by, bz, r, g, b, a0);
    vert(i + 2, cx, cy, cz, r, g, b, a1);
    vert(i + 3, ax, ay, az, r, g, b, a0);
    vert(i + 4, cx, cy, cz, r, g, b, a1);
    vert(i + 5, dx, dy, dz, r, g, b, a1);
  }
  function ribbonSide(x0, y0, z0, x1, y1, z1, width, vx, vy, vz, rx, ry, rz) {
    const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5, mz = (z0 + z1) * 0.5;
    let lx = vx - mx, ly = vy - my, lz = vz - mz;
    const vl = Math.hypot(lx, ly, lz) || 1;
    lx /= vl; ly /= vl; lz /= vl;
    const tx = x1 - x0, ty = y1 - y0, tz = z1 - z0;
    const along = tx * lx + ty * ly + tz * lz;
    const fx = tx - lx * along, fy = ty - ly * along, fz = tz - lz * along;
    const fl = Math.hypot(fx, fy, fz);
    let sx, sy, sz;
    if (fl < 0.04) { sx = rx; sy = ry; sz = rz; }
    else {
      sx = fy * lz - fz * ly; sy = fz * lx - fx * lz; sz = fx * ly - fy * lx;
      const sl = Math.hypot(sx, sy, sz) || 1;
      sx /= sl; sy /= sl; sz /= sl;
    }
    local.set(sx * width, sy * width, sz * width);
  }

  function update(camera) {
    if (used === 0) { mesh.visible = false; return; }
    const stamp = nowFn();
    if (lastStamp >= 0 && stamp - lastStamp < 5) return;
    const dt = lastStamp < 0 ? 0.016 : Math.min(0.05, Math.max(0, (stamp - lastStamp) / 1000));
    lastStamp = stamp;
    frameId++;
    if (palette.rev !== settings.rev) rebuildPalette();
    const enabled = settings.enabled === 1;
    const trail = settings.trail;
    if (!camera) return;
    if (!enabled) {
      mesh.visible = false;
      for (let s = 0; s < MAX_EYES; s++) if (active[s]) {
        count[s] = 0;
        if (drawn[s]) hideSlot(s);
        const glow = glows[s];
        if (glow && glow._off !== 1) { glow._off = 1; glow._fade = 0; glow.setStrength?.(0); glow.root.visible = false; }
        const mats = materials[s];
        if (mats) for (let m = 0; m < mats.length; m++) mats[m].userData.setZombieEyeStrength?.(0);
      }
      geometry.attributes.aTint.needsUpdate = true;
      return;
    }
    const e = camera.matrixWorld.elements;
    const cx = e[12], cy = e[13], cz = e[14];
    camRight.set(e[0], e[1], e[2]);
    const rl = Math.hypot(camRight.x, camRight.y, camRight.z) || 1;
    camRight.multiplyScalar(1 / rl);
    proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(proj);
    const now = stamp / 1000;
    let any = false, dirty = false;
    for (let s = 0; s < MAX_EYES; s++) {
      if (!active[s]) continue;
      const bone = bones[s];
      if (!bone) continue;
      local.set(ox[s], oy[s], oz[s]).applyMatrix4(bone.matrixWorld);
      const x = local.x, y = local.y, z = local.z;
      if (!shown[s]) {
        count[s] = 0; fade[s] = 0;
        if (drawn[s]) { hideSlot(s); dirty = true; }
      } else {
        if (!alive[s]) fade[s] = Math.max(0, fade[s] - dt / DEATH_FADE);
        else fade[s] = 1;
        if (alive[s] || fade[s] > 0) sample(s, x, y, z, now, trail);
      }
      const dist = Math.hypot(x - cx, y - cy, z - cz);
      let distFade = dist <= FADE_NEAR ? 1 : dist >= FADE_FAR ? 0 : 1 - (dist - FADE_NEAR) / (FADE_FAR - FADE_NEAR);
      if (distFade > 0) {
        sphere.center.set(x, y, z);
        if (!frustum.intersectsSphere(sphere)) distFade = 0;
      }
      const life = shown[s] ? fade[s] : 0;
      const spriteFade = life * distFade;
      const glow = glows[s];
      if (glow) {
        if (glow._frame !== frameId) { glow._frame = frameId; glow._fade = -1; }
        if (spriteFade > glow._fade) {
          glow._fade = spriteFade;
          glow.setStrength?.(spriteFade);
          glow.root.visible = spriteFade > 0.02;
        }
        if (palette.rev === settings.rev && glow._colorRev !== settings.rev) {
          glow._colorRev = settings.rev;
          glow.setColor?.(palette.hex[colorIndex(kindOf[s])]);
        }
      }
      const mats = materials[s];
      if (mats) {
        const hex = palette.hex[colorIndex(kindOf[s])];
        const meshFade = (life * 32 + 0.5) | 0;
        for (let m = 0; m < mats.length; m++) {
          const mat = mats[m];
          mat.userData.setZombieEyeStrength?.(meshFade / 32);
          if (mat.userData._eyeRev !== settings.rev) {
            mat.userData._eyeRev = settings.rev;
            mat.userData.setZombieEyeColor?.(hex);
          }
        }
      }
      if (!(trail > 0) || life <= 0 || distFade <= 0 || count[s] < 2) {
        if (drawn[s]) { hideSlot(s); dirty = true; }
        continue;
      }
      const ci = colorIndex(kindOf[s]);
      const cr = palette.rgb[ci * 3], cg = palette.rgb[ci * 3 + 1], cb = palette.rgb[ci * 3 + 2];
      const n = count[s];
      const start = (head[s] - n + 1 + RING) % RING;
      const base = slotBase(s);
      let touched = false, visibleSeg = false;
      for (let i = 0; i < SEGMENTS; i++) {
        const vi = base + i * 6;
        if (i >= n - 1) {
          if (tints[vi * 4 + 3] !== 0) { quad(vi, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0); touched = true; }
          continue;
        }
        const i0 = (start + i) % RING, i1 = (start + i + 1) % RING;
        const p0 = (s * RING + i0) * 4, p1 = (s * RING + i1) * 4;
        const age = now - pts[p0 + 3];
        const seg = Math.hypot(pts[p1] - pts[p0], pts[p1 + 1] - pts[p0 + 1], pts[p1 + 2] - pts[p0 + 2]);
        const remain = 1 - age / trail;
        const motion = seg < 0.45 ? 0 : seg < 2.4 ? (seg - 0.45) / 1.95 : 1;
        const a = remain > 0 ? remain * remain * motion * life * distFade : 0;
        if (a < 0.004) {
          if (tints[vi * 4 + 3] !== 0) { quad(vi, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0); touched = true; }
          continue;
        }
        const along = i / (n - 1);
        const w0 = (0.16 + 1.45 * along * along) * (0.4 + 0.6 * motion);
        const w1 = (0.16 + 1.45 * Math.min(1, along + 1 / (n - 1)) ** 2) * (0.4 + 0.6 * motion);
        ribbonSide(pts[p0], pts[p0 + 1], pts[p0 + 2], pts[p1], pts[p1 + 1], pts[p1 + 2], 1, cx, cy, cz, camRight.x, camRight.y, camRight.z);
        let sx = local.x, sy = local.y, sz = local.z;
        if (sx * sideX[s] + sy * sideY[s] + sz * sideZ[s] < 0) { sx = -sx; sy = -sy; sz = -sz; }
        sideX[s] = sx; sideY[s] = sy; sideZ[s] = sz;
        const nextAge = now - pts[p1 + 3];
        const remain1 = 1 - nextAge / trail;
        const a1 = remain1 > 0 ? remain1 * remain1 * motion * life * distFade : a;
        const x0 = pts[p0], y0 = pts[p0 + 1], z0 = pts[p0 + 2], x1 = pts[p1], y1 = pts[p1 + 1], z1 = pts[p1 + 2];
        quad(vi,
          x0 - sx * w0, y0 - sy * w0, z0 - sz * w0,
          x0 + sx * w0, y0 + sy * w0, z0 + sz * w0,
          x1 + sx * w1, y1 + sy * w1, z1 + sz * w1,
          x1 - sx * w1, y1 - sy * w1, z1 - sz * w1,
          cr, cg, cb, a, a1);
        touched = true; visibleSeg = true; any = true;
      }
      drawn[s] = visibleSeg ? 1 : 0;
      if (touched) dirty = true;
    }
    mesh.visible = any;
    if (dirty) {
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.aTint.needsUpdate = true;
    }
  }

  const previous = scene.onBeforeRender;
  function hook(renderer, current, camera) {
    if (previous) previous.call(this, renderer, current, camera);
    update(camera);
  }
  scene.onBeforeRender = hook;

  function each(ids, fn) {
    if (!ids) return;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (id >= 0 && active[id]) fn(id);
    }
  }
  return {
    colorFor: zombieEyeGlowColor,
    add({ bone, x, y, z, kind = 0, glow = null, materials: mats = null }) {
      let slot = -1;
      for (let i = 0; i < MAX_EYES; i++) if (!active[i]) { slot = i; break; }
      if (slot < 0) return -1;
      active[slot] = 1; alive[slot] = 1; shown[slot] = 1; fade[slot] = 1;
      head[slot] = 0; count[slot] = 0; drawn[slot] = 0; kindOf[slot] = kind;
      ox[slot] = x; oy[slot] = y; oz[slot] = z;
      bones[slot] = bone; glows[slot] = glow; materials[slot] = mats;
      used++;
      return slot;
    },
    setAlive(ids, on) { each(ids, id => { alive[id] = on ? 1 : 0; }); },
    setShown(ids, on) {
      each(ids, id => {
        const next = on ? 1 : 0;
        if (shown[id] === next) return;
        shown[id] = next;
        if (!next) { count[id] = 0; fade[id] = 0; }
        else if (alive[id]) fade[id] = 1;
      });
    },
    free(ids) {
      let dirty = false;
      each(ids, id => {
        if (drawn[id]) { hideSlot(id); dirty = true; }
        active[id] = 0; count[id] = 0; bones[id] = null; glows[id] = null; materials[id] = null;
        used--;
      });
      if (dirty) geometry.attributes.aTint.needsUpdate = true;
    },
    update,
    dispose() {
      if (scene.onBeforeRender === hook) scene.onBeforeRender = previous;
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
      for (let i = 0; i < MAX_EYES; i++) { active[i] = 0; bones[i] = glows[i] = materials[i] = null; }
      used = 0;
    },
  };
}
