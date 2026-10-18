import { normalizeCustomization } from '../customization.mjs';
import { splitPlayerParts, configurePlayerColor } from '../player-parts.mjs';
import { retargetGloveParts } from '../player-gloves.mjs';
import { validatePlayerBundle } from '../player-preview.mjs';
import { loadViewmodelMotion, createMotionSampler, WeaponViewmodel } from './viewmodel-motion.mjs';
import { loadMpPlayerMotion, createPoseMapper } from './mp-player-anim.mjs';
import { VIEWMODEL_OFFSET } from './kino-renderer.mjs';
import { createPillPalm, appendPillPalm } from './pill-palm.mjs';
import { applyQuat, sightLineFromPoints } from './sight-alignment.mjs';

export function handAimBlend({ action, ads, clipTime }, duration) {
  const fraction = duration > 0 ? Math.max(0, Math.min(1, clipTime / duration)) : Number(ads);
  return action === 'ads_up' ? fraction : action === 'ads_down' ? 1 - fraction : Number(ads);
}

export function handViewOrigin(weapon, idleWeapon, aim) {
  // The bottle idle is parked below/outside the camera. Re-centering it like
  // a gun shifts the drink above the player's head; retain its native camera
  // space instead, including the hand-to-mouth path.
  return /^zombie_perk_bottle_/.test(weapon)
    ? VIEWMODEL_OFFSET.map(n => -n)
    : idleWeapon.map((n,i) => -n * (1 - aim) - VIEWMODEL_OFFSET[i] * aim);
}

const ARM = /^j_(?:shoulder|elbow|wrist|thumb|index|mid|ring|pinky)/;

function shiftAlongNormals(positions, normals, distance) {
  const out = positions.slice();
  for (let i = 0; i < out.length; i += 3) {
    out[i] += normals[i] * distance; out[i + 1] += normals[i + 1] * distance; out[i + 2] += normals[i + 2] * distance;
  }
  return out;
}

// Gloves are a shell over a solid hand. The hand is the glove surface pulled
// inward; the glove itself is pushed out along its normals so the two skins
// do not occupy the same depth.
export function shellGloves(parts, { inflate = .18, inset = .42 } = {}) {
  const hands = [];
  const hasHand = parts.some(s => s.part === 'skin' && s.positions?.length);
  for (const s of parts) {
    if (s.part !== 'gloves' || !s.positions?.length || !s.normals || s.normals.length !== s.positions.length) continue;
    if (!hasHand) hands.push({ ...s, part: 'skin', flatHand: true, positions: shiftAlongNormals(s.positions, s.normals, -inset), normals: s.normals.slice(), uvs: s.uvs.slice(), skinIndex: s.skinIndex.slice(), skinWeight: s.skinWeight.slice() });
    s.positions = shiftAlongNormals(s.positions, s.normals, inflate);
  }
  return parts.concat(hands);
}
export function handSource(catalog, appearance = {}) {
  const a = normalizeCustomization(appearance);
  const outfit = catalog.players.find(p => p.id === a.model) ?? catalog.players.find(p => p.id === 'c_usa_cia_mp_body_standard');
  const gloves = a.gloves === 'outfit' ? outfit : catalog.players.find(p => p.id === a.gloves);
  return { outfit, gloves: gloves ?? outfit, appearance: a };
}

// Keep original UVs, weights and palette classification. No weapon paint is
// applied to hands, and uncovered skin never receives the glove tint.
export function armParts(bundle, { glovesOnly = false, withoutGloves = false } = {}) {
  const stride = { positions: 3, normals: 3, uvs: 2, skinIndex: 4, skinWeight: 4 };
  return splitPlayerParts(bundle).filter(s => (!glovesOnly || s.part === 'gloves') && (!withoutGloves || s.part !== 'gloves')).flatMap(s => {
    const out = { ...s, ...Object.fromEntries(Object.keys(stride).map(k => [k, []])) };
    for (let v = 0; v < s.positions.length / 3; v += 3) {
      let arm = true;
      for (let n = v; n < v + 3; n++) for (let k = 0; k < 4; k++) if (s.skinWeight[n * 4 + k] > 0 && !ARM.test(bundle.bones[s.skinIndex[n * 4 + k]])) arm = false;
      if (arm) for (const [key, size] of Object.entries(stride)) out[key].push(...s[key].slice(v * size, (v + 3) * size));
    }
    return out.positions.length ? [out] : [];
  });
}

export async function attachViewmodelHands({ THREE, catalog, entry, appearance, rig, get }) {
  if (!entry.handMotion) return null; // Older private packs remain playable.
  const motion = await loadViewmodelMotion(entry.handMotion), { pack } = motion;
  if (!Array.isArray(pack.bind) || pack.bind.length !== pack.boneNames.length || pack.bind.some(b => b.length !== 7 || b.some(n => !Number.isFinite(n)))) throw Error('Invalid hand bind pose');
  const source = handSource(catalog, appearance);
  if (!source.outfit) throw Error('Selected soldier arms unavailable');
  const sampler = createMotionSampler(pack, motion.data);
  const idle = sampler.sample(new WeaponViewmodel(pack, motion.data).name('idle'), 0).slice();
  const adsClip=pack.clips.find(c=>c.name===pack.actions?.ads_up);
  const adsPose=adsClip?sampler.sample(adsClip.name,adsClip.duration).slice():null;
  // Rebind in the authored grip, not the very different retail T-pose. Using
  // the T-pose here double-deforms weighted elbow/wrist vertices at rest.
  const target = { bones: pack.boneNames, bind: pack.boneNames.map((_, i) => [...idle.slice(i * 8, i * 8 + 7)]) };
  const root = new THREE.Group(), resources = [], bitmaps = [], meshes = [];
  const palm=createPillPalm(THREE,resources);
  const matrix = b => new THREE.Matrix4().compose(new THREE.Vector3(...b.slice(4, 7)), new THREE.Quaternion(...b.slice(0, 4)).normalize(), new THREE.Vector3(1, 1, 1));
  const bones = pack.boneNames.map((name, i) => { const b = new THREE.Bone(); b.name = name; b.matrixAutoUpdate = false; b.matrix.copy(matrix(target.bind[i])); root.add(b); return b; });
  const skeleton = new THREE.Skeleton(bones, target.bind.map(b => matrix(b).invert()));
  const dispose = () => { root.removeFromParent();palm.root.removeFromParent(); skeleton.dispose(); resources.forEach(r => r.dispose()); bitmaps.forEach(b => b.close()); };
  try {
    const playerMotion = await loadMpPlayerMotion();
    for (const [asset, donorGloves] of [[source.outfit, false], ...(source.gloves.id !== source.outfit.id ? [[source.gloves, true]] : [])]) {
      const bundle = validatePlayerBundle(JSON.parse(new TextDecoder().decode(await get(asset.route, asset.sha256))));
      // Retail first-person skeletons omit third-person muscle helper bones.
      const donor = { ...bundle, bind: bundle.bind.map(b => [...b]), bones: bundle.bones.map(n => n.replace('j_shouldertwist_', 'j_shoulder_').replace('j_elbow_bulge_', 'j_elbow_')) };
      const selected = armParts(bundle, { glovesOnly: donorGloves, withoutGloves: !donorGloves && source.gloves.id !== source.outfit.id });
      const openParts=selected.map(s=>({...s,positions:[...s.positions],normals:[...s.normals],uvs:[...s.uvs],skinIndex:[...s.skinIndex],skinWeight:[...s.skinWeight]}));
      // Third-person gloves have fewer finger joints than the retail viewhands.
      // Bake their authored grip, then follow the original animated wrist.
      // Mapping those incompatible finger chains directly tears the glove mesh.
      const grip = createPoseMapper(playerMotion.boneNames, { names: bundle.bones, bind: bundle.bind })(playerMotion.sample('pb_stand_alert', 0));
      const transforms = bundle.bind.map((b, i) => matrix([...grip.slice(i * 8, i * 8 + 7)]).multiply(matrix(b).invert()));
      const corrections = new Map(['le', 'ri'].map(side => {
        const basis = (names, pose, finger) => {
          const wi = names.indexOf('j_wrist_' + side), inv = matrix([...pose.slice(wi * 8, wi * 8 + 7)]).invert();
          const point = name => new THREE.Vector3().fromArray(pose, names.indexOf(name) * 8 + 4).applyMatrix4(inv);
          const x = point(`j_mid_${side}_${finger}`).normalize(), thumb = point(`j_thumb_${side}_${finger}`);
          const z = new THREE.Vector3().crossVectors(x, thumb).normalize(), y = new THREE.Vector3().crossVectors(z, x).normalize();
          return new THREE.Matrix4().makeBasis(x, y, z);
        };
        return [side, basis(pack.boneNames, idle, 0).multiply(basis(bundle.bones, grip, 1).invert())];
      }));
      const vertex = new THREE.Vector3(), normal = new THREE.Vector3(), sum = new THREE.Vector3(), sumN = new THREE.Vector3();
      for (const s of selected) for (let v = 0; v < s.positions.length / 3; v++) {
        const slots = [0, 1, 2, 3].filter(k => s.skinWeight[v * 4 + k] > 0);
        if (!slots.every(k => /^j_(?:wrist|thumb|index|mid|ring|pinky)/.test(bundle.bones[s.skinIndex[v * 4 + k]]))) continue;
        const side = bundle.bones[s.skinIndex[v * 4 + slots[0]]].includes('_le') ? 'le' : 'ri';
        const wrist = bundle.bones.indexOf('j_wrist_' + side); sum.set(0, 0, 0); sumN.set(0, 0, 0);
        for (const k of slots) { const at = v * 4 + k, transform = transforms[s.skinIndex[at]]; sum.addScaledVector(vertex.fromArray(s.positions, v * 3).applyMatrix4(transform), s.skinWeight[at]); sumN.addScaledVector(normal.fromArray(s.normals, v * 3).transformDirection(transform), s.skinWeight[at]); }
        const unpose = matrix(bundle.bind[wrist]).multiply(corrections.get(side)).multiply(matrix([...grip.slice(wrist * 8, wrist * 8 + 7)]).invert());
        sum.applyMatrix4(unpose).toArray(s.positions, v * 3); sumN.transformDirection(unpose).toArray(s.normals, v * 3);
        s.skinIndex.splice(v * 4, 4, wrist, 0, 0, 0); s.skinWeight.splice(v * 4, 4, 1, 0, 0, 0);
      }
      const parts = retargetGloveParts(THREE, shellGloves(selected), donor, target);
      const maps = new Map();
      for (const s of parts) {
        if (!maps.has(s.textureIndex)) {
          const t = asset.textures[s.textureIndex], bitmap = await createImageBitmap(new Blob([await get(t.route, t.sha256)], { type: 'image/png' })); bitmaps.push(bitmap);
          const map = new THREE.Texture(bitmap); map.colorSpace = THREE.SRGBColorSpace; map.flipY = false; map.needsUpdate = true; resources.push(map); maps.set(s.textureIndex, map);
        }
        const geometry = new THREE.BufferGeometry(); resources.push(geometry);
        for (const [name, values, size, Type] of [['position', s.positions, 3, Float32Array], ['normal', s.normals, 3, Float32Array], ['uv', s.uvs, 2, Float32Array], ['skinIndex', s.skinIndex, 4, Uint16Array], ['skinWeight', s.skinWeight, 4, Float32Array]]) geometry.setAttribute(name, new THREE.BufferAttribute(new Type(values), size));
        const material = new THREE.MeshLambertMaterial({ map: s.flatHand ? null : maps.get(s.textureIndex), color: s.flatHand ? 0xc49674 : 0xffffff, side: THREE.DoubleSide, alphaTest: s.flatHand ? 0 : .15 }); resources.push(material);
        if (s.flatHand) { material.polygonOffset = true; material.polygonOffsetFactor = 1; material.polygonOffsetUnits = 1; }
        else if (s.part === 'gloves') { material.polygonOffset = true; material.polygonOffsetFactor = -2; material.polygonOffsetUnits = -2; }
        if (s.part !== 'skin') configurePlayerColor(THREE, material)(source.appearance.accessoryColors[s.part] ?? source.appearance);
        const mesh = new THREE.SkinnedMesh(geometry, material); mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; mesh.renderOrder = s.part === 'gloves' ? 2 : 1; root.add(mesh); meshes.push(mesh);
      }
      appendPillPalm({THREE,group:palm.root,parts:openParts,bundle,maps,resources,
        tint:(material,part)=>{if(part!=='skin')configurePlayerColor(THREE,material)(source.appearance.accessoryColors[part]??source.appearance);}});
    }
    if (!meshes.length) throw Error('Selected soldier has no decoded arms');
    const weaponTag = pack.boneNames.indexOf('tag_weapon'); if (weaponTag < 0) throw Error('Original weapon attachment missing');
    const weaponRoot = rig.root;
    // Preserve the established gameplay framing while retaining the original
    // attachment's animated motion. Native weapons have different idle origins.
    root.position.fromArray(idle, weaponTag * 8 + 4).negate(); root.add(weaponRoot);
    weaponRoot.matrixAutoUpdate = false;
    const q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    const adsDelta=new THREE.Quaternion(),adsFrom=new THREE.Quaternion(),adsTo=new THREE.Quaternion(),adsRotation=new THREE.Quaternion(),identity=new THREE.Quaternion();
    const sightQuat=new THREE.Quaternion(),blendedQuat=new THREE.Quaternion(),sightPoint=new THREE.Vector3();
    let sightFix=null;
    const posedPoint=(mesh,index)=>{
      const position=mesh.geometry.attributes.position,skin=mesh.geometry.attributes.skinIndex,weight=mesh.geometry.attributes.skinWeight;
      sightPoint.set(0,0,0);if(!position||!skin||!weight||!mesh.skeleton)return null;
      for(let k=0;k<4;k++){const w=weight.getComponent(index,k);if(w<=0)continue;const bone=mesh.skeleton.bones[skin.getComponent(index,k)];if(!bone)return null;sightPoint.addScaledVector(_skin.fromBufferAttribute(position,index).applyMatrix4(bone.matrixWorld),w);}
      return sightPoint;
    };
    const _skin=new THREE.Vector3();
    function measureSights(){
      if(!adsPose)return;
      for(let i=0;i<pack.boneNames.length;i++){const at=i*8;q.fromArray(adsPose,at).normalize();p.fromArray(adsPose,at+4);bones[i].matrix.compose(p,q,one);bones[i].matrixWorldNeedsUpdate=true;}
      weaponRoot.matrix.copy(bones[weaponTag].matrix);weaponRoot.matrixWorldNeedsUpdate=true;
      root.quaternion.identity();root.position.set(...handViewOrigin(entry.id,idle.slice(weaponTag*8+4,weaponTag*8+7),1));
      root.updateMatrixWorld(true);
      const points=[];
      for(const mesh of weaponRoot.children){if(!mesh.isSkinnedMesh)continue;const count=mesh.geometry.attributes.position?.count??0;const step=Math.max(1,Math.floor(count/220));
        for(let i=0;i<count;i+=step){const at=posedPoint(mesh,i);if(at)points.push(at.toArray());}}
      sightFix=sightLineFromPoints(points,[-VIEWMODEL_OFFSET[1],-VIEWMODEL_OFFSET[2]]);
    }
    if(adsPose)measureSights();
    const update = frame => {
      const { clip, clipTime } = frame;
      const pose = sampler.sample(clip, clipTime);
      const aim = Number.isFinite(frame.adsBlend)?frame.adsBlend:handAimBlend(frame, pack.clips.find(c => c.name === clip)?.duration);
      // Several originals reuse their hip-fire clip for ADS. Native playback
      // layers the aimed pose over that clip; playing it alone drops the gun
      // out of the sights on every shot. Keep the authored recoil on top.
      if(adsPose&&aim>0&&frame.action==='fire'&&(!pack.actions?.ads_fire||pack.actions.ads_fire===pack.actions.fire)){
        for(let i=0;i<pack.boneNames.length;i++){const at=i*8;adsFrom.fromArray(idle,at).normalize();adsTo.fromArray(adsPose,at).normalize();adsDelta.copy(adsTo).multiply(adsFrom.invert());if(adsDelta.w<0)adsDelta.set(-adsDelta.x,-adsDelta.y,-adsDelta.z,-adsDelta.w);adsTo.copy(adsDelta);adsDelta.copy(identity).slerp(adsTo,aim);adsRotation.fromArray(pose,at).normalize().premultiply(adsDelta).toArray(pose,at);for(let k=4;k<7;k++)pose[at+k]+=(adsPose[at+k]-idle[at+k])*aim;}
      }
      const origin = handViewOrigin(entry.id, [...idle.slice(weaponTag * 8 + 4, weaponTag * 8 + 7)], aim);
      if (sightFix && aim > 0) {
        sightQuat.fromArray(sightFix.q);
        blendedQuat.identity().slerp(sightQuat, aim);
        const spun = applyQuat(blendedQuat.toArray(), origin);
        root.quaternion.copy(blendedQuat);
        root.position.set(spun[0] + sightFix.t[0] * aim, spun[1] + sightFix.t[1] * aim, spun[2] + sightFix.t[2] * aim);
      } else { root.quaternion.identity(); root.position.set(...origin); }
      bones.forEach((b, i) => { const at = i * 8; b.matrix.compose(p.fromArray(pose, at + 4), q.fromArray(pose, at).normalize(), one); b.matrixWorldNeedsUpdate = true; });
      weaponRoot.matrix.copy(bones[weaponTag].matrix); weaponRoot.matrixWorldNeedsUpdate = true;
      root.updateMatrixWorld(true);
    };
    root.userData = { ...weaponRoot.userData, hands: true, gloveStyle: source.gloves.id, gloveColor: source.appearance.accessoryColors.gloves };
    rig.root = root;
    return { update, dispose, meshes, palm, gloveStyle: source.gloves.id };
  } catch (error) { dispose(); throw error; }
}
