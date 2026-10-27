export const CAPE_COLORS = Object.freeze({ crimson: '#8c1f3f', midnight: '#1f2b4d', neon: '#00e5ff', money: '#2e7d32', gilded: '#d4af37', 'lava-lamp': '#ff2d95', ectoplasm: '#39ff14', 'black-budget': '#0d0d0d', 'developer-spectrum': '#ffffff' });
import { createCapeCloth } from './cape-cloth.mjs';
import { CAPE_BONES, poseCapeFrame, settleCapePoints, capeUsesCloth, noteCapeCrowd } from './cape-clearance.mjs';
import { currentFeel, liveHints } from './game/feel-settings.mjs';
export const spectrumHue = (row, seconds = 0) => ((row * .8 + seconds / 18) % 1 + 1) % 1;
const COLUMNS = 24, ROWS = 32;
function capeShape(column, row) {
  const edge = column * 2 - 1;
  const collar = Math.max(0, 1 - row / .18);
  const flare=Math.min(1,row/.18),hem = Math.max(0, (row - .65) / .35) ** 3, halfWidth = 4.4 + 7.1 * (flare*flare*(3-2*flare)) + .8 * Math.sin(row * Math.PI * .72);
  return [-6 - row * 2 + collar, edge * halfWidth, 59.5 - row * 38.5 + hem * (2 * Math.abs(edge) ** 4 + .32 * Math.cos(edge * Math.PI * 2.4))];
}
export function capeDeformation(column, row, time = 0) {
  if (row <= .22) return [0,0,0];
  const edge = column * 2 - 1, t = Math.min(1, (row - .22) / .3), free = t * t * (3 - 2 * t);
  const folds = (Math.cos(edge * Math.PI * 3.4 + row * .8) + 1) * .5;
  return [-free * ((.65 + row * 1.05) * folds + row * .65 * (1 + Math.sin(time * 1.05 - row * 3.1 + edge * .9)) * .5), free * row ** 2 * (.3 * Math.sin(time * .7 - row * 2.3) + .09 * Math.sin(time * 1.8 + edge * 3)), free * row ** 3 * .16 * Math.sin(time * 1.2 + edge * 2 - row * 3)];
}
export function capePoint(column, row, time = 0) {
  const point = capeShape(column, row), motion = capeDeformation(column, row, time);
  return point.map((value, axis) => value + motion[axis]);
}
export function clothWeaveData(size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const warp = Math.cos(x * Math.PI / 2), weft = Math.cos(y * Math.PI / 2), grain = ((x * 73 + y * 151 + x * y * 13) % 17) - 8;
    const value = Math.round(229 + warp * 8 + weft * 6 + (Math.floor(x / 2) + Math.floor(y / 2)) % 2 * 4 + grain * .55), i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = value; data[i + 3] = 255;
  }
  return data;
}
export function fitCapePoint(point, surfaces) {
  let back = Infinity;
  // Intersect the actual triangles along the back-to-front axis rather than
  // using nearby vertices (which incorrectly include shoulders and belt gear).
  for (const surface of surfaces) for(let i=0;i+8<surface.positions.length;i+=9){
    const p=surface.positions, ay=p[i+1],az=p[i+2],by=p[i+4],bz=p[i+5],cy=p[i+7],cz=p[i+8];
    const denominator=(bz-cz)*(ay-cy)+(cy-by)*(az-cz);if(Math.abs(denominator)<1e-8)continue;
    const a=((bz-cz)*(point[1]-cy)+(cy-by)*(point[2]-cz))/denominator;
    const b=((cz-az)*(point[1]-cy)+(ay-cy)*(point[2]-cz))/denominator,c=1-a-b;
    if(a>=-1e-6&&b>=-1e-6&&c>=-1e-6)back=Math.min(back,a*p[i]+b*p[i+3]+c*p[i+6]-.65);
  }
  if(Number.isFinite(back))return [back,point[1],point[2]];
  for (const surface of surfaces) for (let i = 0; i < surface.positions.length; i += 3) {
    if (Math.abs(surface.positions[i + 1] - point[1]) <= 2 && Math.abs(surface.positions[i + 2] - point[2]) <= 2.5) back = Math.min(back, surface.positions[i] - .8);
  }
  // Fit INWARD as well as outward. Removed backpack/belt geometry must not
  // leave an invisible clearance shell holding the cape away from the torso.
  return [Number.isFinite(back) ? back : point[0], point[1], point[2]];
}
export function fitCapeGrid(surfaces, columns = COLUMNS, rows = ROWS) {
  let rest = Array.from({ length:(columns + 1) * (rows + 1) }, (_, i) => {
    const row = Math.floor(i / (columns + 1)) / rows;
    return fitCapePoint(capeShape(i % (columns + 1) / columns, row), surfaces);
  });
  // One smooth shoulder yoke, not a collection of individually displaced vertices.
  // Whole rows clear the outfit uniformly; the top edge stays straight across both shoulders.
  const shoulderRows = Math.ceil(rows * .12);
  for (let r = 0; r <= shoulderRows; r++) {
    const start = r * (columns + 1);
    const back = Math.min(...rest.slice(start, start + columns + 1).map(p => p[0])) - .45;
    for (let c = 0; c <= columns; c++) rest[start + c][0] = back;
  }
  // The yoke is one continuous drape: no stairs at changes in sampled anatomy.
  const limits=Array.from({length:shoulderRows+1},(_,r)=>rest[r*(columns+1)][0]);
  let top=limits[0],slope=(limits[shoulderRows]-top)/shoulderRows;
  for(let r=0;r<=shoulderRows;r++)top=Math.min(top,limits[r]-slope*r);
  for(let r=0;r<=shoulderRows;r++)for(let c=0;c<=columns;c++)rest[r*(columns+1)+c][0]=top+slope*r;
  // Smooth isolated vertex noise without spreading a former backpack bulge
  // down the full cape. Keep the straight shoulder yoke above untouched.
  const clearance = rest.map(p => p[0]);
  for (let pass = 0; pass < 4; pass++) rest = rest.map((point, i) => {
    const row = Math.floor(i / (columns + 1)), col = i % (columns + 1);
    if (row <= shoulderRows) return point;
    const neighbors = [];
    for (const [r,c] of [[row-1,col],[row+1,col],[row,col-1],[row,col+1]]) if (r >= 0 && r <= rows && c >= 0 && c <= columns) neighbors.push(rest[r * (columns + 1) + c][0]);
    return [Math.min(clearance[i], (point[0] * 2 + neighbors.reduce((a,b)=>a+b,0)) / (neighbors.length + 2)), point[1], point[2]];
  });
  return rest;
}
// Shoulder rows blend toward the neck. The rest of the sheet is skinned to the
// upper spine (j_spine4), not the hips or the character root.
// Scratch vectors stay for the life of the page. Pass `into` to reuse the
// anchor rows instead of allocating a new grid every frame.
let posePoint = null, poseNeck = null, poseLib = null;
export function poseCapeAnchors(THREE, rest, spine, neck, columns = COLUMNS, rows = ROWS, into = null) {
  if (poseLib !== THREE) { poseLib = THREE; posePoint = new THREE.Vector3(); poseNeck = new THREE.Vector3(); }
  const width = columns + 1, anchors = into && into.length === rest.length ? into : new Array(rest.length);
  for (let i = 0; i < rest.length; i++) {
    const row = Math.floor(i / width) / rows, blend = Math.max(0, 1 - row / .15);
    posePoint.fromArray(rest[i]).applyMatrix4(spine);
    poseNeck.fromArray(rest[i]).applyMatrix4(neck);
    posePoint.lerp(poseNeck, blend * blend);
    const slot = anchors[i]?.length >= 3 ? anchors[i] : (anchors[i] = [0, 0, 0]);
    slot[0] = posePoint.x; slot[1] = posePoint.y; slot[2] = posePoint.z;
  }
  return anchors;
}
export const CAPE_SIM_DISTANCE = 720;
export function capeIsZombie(rig) {
  const data = rig?.root?.userData || rig?.userData;
  return data?.zombie === true || data?.kind === 'zombie' || data?.actor === 'zombie';
}
export function capeBranchVisible(root) {
  for (let node = root; node; node = node.parent) if (node.visible === false) return false;
  return !!root;
}
function capeJoints(rig, target) {
  const joints = {};
  if (typeof rig.posedMatrix !== 'function') return joints;
  for (const [key, bone] of CAPE_BONES) {
    const matrix = rig.posedMatrix(bone, target);
    if (matrix) joints[key] = [matrix.elements[12], matrix.elements[13], matrix.elements[14]];
  }
  return joints;
}
export function mountLoadoutCape(THREE, rig, style) {
  if (!style || style === 'none' || capeIsZombie(rig)) return null;
  if (!CAPE_COLORS[style]) throw Error('Equipped cape is not available for preview');
  const geometry = new THREE.PlaneGeometry(1, 1, COLUMNS, ROWS), position = geometry.attributes.position;
  const weave = new THREE.DataTexture(clothWeaveData(), 64, 64); weave.wrapS = weave.wrapT = THREE.RepeatWrapping; weave.repeat.set(6, 9); weave.magFilter = THREE.LinearFilter; weave.minFilter = THREE.LinearMipmapLinearFilter; weave.generateMipmaps = true; weave.needsUpdate = true;
  const material = new THREE.MeshPhysicalMaterial({ color: CAPE_COLORS[style], side: THREE.DoubleSide, roughness: style === 'gilded' ? .75 : 1, metalness: style === 'gilded' ? .15 : 0, map:weave, bumpMap:weave, bumpScale:.035, roughnessMap:weave, sheen:.5, sheenRoughness:1, sheenColor:new THREE.Color(CAPE_COLORS[style]).lerp(new THREE.Color('#ffffff'), .18) });
  if (['neon', 'ectoplasm', 'lava-lamp'].includes(style)) { material.emissive.set(CAPE_COLORS[style]); material.emissiveIntensity = .22; }
  const mesh = new THREE.Mesh(geometry, material); mesh.frustumCulled = false; rig.root.add(mesh);
  const spectrum = style === 'developer-spectrum' ? new Float32Array(position.count * 3) : null;
  const spectrumColor = spectrum ? new THREE.Color() : null;
  if (spectrum) { geometry.setAttribute('color', new THREE.BufferAttribute(spectrum, 3)); material.vertexColors = true; }
  const spine = new THREE.Matrix4(), neck = new THREE.Matrix4(), posed = new THREE.Matrix4();
  const rest = fitCapeGrid(rig.capeBody.surfaces);
  const cloth = createCapeCloth(rest,{pinnedRows:2}), anchors = rest.map(p=>p.slice()), stiffPoints = rest.map(p=>p.slice());
  const viewerPoint = new THREE.Vector3(), anchorSnap = [0, 0, 0];
  const nA = new THREE.Vector3(), nB = new THREE.Vector3(), nC = new THREE.Vector3();
  const nD = new THREE.Vector3(), nE = new THREE.Vector3(), nF = new THREE.Vector3(), cb = new THREE.Vector3(), ab = new THREE.Vector3();
  const nearSq = CAPE_SIM_DISTANCE * CAPE_SIM_DISTANCE;
  let haveSnap = false;
  const copy3 = (dst, src) => { dst[0] = src[0]; dst[1] = src[1]; dst[2] = src[2]; };
  const writeNormals = () => {
    const index = geometry.index, positionAttr = geometry.attributes.position, normalAttr = geometry.attributes.normal;
    for (let i = 0; i < normalAttr.count; i++) normalAttr.setXYZ(i, 0, 0, 0);
    if (index) {
      for (let i = 0; i < index.count; i += 3) {
        const vA = index.getX(i), vB = index.getX(i + 1), vC = index.getX(i + 2);
        nA.fromBufferAttribute(positionAttr, vA); nB.fromBufferAttribute(positionAttr, vB); nC.fromBufferAttribute(positionAttr, vC);
        cb.subVectors(nC, nB); ab.subVectors(nA, nB); cb.cross(ab);
        nD.fromBufferAttribute(normalAttr, vA); nE.fromBufferAttribute(normalAttr, vB); nF.fromBufferAttribute(normalAttr, vC);
        nD.add(cb); nE.add(cb); nF.add(cb);
        normalAttr.setXYZ(vA, nD.x, nD.y, nD.z); normalAttr.setXYZ(vB, nE.x, nE.y, nE.z); normalAttr.setXYZ(vC, nF.x, nF.y, nF.z);
      }
    }
    for (let i = 0; i < normalAttr.count; i++) {
      nA.fromBufferAttribute(normalAttr, i);
      const len = nA.length();
      if (len > 1e-8) normalAttr.setXYZ(i, nA.x / len, nA.y / len, nA.z / len);
    }
    normalAttr.needsUpdate = true;
  };
  const collar=new THREE.Group();collar.name='cape-shoulder-tabs';collar.matrixAutoUpdate=false;rig.root.add(collar);
  const collarMaterial=material.clone();collarMaterial.vertexColors=false;const collarGeometries=[];
  const cord=(points,radius)=>{const g=new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p))),36,radius,6,false);collarGeometries.push(g);collar.add(new THREE.Mesh(g,collarMaterial));};
  const back=rest[Math.floor(COLUMNS/2)][0];
  // The cape fastens to the shoulder yoke. Nothing crosses the throat or
  // forms a necklace in front of the jacket/bandana.
  for(const side of [-1,1])cord([[back,side*4.2,59.5],[back+1.1,side*5.4,59.1],[back+1.8,side*5.8,58.1]],.22);
  let last = null;
  const update = (seconds, { staticPose = false, stiff = false, emote = null, pointer = false, reducedMotion = false, crowd: crowdOption = null, viewer = null, force = false } = {}) => {
    if (!force) {
      if (capeIsZombie(rig) || !capeBranchVisible(rig.root)) return;
      if (viewer && rig.root?.getWorldPosition) {
        rig.root.getWorldPosition(viewerPoint);
        const dx = viewerPoint.x - viewer[0], dy = viewerPoint.y - viewer[1], dz = viewerPoint.z - (viewer[2] || 0);
        if (dx * dx + dy * dy + dz * dz > nearSq) return;
      }
    }
    rig.attachmentMatrix('j_spine4', spine);
    rig.attachmentMatrix('j_neck', neck); collar.matrix.copy(neck); collar.matrixWorldNeedsUpdate = true;
    poseCapeAnchors(THREE, rest, spine, neck, COLUMNS, ROWS, anchors);
    const emoteId = emote ?? rig.root?.userData?.emote ?? null;
    const frame = poseCapeFrame({ anchors, joints: capeJoints(rig, posed), emote: emoteId, staticPose, columns: COLUMNS, rows: ROWS, pinnedRows: 2 });
    const anchor = anchors[Math.floor(COLUMNS / 2)];
    const jump = haveSnap && Math.hypot(anchor[0] - anchorSnap[0], anchor[1] - anchorSnap[1], anchor[2] - anchorSnap[2]) > 6;
    const first = last === null;
    if (first || seconds === 0 || seconds - last > .5 || seconds < last || jump) cloth.reset(anchors);
    copy3(anchorSnap, anchor); haveSnap = true;
    const dt = last === null ? 0 : Math.max(0, Math.min(.1, seconds - last)); last = seconds;
    const hints = liveHints();
    // The constructor's update(0) is not a drawn crowd. Counting it would
    // double every cape and flip a normal lineup to the stiff sheet.
    const crowd = first ? 'full' : (crowdOption ?? noteCapeCrowd());
    const useCloth = capeUsesCloth({ tier: currentFeel().tier, pointer: pointer || hints.pointer, reducedMotion: reducedMotion || hints.reducedMotion, staticPose, stiff, crowd });
    // A dead actor's skeleton can rotate to the ground in a single frame.
    // Continuing the standing cloth simulation leaves the entire cape hanging
    // in mid-air. Follow the posed back until the ragdoll disappears instead.
    // Low quality, the Wii pointer and a crowd of capes use that stiff sheet too.
    let simulated;
    if (!useCloth) {
      for (let i = 0; i < anchors.length; i++) copy3(stiffPoints[i], anchors[i]);
      simulated = stiffPoints;
      settleCapePoints(simulated, frame.collide, { columns: COLUMNS, pinnedRows: 2 });
      cloth.reset(simulated);
    } else {
      simulated = cloth.step(dt, anchors, { time: seconds, collide: frame.collide, iterations: crowd === 'light' ? 3 : 6 });
      settleCapePoints(simulated, frame.collide, { columns: COLUMNS, pinnedRows: 2 });
    }
    for (let i = 0; i < position.count; i++) {
      const row = Math.floor(i / (COLUMNS + 1)) / ROWS;
      const sample = simulated[i];
      position.setXYZ(i, sample[0], sample[1], sample[2]);
      if (spectrum) { spectrumColor.setHSL(spectrumHue(row, seconds), .8, .6); spectrumColor.toArray(spectrum, i * 3); }
    }
    position.needsUpdate = true; writeNormals();
    if (spectrum) {geometry.attributes.color.needsUpdate = true;collarMaterial.color.setHSL(spectrumHue(0,seconds),.8,.6);}
  };
  update(0, { force: true });
  return { update, setDissolve(progress) { const fading=progress>0;for(const m of [material,collarMaterial]){if(m.alphaHash!==fading){m.alphaHash=fading;m.needsUpdate=true;}m.opacity=1-Math.max(0,Math.min(1,progress));} }, dispose() { mesh.removeFromParent();collar.removeFromParent();collarGeometries.forEach(g=>g.dispose());collarMaterial.dispose(); geometry.dispose(); material.dispose(); weave.dispose(); } };
}
