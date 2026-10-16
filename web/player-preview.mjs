import { sha256Hex } from './runtime/slice-loader.mjs';
import { loadMpPlayerMotion, createPoseMapper,selectPlayerClip } from './game/mp-player-anim.mjs';
import { splitPlayerParts, configurePlayerColor,firstPersonParts } from './player-parts.mjs';
import { loadPlayerWeapon } from './player-weapon.mjs';
import { normalizeCustomization } from './customization.mjs';
import { retargetGloveParts } from './player-gloves.mjs';
import {retargetPlayerHead,fitHoodedHead} from './player-heads.mjs';
import {humanEyeCoordinates,configureHumanEyes} from './player-eyes.mjs';
import { withoutPlayerBackpack } from './player-backpack.mjs';
import {configureZombieEyes,zombieEyeMaterial} from './game/zombie-eyes.mjs';
import {eyeSurfaceCenters,createEyeGlow} from './game/eye-glow.mjs';
import {fitSupportHand,fitGripWrist} from './hand-ik.mjs';
import {loadOperatorEmotes,createEmoteRetargeter,readOperatorEmote,OPERATOR_EMOTES} from './operator-emotes.mjs';

export function validatePlayerBundle(b) {
  if (b?.schema !== 1 || !Array.isArray(b.bones) || !b.bones.length || b.bones.length > 160 || b.bind?.length !== b.bones.length || b.bind.some(p => p.length !== 7 || p.some(n => !Number.isFinite(n))) || !Array.isArray(b.surfaces) || !b.surfaces.length || b.surfaces.length > 128) throw Error('Invalid player skeleton');
  for (const s of b.surfaces) {
    const n = s.positions?.length / 3;
    if (!Number.isInteger(n) || n < 3 || n > 300000 || n % 3 || s.normals?.length !== n * 3 || s.uvs?.length !== n * 2 || s.skinIndex?.length !== n * 4 || s.skinWeight?.length !== n * 4 || !Number.isInteger(s.textureIndex) || s.textureIndex < 0 || ![s.positions, s.normals, s.uvs, s.skinWeight].every(a => a.every(Number.isFinite)) || s.skinIndex.some(i => !Number.isInteger(i) || i < 0 || i >= b.bones.length)) throw Error('Invalid player mesh');
    for (let i = 0; i < n; i++) if (Math.abs(s.skinWeight.slice(i * 4, i * 4 + 4).reduce((a, v) => a + v, 0) - 1) > .001) throw Error('Invalid player weights');
  }
  return b;
}

export async function mountPlayerPreview(canvas, entry, status, isCurrent, appearance, { weapon = null, finish = null, gloves = null, head = null, firstPerson = false, deferVisibility=false,hideBackpack = false, worldScene = null, fetchImpl = fetch } = {}) {
  const THREE = await import('./vendor/three/three.module.js');
  const get = async (route, hash) => { const r = await fetchImpl(route, { cache: 'no-store' }); if (!r.ok) throw Error('Player asset unavailable'); const bytes = new Uint8Array(await r.arrayBuffer()); if (await sha256Hex(bytes) !== hash) throw Error('Player asset verification failed'); if (!isCurrent()) throw Error('Preview cancelled'); return bytes; };
  const data = validatePlayerBundle(JSON.parse(new TextDecoder().decode(await get(entry.route, entry.sha256))));
  let renderer, frame = 0, alive = true, skeleton, heldWeapon, root,eyeGlow;
  const textures = [], bitmaps = [], geometries = [], materials = [], events = new AbortController();
  const dispose = () => { alive = false; cancelAnimationFrame(frame); events.abort(); root?.removeFromParent();eyeGlow?.dispose(); heldWeapon?.dispose(); skeleton?.dispose(); geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); textures.forEach(t => t.dispose()); bitmaps.forEach(b => b.close()); renderer?.dispose(); };
  try {
    for (const t of entry.textures) { const bitmap = await createImageBitmap(new Blob([await get(t.route, t.sha256)], { type: 'image/png' })); bitmaps.push(bitmap); const texture = new THREE.Texture(bitmap); texture.colorSpace = THREE.SRGBColorSpace; texture.flipY = false; texture.needsUpdate = true; textures.push(texture); }
    const scene = worldScene ?? new THREE.Scene(); root = new THREE.Group();root.visible=!deferVisibility; scene.add(root);
    const bind = data.bind.map(b => new THREE.Matrix4().compose(new THREE.Vector3(...b.slice(4)), new THREE.Quaternion(...b.slice(0, 4)).normalize(), new THREE.Vector3(1, 1, 1)));
    const bones = data.bones.map((name, i) => { const bone = new THREE.Bone(); bone.name = name; bone.matrixAutoUpdate = false; bone.matrix.copy(bind[i]); root.add(bone); return bone; });
    skeleton = new THREE.Skeleton(bones, bind.map(m => m.clone().invert()));
    const backpack = hideBackpack ? withoutPlayerBackpack(data) : { bundle:data, removedTriangles:0 };
    const partMeshes = []; let parts = splitPlayerParts(backpack.bundle).filter(s=>s.part!=='gear'&&s.part!=='helmet'), gloveError = '', gloveStyle = entry.id;
    const originalHasHood=parts.some(s=>s.part==='hood')&&parts.some(s=>s.part==='skin');
    if(head&&head.id!==entry.id){
      const donor=validatePlayerBundle(JSON.parse(new TextDecoder().decode(await get(head.route,head.sha256))));
      const donorParts=fitHoodedHead(retargetPlayerHead(THREE,splitPlayerParts(donor).filter(s=>s.part==='skin'||s.part==='eyes'),donor,data),parts);
      if(!donorParts.length)throw Error('This character has no separable head');
      const textureIndices=new Map();
      for(const s of donorParts)if(!textureIndices.has(s.textureIndex)){const t=head.textures[s.textureIndex],bitmap=await createImageBitmap(new Blob([await get(t.route,t.sha256)],{type:'image/png'}));bitmaps.push(bitmap);const texture=new THREE.Texture(bitmap);texture.colorSpace=THREE.SRGBColorSpace;texture.flipY=false;texture.needsUpdate=true;textureIndices.set(s.textureIndex,textures.length);textures.push(texture);}
      parts=[...parts.filter(s=>s.part!=='skin'&&s.part!=='eyes'),...donorParts.map(s=>({...s,textureIndex:textureIndices.get(s.textureIndex)}))];
    }
    if (gloves && gloves.id !== entry.id && parts.some(p => p.part === 'gloves')) {
      try {
        const donor = validatePlayerBundle(JSON.parse(new TextDecoder().decode(await get(gloves.route, gloves.sha256))));
        const donorParts = retargetGloveParts(THREE, splitPlayerParts(donor).filter(p => p.part === 'gloves'), donor, data);
        if (!donorParts.length) throw Error('This soldier has no separable gloves');
        const textureIndices = new Map();
        for (const s of donorParts) if (!textureIndices.has(s.textureIndex)) {
          const t = gloves.textures[s.textureIndex]; if (!t) throw Error('Missing glove texture');
          const bitmap = await createImageBitmap(new Blob([await get(t.route, t.sha256)], { type: 'image/png' })); bitmaps.push(bitmap);
          const texture = new THREE.Texture(bitmap); texture.colorSpace = THREE.SRGBColorSpace; texture.flipY = false; texture.needsUpdate = true;
          textureIndices.set(s.textureIndex, textures.length); textures.push(texture);
        }
        parts = [...parts.filter(p => p.part !== 'gloves'), ...donorParts.map(s => ({ ...s, textureIndex: textureIndices.get(s.textureIndex) }))]; gloveStyle = gloves.id;
      } catch (error) {
        if (!isCurrent()) throw error;
        gloveError = 'Selected gloves unavailable · showing outfit gloves'; console.warn(gloveError, error.message);
      }
    }
    const capeBody={...data,surfaces:parts};
    if(firstPerson)parts=firstPersonParts(parts,data);
    const eyeCenters=eyeSurfaceCenters(parts);if(eyeCenters.length){eyeGlow=createEyeGlow(THREE,eyeCenters,normalizeCustomization(appearance).zombieEyeColor);eyeGlow.root.matrixAutoUpdate=false;root.add(eyeGlow.root);}
    for (const s of parts) {
      if (!textures[s.textureIndex]) throw Error('Missing player texture');
      const g = new THREE.BufferGeometry(); geometries.push(g);
      for (const [key, values, size, Type] of [['position', s.positions, 3, Float32Array], ['normal', s.normals, 3, Float32Array], ['uv', s.uvs, 2, Float32Array], ['skinIndex', s.skinIndex, 4, Uint16Array], ['skinWeight', s.skinWeight, 4, Float32Array]]) g.setAttribute(key, new THREE.BufferAttribute(new Type(values), size));
      const humanEyes=s.part==='eyes';
      if(humanEyes)g.setAttribute('operatorEyeUv',new THREE.BufferAttribute(humanEyeCoordinates(s,data),2));
      const m = humanEyes?configureHumanEyes(new THREE.MeshStandardMaterial({side:THREE.DoubleSide,roughness:.24,metalness:0})):new THREE.MeshLambertMaterial({ map: textures[s.textureIndex], side: THREE.DoubleSide, alphaTest: .15 }); materials.push(m);
      if(zombieEyeMaterial(s.material??''))configureZombieEyes(THREE,m,normalizeCustomization(appearance).zombieEyeColor);
      const mesh = new THREE.SkinnedMesh(g, m); mesh.bindMode = 'attached'; mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; root.add(mesh);
      mesh.userData.operatorPart=s.part;
      partMeshes.push({ mesh, part: s.part, color: s.part === 'skin'||humanEyes||zombieEyeMaterial(s.material??'') ? null : configurePlayerColor(THREE, m) });
    }
    if (!worldScene) {
    scene.add(new THREE.HemisphereLight(0xe7efe5, 0x27362f, 2)); const key = new THREE.DirectionalLight(0xffefd7, 2.4); key.position.set(60, -80, 110); scene.add(key);
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }); renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    const camera = new THREE.PerspectiveCamera(35, 1, .1, 1000); camera.up.set(0, 0, 1);
    let yaw = -.65, distance = 110, drag = null, start = performance.now(), motion = null, mapPose = null, focusGloves = false;
    try { motion = await loadMpPlayerMotion(fetchImpl); mapPose = createPoseMapper(motion.boneNames, { names: data.bones, bind: data.bind }); } catch (error) { console.warn('Player idle animation unavailable:', error.message); }
    const weaponBone = data.bones.indexOf('tag_weapon_right'), wristBone = data.bones.indexOf('j_wrist_ri');
    let weaponError = '';
    if (weapon && weaponBone >= 0 && motion?.clips.has('pb_stand_alert')) {
      try { heldWeapon = await loadPlayerWeapon(THREE, weapon, finish, get); root.add(heldWeapon.root); }
      catch (error) { if (!isCurrent()) throw error; weaponError = 'Selected weapon preview unavailable'; console.warn(weaponError, error.message); }
    } else if (weapon) weaponError = 'This model has no supported weapon pose';
    if (!isCurrent()) throw Error('Preview cancelled');
    const q = new THREE.Quaternion(), pos = new THREE.Vector3(), scale = new THREE.Vector3(1, 1, 1), weaponMatrix = new THREE.Matrix4(),leftGrip=new THREE.Matrix4(), focusTarget = new THREE.Vector3(), leftWrist = new THREE.Vector3();
    const leftWristBone = data.bones.indexOf('j_wrist_le');
    const setAppearance = value => { const a = normalizeCustomization(value);eyeGlow?.setColor(a.zombieEyeColor); for (const p of partMeshes) { p.mesh.visible = p.part==='hood'||a.accessories[p.part] !== false; p.color?.(a.accessoryColors[p.part] ?? a);p.mesh.material.userData?.setZombieEyeColor?.(a.zombieEyeColor); } };
    const setFocus = area => { focusGloves = area === 'gloves'; };
    setAppearance(appearance);
    if (!worldScene) {
    canvas.addEventListener('pointerdown', e => { drag = e.clientX; canvas.setPointerCapture(e.pointerId); }, { signal: events.signal });
    canvas.addEventListener('pointermove', e => { if (drag === null) return; yaw += (e.clientX - drag) * .01; drag = e.clientX; }, { signal: events.signal });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, () => drag = null, { signal: events.signal });
    canvas.addEventListener('wheel', e => { e.preventDefault(); distance = Math.max(85, Math.min(230, distance + e.deltaY * .08)); }, { passive: false, signal: events.signal });
    canvas.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight', '+', '=', '-', 'Home'].includes(e.key)) return;
      e.preventDefault();
      if (e.key === 'ArrowLeft') yaw -= .15;
      if (e.key === 'ArrowRight') yaw += .15;
      if (e.key === '+' || e.key === '=') distance = Math.max(85, distance - 10);
      if (e.key === '-') distance = Math.min(230, distance + 10);
      if (e.key === 'Home') { yaw = -.65; distance = 110; }
    }, { signal: events.signal });
    }
    let width = 0, height = 0;
    let activeClip='pb_stand_alert',animationTime=0,emoteMotion=null,weaponGeneration=0;
    async function setWeapon(entry,skin=null){const generation=++weaponGeneration;if(!entry){heldWeapon?.root.removeFromParent();heldWeapon?.dispose();heldWeapon=null;return;}const item=await loadPlayerWeapon(THREE,entry,skin,get);if(!alive||generation!==weaponGeneration){item.dispose();return;}heldWeapon?.root.removeFromParent();heldWeapon?.dispose();heldWeapon=item;root.add(item.root);item.root.visible=!root.userData.emote;}
    try{emoteMotion=createEmoteRetargeter(THREE,await loadOperatorEmotes(fetchImpl),data);}catch(error){console.warn('Emote motion unavailable:',error.message);}
    function applyEmote(value){const emote=readOperatorEmote(value),pose=emote&&emoteMotion?.sample(emote.id,emote.elapsed);root.userData.emote=pose?emote.id:null;if(heldWeapon)heldWeapon.root.visible=!pose;if(!pose)return;
      const duration=OPERATOR_EMOTES.find(e=>e.id===emote.id).seconds,blend=Math.min(1,emote.elapsed/.2,(duration-emote.elapsed)/.2),blendQ=new THREE.Quaternion(),blendP=new THREE.Vector3(),currentQ=new THREE.Quaternion(),currentP=new THREE.Vector3(),currentScale=new THREE.Vector3();
      pose.forEach((m,i)=>{m.decompose(blendP,blendQ,scale);bones[i].matrix.decompose(currentP,currentQ,currentScale);bones[i].matrix.compose(currentP.lerp(blendP,blend),currentQ.slerp(blendQ,blend),currentScale);bones[i].matrixWorldNeedsUpdate=true;});
      if(eyeGlow){const i=data.bones.indexOf('j_head');eyeGlow.root.matrix.multiplyMatrices(bones[i].matrix,skeleton.boneInverses[i]);eyeGlow.root.matrixWorldNeedsUpdate=true;}
    }
    function updatePose(now,clip='pb_stand_alert',loop=true) {
      if (motion?.clips.has(clip)) { const pose = mapPose(motion.sample(clip, (now - start) / 1000,{loop})); bones.forEach((b, i) => { const o = i * 8; q.fromArray(pose, o).normalize(); pos.fromArray(pose, o + 4); b.matrix.compose(pos, q, scale); b.matrixWorldNeedsUpdate = true; }); }
      if(eyeGlow){const i=data.bones.indexOf('j_head');if(i>=0){eyeGlow.root.matrix.multiplyMatrices(bones[i].matrix,skeleton.boneInverses[i]);eyeGlow.root.matrixWorldNeedsUpdate=true;}}
      if (heldWeapon) {
        weaponMatrix.copy(bones[weaponBone].matrix);
        // Armory meshes are first-person geometry, not world-model geometry.
        // Retain authored weapon orientation but anchor their grip at the hand;
        // the world-model tag's position otherwise floats ahead of the fingers.
        if(wristBone<0||!heldWeapon.attachToWrist(bones[wristBone].matrix,weaponMatrix))heldWeapon.attach(weaponMatrix);
        const trigger=heldWeapon.handMatrix('right',leftGrip);if(trigger)fitGripWrist(THREE,bones,data.bones,'ri',trigger);
        const support=heldWeapon.leftHandMatrix(leftGrip);if(support)root.userData.grip=fitSupportHand(THREE,bones,data.bones,support);
      }
    }
    function render(now) {
      if (!alive) return;
      const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
      if (w !== width || h !== height) { width = w; height = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
      updatePose(now);
      focusTarget.set(0, 0, 36);
      if (focusGloves && wristBone >= 0) { focusTarget.setFromMatrixPosition(bones[wristBone].matrix); if (leftWristBone >= 0) focusTarget.add(leftWrist.setFromMatrixPosition(bones[leftWristBone].matrix)).multiplyScalar(.5); }
      const d = (focusGloves ? distance * .4 : distance) * Math.max(1, .8 / camera.aspect); camera.position.set(focusTarget.x + Math.cos(yaw) * d, focusTarget.y + Math.sin(yaw) * d, focusTarget.z + (focusGloves ? 5 : 12)); camera.lookAt(focusTarget); renderer.render(scene, camera); frame = requestAnimationFrame(render);
    }
    status.textContent = [gloveError, weaponError].filter(Boolean).join(' · '); status.hidden = !status.textContent; if (canvas) { canvas.dataset.previewPhase = 'player-idle';canvas.dataset.previewHead=head?.id??entry.id; canvas.dataset.heldWeapon = heldWeapon ? weapon.id : ''; canvas.dataset.gloveStyle = gloveStyle; }
    updatePose(start); if (!worldScene) render(start);
    return { root,setWeapon,emoteReady:!!emoteMotion,poseEmote:applyEmote, update: seconds => updatePose(start + seconds * 1000), animate(state,dt){const pick=selectPlayerClip(state);if(pick.clip!==activeClip){activeClip=pick.clip;animationTime=0;}const speed=Math.hypot(state.vel?.[0]??0,state.vel?.[1]??0),nativeSpeed=motion?.clips.get(activeClip)?.speed,rate=nativeSpeed>1&&speed>20?Math.min(2,Math.max(.5,speed/nativeSpeed)):1;animationTime+=Math.max(0,Math.min(.1,dt))*rate;updatePose(start+animationTime*1000,motion?.clips.has(activeClip)?activeClip:'pb_stand_alert',pick.loop);applyEmote(state.emote);},dispose, setAppearance, setFocus,hasHood:originalHasHood,parts: [...new Set(parts.map(p => p.part))].filter(p => p !== 'skin'), weaponReady: !!heldWeapon, backpackTrianglesRemoved:backpack.removedTriangles, capeBody,
      attachmentMatrix(name, target) { const i = data.bones.indexOf(name); return i < 0 ? target.identity() : target.multiplyMatrices(bones[i].matrix, skeleton.boneInverses[i]); } };
  } catch (error) { dispose(); throw error; }
}
