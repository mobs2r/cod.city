// Actor service for AI modules (see ai-hooks.mjs): original character XModels
// (session.loadCharacter) drawn as GPU-skinned meshes. Skin weights come from
// the traced Wii skin program (every influence of a vertex reads the same bind
// position, at most 3 bones, weights sum to 1, so linear blend skinning
// reproduces the retail skinning exactly). Skeletons, bind poses, the original
// per-bone hit boxes (XBoneInfo) and hit-location classes come from
// build/kino-actors.json. The AI feeds model-space poses in the motion-pack
// format (qx,qy,qz,qw, tx,ty,tz, scale per bone) and places the actor.

export const HIT_LOCATIONS = Object.freeze(['none', 'helmet', 'head', 'neck', 'torso_upper', 'torso_lower', 'right_arm_upper', 'left_arm_upper', 'right_arm_lower', 'left_arm_lower', 'right_hand', 'left_hand', 'right_leg_upper', 'left_leg_upper', 'right_leg_lower', 'left_leg_lower', 'right_foot', 'left_foot', 'gun']);

import {configureZombieEyes,zombieEyeMaterial} from './zombie-eyes.mjs';
import {eyeSurfaceCenters,createEyeGlow} from './eye-glow.mjs';
import {createZombieEyeTracers,zombieEyeKind} from './zombie-eye-tracers.mjs';
import {jacketBone,configureNpcJacket,npcAppearance} from './npc-appearance.mjs';
import {fitSupportHand,fitGripWrist} from '../hand-ik.mjs';
export async function loadKinoActorData(fetcher = fetch) {
  const r = await fetcher('/build/kino-actors.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('Original actor skeletons are not built. Run node tools/build-kino-actors.mjs.');
  const data = await r.json();
  if (data?.schemaVersion !== 1 || data.status !== 'original-kino-actor-skeletons' || data.gameplayReady !== false) throw new Error('Invalid original actor skeletons.');
  return data.actors;
}

export function createActorService({ THREE, scene, session, actors, makeTexture, materialPresentation, idStart = 1, eyeTracers = false }) {
  const COLOR_MAP = 2695565377, live = new Map(), meshCache = new Map();
  let nextId = idStart;
  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpP = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), yawAxis = new THREE.Vector3(0, 0, 1);
  const eyes = eyeTracers ? createZombieEyeTracers(THREE, scene) : null;

  // One skinned geometry set per character model (shared by every instance).
  function buildModel(name) {
    if (meshCache.has(name)) return meshCache.get(name);
    const data = actors[name];
    if (!data || data.absent) throw new Error(`No original skeleton for ${name}.`);
    const character = session.loadCharacter(name), parts = [];
    for (const [i, s] of character.model.surfaces.entries()) {
      const flat = character.flat.surfaces[i], corners = s.corners.length;
      const skinIndex = new Uint16Array(corners * 4), skinWeight = new Float32Array(corners * 4);
      for (let c = 0; c < corners; c++) {
        let list;
        if (s.kind === 'skinned') list = s.influences[s.corners[c][0]];
        else if (s.cornerInfluences) list = s.cornerInfluences[c];
        else if (s.kind === 'rigid') list = [{ bone: s.cornerBone ? s.cornerBone[c] : s.triBone[Math.floor(c / 3)], weight: 1 }];
        else list = [{ bone: s.partBones[0] ?? 0, weight: 1 }];
        // GPU skinning carries the actor's world transform in every bone
        // matrix, so weights must sum to exactly 1 (World at War's u8/256
        // weights sum to 255/256, which pulled vertices ~0.4% toward the map
        // origin). Black Ops weights already sum to 1 and are left untouched.
        const used = list.slice(0, 4), sum = used.reduce((n, e) => n + e.weight, 0), scale = sum > 0 && Math.abs(sum - 1) > 1e-6 ? 1 / sum : 1;
        used.forEach((e, k) => { skinIndex[c * 4 + k] = e.bone; skinWeight[c * 4 + k] = e.weight * scale; });
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(flat.positions, 3)); g.setAttribute('normal', new THREE.BufferAttribute(flat.normals, 3)); g.setAttribute('uv', new THREE.BufferAttribute(flat.uvs, 2));
      g.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
      const jacket=new Float32Array(corners);for(let c=0;c<corners;c++)for(let k=0;k<4;k++)if(jacketBone(data.bones[skinIndex[c*4+k]]))jacket[c]+=skinWeight[c*4+k];g.setAttribute('cityJacketMask',new THREE.BufferAttribute(jacket,1));
      g.computeBoundingSphere();
      const link = s.material?.textures.find(t => t.nameHash === COLOR_MAP && t.imageId !== null) ?? s.material?.textures.find(t => t.imageId !== null) ?? null;
      const image = link ? character.images.get(link.imageId) : null, map = image ? makeTexture(image, link.samplerState) : null;
      const look = materialPresentation(s.material?.name ?? '', !!map?.userData.alpha);
      if (look.hidden) continue;
      const m = new THREE.MeshLambertMaterial({ map, color: map ? 0xffffff : 0x8a8a8a, side: THREE.DoubleSide, alphaTest: look.alphaTest ?? 0, transparent: !!look.transparent, opacity: look.opacity ?? 1 });
      if(zombieEyeMaterial(s.material?.name??''))configureZombieEyes(THREE,m);
      parts.push({ g, m,eye:zombieEyeMaterial(s.material?.name??'') });
    }
    const bindMatrices = data.bind.map(b => new THREE.Matrix4().compose(new THREE.Vector3(b[4], b[5], b[6]), new THREE.Quaternion(b[0], b[1], b[2], b[3]).normalize(), one));
    const eyeCenters=eyeSurfaceCenters(character.model.surfaces.map((s,i)=>({...character.flat.surfaces[i],material:s.material})));
    const entry = { name, data, parts,eyeCenters, bindMatrices, bindInverses: bindMatrices.map(m => m.clone().invert()), index: new Map(data.bones.map((n, i) => [n, i])) };
    meshCache.set(name, entry); return entry;
  }

  function instantiate(model, root,appearance) {
    const bones = model.data.bones.map((n, i) => { const b = new THREE.Bone(); b.name = n; b.matrixAutoUpdate = false; b.matrix.copy(model.bindMatrices[i]); root.add(b); return b; });
    const skeleton = new THREE.Skeleton(bones, model.bindInverses.map(m => m.clone()));
    const ownedMaterials=[],setters=[],eyeMaterials=[],eyeSlots=[];
    const track=!!(eyes&&root.userData.zombie),kind=track?zombieEyeKind(model.name):0,glowColor=track?eyes.colorFor(kind):appearance?.zombieEyeColor;
    const meshes = model.parts.map(({ g, m,eye }) => {
      let material=m;
      if(track&&eye){material=m.clone();ownedMaterials.push(material);configureZombieEyes(THREE,material,glowColor);eyeMaterials.push(material);}
      else if(appearance){material=m.clone();ownedMaterials.push(material);if(eye){configureZombieEyes(THREE,material,appearance.zombieEyeColor);setters.push(a=>material.userData.setZombieEyeColor(a.zombieEyeColor));}else if(/body/i.test(model.name))setters.push(configureNpcJacket(THREE,material,appearance));}
      const mesh = new THREE.SkinnedMesh(g, material); mesh.bindMode = THREE.DetachedBindMode ?? 'detached';
      mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; scene.add(mesh); return mesh;
    });
    const eyeGlows=[],glowEffects=[];
    const mountGlow=(centers,boneIndex)=>{
      if(boneIndex<0)return;
      const glow=createEyeGlow(THREE,centers,glowColor);if(track)glow.locked=true;bones[boneIndex].add(glow.root);eyeGlows.push(glow.root);glowEffects.push(glow);
      if(!track)return;
      const kids=glow.root.children;
      for(let i=0;i<kids.length;i+=2){const p=kids[i].position;const id=eyes.add({bone:bones[boneIndex],x:p.x,y:p.y,z:p.z,kind,glow,materials:i===0?eyeMaterials:null});if(id>=0)eyeSlots.push(id);}
    };
    if(model.eyeCenters.length){const index=model.data.bones.indexOf('j_head');if(index>=0)mountGlow(model.eyeCenters.map(p=>new THREE.Vector3(...p).applyMatrix4(model.bindInverses[index]).toArray()),index);}
    else if(/(?:zombie|zom_).*head|hellhound|wolf/i.test(model.name)){
      for(const side of ['le','ri']){let index=model.data.bones.findIndex(n=>n===`j_eyeball_${side}`||n===`j_eye_lid_top_${side}`),centered=false;if(index<0){index=model.data.bones.indexOf('tag_eye');centered=true;}if(index<0)continue;
        mountGlow([[.22,centered?(side==='le'?1.6:-1.6):0,-.12]],index);
      }
    }
    return { model, bones, skeleton, meshes,eyeGlows,glowEffects,eyeSlots,ownedMaterials,setters, matrices: model.bindMatrices.map(m => m.clone()) };
  }

  // hittable: false (co-op teammates) keeps the body out of bullet tests.
  async function spawn({ model: bodyName, attachments = [], origin = [0, 0, 0], yaw = 0, hittable = true,appearance=null }) {
    const root = new THREE.Group(); root.matrixAutoUpdate = false; scene.add(root);
    const zombie = /zombie|hellhound|quad/i.test(String(bodyName || '')) || appearance?.kind === 'zombie' || appearance?.zombie === true;
    root.userData.zombie = zombie;
    if (zombie) root.userData.kind = 'zombie';
    const body = instantiate(buildModel(bodyName), root,appearance);
    const attached = attachments.map(name => ({ name, part: instantiate(buildModel(name), root,appearance), visible: true }));
    const eyeSlots = [body, ...attached.map(a => a.part)].flatMap(p => p.eyeSlots);
    const id = nextId++;
    let weapon=null,removed=false;
    const updateWeapon=()=>{if(!weapon)return;const names=body.model.data.bones,w=names.indexOf('j_wrist_ri'),tag=names.indexOf('tag_weapon_right');if(w<0||tag<0)return;if(!weapon.attachToWrist(body.bones[w].matrix,body.bones[tag].matrix)){weapon.attach(body.bones[tag].matrix);return;}const grip=weapon.handMatrix('right');if(grip)fitGripWrist(THREE,body.bones,names,'ri',grip);const support=weapon.leftHandMatrix();if(support)fitSupportHand(THREE,body.bones,names,support);body.bones.forEach((b,i)=>body.matrices[i].copy(b.matrix));};
    const handle = {
      id, model: bodyName, hittable, skeleton: { names: body.model.data.bones, parents: body.model.data.parents, bind: body.model.data.bind },
      origin: origin.slice(), yaw,
      setTransform(o, y) { const origin = handle.origin; origin[0] = o[0]; origin[1] = o[1]; origin[2] = o[2]; handle.yaw = y; tmpQ.setFromAxisAngle(yawAxis, y * Math.PI / 180); root.matrix.compose(tmpP.set(o[0], o[1], o[2]), tmpQ, one); root.matrixWorldNeedsUpdate = true; root.updateMatrixWorld(true); },
      // Model-space pose for the body skeleton; attachments follow by bone name.
      setPose(pose) {
        if (!(pose instanceof Float32Array) || pose.length !== body.bones.length * 8) throw new Error('Actor pose bone count mismatch.');
        for (let i = 0; i < body.bones.length; i++) {
          const o = i * 8; tmpQ.set(pose[o], pose[o + 1], pose[o + 2], pose[o + 3]).normalize();
          body.matrices[i].compose(tmpP.set(pose[o + 4], pose[o + 5], pose[o + 6]), tmpQ, one); body.bones[i].matrix.copy(body.matrices[i]);
        }
        updateWeapon();
        for (const a of attached) {
          const d = a.part.model.data;
          for (let i = 0; i < d.bones.length; i++) {
            const shared = body.model.index.get(d.bones[i]);
            if (shared !== undefined) a.part.matrices[i].copy(body.matrices[shared]);
            else if (d.parents[i] >= 0) a.part.matrices[i].multiplyMatrices(a.part.matrices[d.parents[i]], tmpM.copy(a.part.model.bindInverses[d.parents[i]]).multiply(a.part.model.bindMatrices[i]));
            a.part.bones[i].matrix.copy(a.part.matrices[i]);
          }
        }
        root.updateMatrixWorld(true);
      },
      setVisible(v) { root.visible = v; for (const p of [body, ...attached.map(a => a.part)]) { const on = !!v && (p === body || attached.find(a => a.part === p).visible); [...p.meshes,...p.eyeGlows].forEach(m => { m.visible = on; }); eyes?.setShown(p.eyeSlots, on); } },
      // Replacement cosmetic bodies must not remove the gameplay hit boxes.
      setRendered(v){for(const p of [body,...attached.map(a=>a.part)]){const on=!!v&&root.visible&&(p===body||attached.find(a=>a.part===p).visible);[...p.meshes,...p.eyeGlows].forEach(m=>{m.visible=on;});eyes?.setShown(p.eyeSlots,on);}if(weapon)weapon.root.visible=!!v&&root.visible;},
      setAttachmentVisible(name, v) { const a = attached.find(x => x.name === name); if (a) { a.visible = v; [...a.part.meshes,...a.part.eyeGlows].forEach(m => { m.visible = v && root.visible; }); eyes?.setShown(a.part.eyeSlots, !!v && root.visible); } },
      setEyeAlive(on) { eyes?.setAlive(eyeSlots, !!on); },
      boneWorld(name) { const i = body.model.index.get(name); if (i === undefined) return null; tmpP.setFromMatrixPosition(tmpM.multiplyMatrices(root.matrix, body.matrices[i])); return [tmpP.x, tmpP.y, tmpP.z]; },
      setAppearance(value){const a=npcAppearance(value);for(const p of [body,...attached.map(a=>a.part)]){p.setters.forEach(set=>set(a));p.glowEffects.forEach(g=>{if(!g.locked)g.setColor(a.zombieEyeColor);});}},
      setWeapon(item){if(removed){item?.dispose();return;}weapon?.root.removeFromParent();weapon?.dispose();weapon=item;if(item){root.add(item.root);updateWeapon();}},
      remove() {if(removed)return;removed=true;weapon?.dispose();weapon=null;eyes?.free(eyeSlots);for (const p of [body, ...attached.map(a => a.part)]) { p.meshes.forEach(m => scene.remove(m));p.glowEffects.forEach(g=>g.dispose());p.ownedMaterials.forEach(m=>m.dispose()); p.skeleton.dispose(); } scene.remove(root); live.delete(id); },
      _parts: () => [body, ...attached.filter(a => a.visible).map(a => a.part)], _root: root,
    };
    handle.setTransform(origin, yaw); handle.setPose(new Float32Array(body.model.data.bind.flatMap(b => [b[0], b[1], b[2], b[3], b[4], b[5], b[6], 1])));
    live.set(id, handle); return handle;
  }

  // Bullet test against the original per-bone boxes (bone-local XBoneInfo
  // bounds) of every visible actor part; nearest hit wins.
  const inv = new THREE.Matrix4(), o = new THREE.Vector3(), d = new THREE.Vector3(), world = new THREE.Matrix4();
  function hitTest(start, end) {
    let best = null;
    for (const h of live.values()) {
      if (!h._root.visible || h.hittable === false) continue;
      const parts = h._parts(), bodyIndex = parts[0].model.index;
      for (const part of parts) {
        const data = part.model.data;
        for (let i = 0; i < data.bones.length; i++) {
          // DObj merge: a bone shared with the body keeps the body's bone info.
          if (part !== parts[0] && bodyIndex.has(data.bones[i])) continue;
          const box = data.hitBoxes?.[i]; if (!box) continue;
          world.multiplyMatrices(h._root.matrix, part.matrices[i]); inv.copy(world).invert();
          o.set(start[0], start[1], start[2]).applyMatrix4(inv); d.set(end[0], end[1], end[2]).applyMatrix4(inv).sub(o);
          let t0 = 0, t1 = 1, miss = false;
          for (let k = 0; k < 3 && !miss; k++) {
            const oo = o.getComponent(k), dd = d.getComponent(k), lo = box.mins[k], hi = box.maxs[k];
            if (Math.abs(dd) < 1e-9) { if (oo < lo || oo > hi) miss = true; continue; }
            let a = (lo - oo) / dd, b = (hi - oo) / dd; if (a > b) [a, b] = [b, a];
            t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) miss = true;
          }
          if (miss || (best && t0 >= best.fraction)) continue;
          const point = start.map((s, k) => s + (end[k] - s) * t0);
          best = { actorId: h.id, fraction: t0, point, bone: data.bones[i], hitLocation: HIT_LOCATIONS[data.partClassification?.[i] ?? 0] ?? 'none' };
        }
      }
    }
    return best;
  }

  return { spawn, hitTest, get count() { return live.size; }, dispose() { for (const h of [...live.values()]) h.remove(); eyes?.dispose(); for (const m of meshCache.values()) m.parts.forEach(p => { p.g.dispose(); p.m.dispose(); }); meshCache.clear(); } };
}
