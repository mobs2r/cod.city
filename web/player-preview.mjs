import { sha256Hex } from './runtime/slice-loader.mjs';
import { loadMpPlayerMotion, createPoseMapper,selectPlayerClip } from './game/mp-player-anim.mjs';
import { splitPlayerParts, configurePlayerColor,firstPersonParts } from './player-parts.mjs';
import { loadPlayerWeapon } from './player-weapon.mjs';
import { normalizeCustomization } from './customization.mjs';
import { retargetGloveParts } from './player-gloves.mjs';
import {attachRetailHead} from './player-heads.mjs';
import {configureSkinTone,isSkinSurface} from './game/skin-tone.mjs';
import {headAllowsSkinTone} from './game/head-models.mjs';
import {humanEyeCoordinates,configureHumanEyes} from './player-eyes.mjs';
import { withoutPlayerBackpack, mountPlayerCharm } from './player-backpack.mjs';
import {configureZombieEyes,zombieEyeMaterial} from './game/zombie-eyes.mjs';
import {eyeSurfaceCenters,createEyeGlow} from './game/eye-glow.mjs';
import {fitSupportHand,fitGripWrist} from './hand-ik.mjs';
import {loadOperatorEmotes,createEmoteRetargeter,readOperatorEmote,OPERATOR_EMOTES} from './operator-emotes.mjs';
import {createJacketHem} from './jacket-hem.mjs';
import {cosmeticObject} from './cosmetic-glb.mjs';
import {KAYKIT_SKINS} from './cosmetics/kaykit/catalog.mjs';
import {createEmoteBubble} from './emote-bubbles.mjs';

export function validatePlayerBundle(b) {
  if (b?.schema !== 1 || !Array.isArray(b.bones) || !b.bones.length || b.bones.length > 160 || b.bind?.length !== b.bones.length || b.bind.some(p => p.length !== 7 || p.some(n => !Number.isFinite(n))) || !Array.isArray(b.surfaces) || !b.surfaces.length || b.surfaces.length > 128) throw Error('Invalid player skeleton');
  for (const s of b.surfaces) {
    const n = s.positions?.length / 3;
    if (!Number.isInteger(n) || n < 3 || n > 300000 || n % 3 || s.normals?.length !== n * 3 || s.uvs?.length !== n * 2 || s.skinIndex?.length !== n * 4 || s.skinWeight?.length !== n * 4 || !Number.isInteger(s.textureIndex) || s.textureIndex < 0 || ![s.positions, s.normals, s.uvs, s.skinWeight].every(a => a.every(Number.isFinite)) || s.skinIndex.some(i => !Number.isInteger(i) || i < 0 || i >= b.bones.length)) throw Error('Invalid player mesh');
    for (let i = 0; i < n; i++) if (Math.abs(s.skinWeight.slice(i * 4, i * 4 + 4).reduce((a, v) => a + v, 0) - 1) > .001) throw Error('Invalid player weights');
  }
  return b;
}

export async function mountPlayerPreview(canvas, entry, status, isCurrent, appearance, { weapon = null, finish = null, gloves = null, head = null, firstPerson = false, deferVisibility=false,hideBackpack = false, worldScene = null, fetchImpl = fetch, showcase = false } = {}) {
  const THREE = await import('./vendor/three/three.module.js');
  const get = async (route, hash) => { const r = await fetchImpl(route, { cache: 'no-store' }); if (!r.ok) throw Error('Player asset unavailable'); const bytes = new Uint8Array(await r.arrayBuffer()); if (await sha256Hex(bytes) !== hash) throw Error('Player asset verification failed'); if (!isCurrent()) throw Error('Preview cancelled'); return bytes; };
  const data = validatePlayerBundle(JSON.parse(new TextDecoder().decode(await get(entry.route, entry.sha256))));
  let renderer, frame = 0, alive = true, skeleton, heldWeapon, root,eyeGlow,dust=null, charm=null, headPiece=null, skinPiece=null, bubble=null;
  const textures = [], bitmaps = [], geometries = [], materials = [], hemAnimators = [], events = new AbortController();
  const dispose = () => { alive = false; cancelAnimationFrame(frame); events.abort(); root?.removeFromParent();charm?.dispose();headPiece?.dispose();skinPiece?.dispose();bubble?.dispose();eyeGlow?.dispose();dust?.geometry.dispose();dust?.material.dispose(); heldWeapon?.dispose(); skeleton?.dispose(); geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); textures.forEach(t => t.dispose()); bitmaps.forEach(b => b.close()); renderer?.dispose(); };
  try {
    for (const t of entry.textures) { const bitmap = await createImageBitmap(new Blob([await get(t.route, t.sha256)], { type: 'image/png' })); bitmaps.push(bitmap); const texture = new THREE.Texture(bitmap); texture.colorSpace = THREE.SRGBColorSpace; texture.flipY = false; texture.needsUpdate = true; textures.push(texture); }
    const scene = worldScene ?? new THREE.Scene(); root = new THREE.Group();root.visible=!deferVisibility; scene.add(root);
    const bind = data.bind.map(b => new THREE.Matrix4().compose(new THREE.Vector3(...b.slice(4)), new THREE.Quaternion(...b.slice(0, 4)).normalize(), new THREE.Vector3(1, 1, 1)));
    const bones = data.bones.map((name, i) => { const bone = new THREE.Bone(); bone.name = name; bone.matrixAutoUpdate = false; bone.matrix.copy(bind[i]); root.add(bone); return bone; });
    skeleton = new THREE.Skeleton(bones, bind.map(m => m.clone().invert()));
    const backpack = hideBackpack ? withoutPlayerBackpack(data) : { bundle:data, removedTriangles:0 };
    const partMeshes = []; let parts = splitPlayerParts(backpack.bundle).filter(s=>s.part!=='helmet'), gloveError = '', gloveStyle = entry.id;
    const originalHasHood=parts.some(s=>s.part==='hood')&&parts.some(s=>s.part==='skin');
    const cosmeticHead=head&&(head.kind==='hat'||head.kind==='hair')?head:null;
    if(head&&!cosmeticHead&&head.id!==entry.id){
      const donor=validatePlayerBundle(JSON.parse(new TextDecoder().decode(await get(head.route,head.sha256))));
      const donorParts=attachRetailHead(THREE,splitPlayerParts(donor).filter(s=>s.part==='skin'||s.part==='eyes'),donor,data,parts,{scale:head.scale,offset:head.offset});
      if(!donorParts.length)throw Error('This character has no separable head');
      const textureIndices=new Map();
      for(const s of donorParts)if(!textureIndices.has(s.textureIndex)){const t=head.textures[s.textureIndex],bitmap=await createImageBitmap(new Blob([await get(t.route,t.sha256)],{type:'image/png'}));bitmaps.push(bitmap);const texture=new THREE.Texture(bitmap);texture.colorSpace=THREE.SRGBColorSpace;texture.flipY=false;texture.needsUpdate=true;textureIndices.set(s.textureIndex,textures.length);textures.push(texture);}
      parts=[...parts.filter(s=>s.part!=='skin'&&s.part!=='eyes'),...donorParts.map(s=>({...s,textureIndex:textureIndices.get(s.textureIndex),fromHead:true}))];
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
      const hem=s.part==='uniform'?createJacketHem(s,parts.filter(p=>p.part==='pants')):null;
      for (const [key, values, size, Type] of [['position', hem?.positions??s.positions, 3, Float32Array], ['normal', s.normals, 3, Float32Array], ['uv', s.uvs, 2, Float32Array], ['skinIndex', s.skinIndex, 4, Uint16Array], ['skinWeight', s.skinWeight, 4, Float32Array]]) g.setAttribute(key, new THREE.BufferAttribute(new Type(values), size));
      if(hem)hemAnimators.push({hem,attribute:g.attributes.position});
      const humanEyes=s.part==='eyes';
      if(humanEyes)g.setAttribute('operatorEyeUv',new THREE.BufferAttribute(humanEyeCoordinates(s,data),2));
      const m = humanEyes?configureHumanEyes(new THREE.MeshStandardMaterial({side:THREE.DoubleSide,roughness:.24,metalness:0})):new THREE.MeshLambertMaterial({ map: textures[s.textureIndex], side: THREE.DoubleSide, alphaTest: .15 }); materials.push(m);
      if(zombieEyeMaterial(s.material??''))configureZombieEyes(THREE,m,normalizeCustomization(appearance).zombieEyeColor);
      const mesh = new THREE.SkinnedMesh(g, m); mesh.bindMode = 'attached'; mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false; root.add(mesh);
      mesh.userData.operatorPart=s.part;
      const skinTone=isSkinSurface(s)?configureSkinTone(THREE,m):null;
      partMeshes.push({ mesh, part: s.part, fromHead:!!s.fromHead, skinTone, color: s.part === 'skin'||humanEyes||zombieEyeMaterial(s.material??'') ? null : configurePlayerColor(THREE, m) });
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
    charm = mountPlayerCharm({ THREE, root, bones, boneNames: data.bones, boneInverses: skeleton.boneInverses, bundle: data, fetchImpl, firstPerson });
    const headHolder=new THREE.Group();headHolder.matrixAutoUpdate=false;headHolder.name='head-cosmetic';root.add(headHolder);
    const headBone=data.bones.indexOf('j_head');let skinShown=false;
    const placeHead=()=>{if(skinShown)headHolder.matrix.makeTranslation(0,0,52);else if(headBone>=0)headHolder.matrix.multiplyMatrices(bones[headBone].matrix,skeleton.boneInverses[headBone]);headHolder.matrixWorldNeedsUpdate=true;};
    const showBubble=emote=>{if(!bubble)return;if(emote&&emote.elapsed<2)bubble.show(emote.id);else bubble.hide();};
    const setAppearance = value => { const a = normalizeCustomization(value);const tintHead=headAllowsSkinTone(a.head, head&&Object.hasOwn(head,'tintSkin')?head.tintSkin:undefined);charm?.setId(a.charm);eyeGlow?.setColor(a.zombieEyeColor);headPiece?.setTint(a.accessoryColors.hair?.tint); for (const p of partMeshes) { if(skinShown)p.mesh.visible=false;else if(p.part==='hood')p.mesh.visible=!cosmeticHead;else p.mesh.visible=a.accessories[p.part] !== false; p.color?.(a.accessoryColors[p.part] ?? a);if(p.skinTone)p.skinTone(p.fromHead&&!tintHead?null:a.skinTone);p.mesh.material.userData?.setZombieEyeColor?.(a.zombieEyeColor); } if(heldWeapon)heldWeapon.root.visible=!skinShown&&!root.userData.emote; };
    const setFocus = area => { focusGloves = area === 'gloves'; };
    const updateHem=(dt,state={})=>{const speed=Math.hypot(state.vel?.[0]??0,state.vel?.[1]??0);for(const {hem,attribute} of hemAnimators){attribute.array.set(hem.step(dt,speed));attribute.needsUpdate=true;}};
    let dissolveActive=false,dustBase=null;
    function setDissolve(amount){
      const progress=Math.max(0,Math.min(1,Number.isFinite(amount)?amount:0)),active=progress>0,wasActive=dissolveActive;
      if(active!==dissolveActive){dissolveActive=active;for(const material of materials){material.alphaHash=active;material.needsUpdate=true;}}
      for(const material of materials)material.opacity=1-progress;
      if(!dust&&active){
        const source=partMeshes.filter(p=>p.part!=='eyes'&&p.mesh.visible),count=240,values=new Float32Array(count*3),point=new THREE.Vector3();
        for(let i=0;i<count;i++){const mesh=source[i%source.length]?.mesh;if(!mesh)break;mesh.getVertexPosition((i*97)%mesh.geometry.attributes.position.count,point);point.toArray(values,i*3);}
        dustBase=values.slice();const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(values,3));
        dust=new THREE.Points(geometry,new THREE.PointsMaterial({color:0x9effdb,size:2.4,sizeAttenuation:true,transparent:true,opacity:0,depthWrite:false,blending:THREE.AdditiveBlending}));dust.frustumCulled=false;root.add(dust);
      }
      if(dust){dust.visible=active;dust.material.opacity=Math.sin(progress*Math.PI)*.75;const a=dust.geometry.attributes.position;
        for(let i=0;i<a.count;i++){const o=i*3,drift=progress*progress;a.array[o]=dustBase[o]+Math.sin(i*12.9898)*drift*5;a.array[o+1]=dustBase[o+1]+Math.cos(i*4.1414)*drift*5;a.array[o+2]=dustBase[o+2]+drift*(5+(i%11));}a.needsUpdate=true;}
      if(heldWeapon)heldWeapon.root.visible=!skinShown&&!root.userData.emote&&progress<.35;
      if(!active&&wasActive)setAppearance(appearance);
    }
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
    async function setWeapon(entry,skin=null){const generation=++weaponGeneration;if(!entry){heldWeapon?.root.removeFromParent();heldWeapon?.dispose();heldWeapon=null;return;}const item=await loadPlayerWeapon(THREE,entry,skin,get);if(!alive||generation!==weaponGeneration){item.dispose();return;}heldWeapon?.root.removeFromParent();heldWeapon?.dispose();heldWeapon=item;root.add(item.root);item.root.visible=!skinShown&&!root.userData.emote;}
    try{emoteMotion=createEmoteRetargeter(THREE,await loadOperatorEmotes(fetchImpl),data);}catch(error){console.warn('Emote motion unavailable:',error.message);}
    function applyEmote(value){const emote=readOperatorEmote(value),pose=emote&&emoteMotion?.sample(emote.id,emote.elapsed);root.userData.emote=pose?emote.id:null;if(heldWeapon)heldWeapon.root.visible=!skinShown&&!pose;showBubble(pose?emote:null);placeHead();if(!pose)return;
      const entry=OPERATOR_EMOTES.find(e=>e.id===emote.id),blend=entry.walk?Math.min(1,emote.elapsed/.2):Math.min(1,emote.elapsed/.2,(entry.seconds-emote.elapsed)/.2),blendQ=new THREE.Quaternion(),blendP=new THREE.Vector3(),currentQ=new THREE.Quaternion(),currentP=new THREE.Vector3(),currentScale=new THREE.Vector3();
      pose.forEach((m,i)=>{m.decompose(blendP,blendQ,scale);bones[i].matrix.decompose(currentP,currentQ,currentScale);bones[i].matrix.compose(currentP.lerp(blendP,blend),currentQ.slerp(blendQ,blend),currentScale);bones[i].matrixWorldNeedsUpdate=true;});
      if(eyeGlow){const i=data.bones.indexOf('j_head');eyeGlow.root.matrix.multiplyMatrices(bones[i].matrix,skeleton.boneInverses[i]);eyeGlow.root.matrixWorldNeedsUpdate=true;}
      charm?.update();placeHead();
    }
    function updatePose(now,clip='pb_stand_alert',loop=true) {
      if (motion?.clips.has(clip)) { const pose = mapPose(motion.sample(clip, (now - start) / 1000,{loop})); bones.forEach((b, i) => { const o = i * 8; q.fromArray(pose, o).normalize(); pos.fromArray(pose, o + 4); b.matrix.compose(pos, q, scale); b.matrixWorldNeedsUpdate = true; }); }
      if(eyeGlow){const i=data.bones.indexOf('j_head');if(i>=0){eyeGlow.root.matrix.multiplyMatrices(bones[i].matrix,skeleton.boneInverses[i]);eyeGlow.root.matrixWorldNeedsUpdate=true;}}
      charm?.update();placeHead();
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
    function applyRagdoll(death) {
      // Animated death clips are only used on firm ground. An airborne body
      // instead starts from the neutral pose and tumbles with independently
      // swinging arms, legs and head as its simulated root falls/settles.
      const age=Math.max(0,death.age??0),settle=death.impactAge===null?0:Math.min(1,(death.impactAge??0)*2.5);
      const motion=Math.min(1,age*3),swing=Math.exp(-Math.max(0,death.impactAge??0)*3);
      const pivot=new THREE.Vector3(-3.44,0,37),point=new THREE.Vector3(),rotation=new THREE.Quaternion(),orientation=new THREE.Quaternion(),position=new THREE.Vector3(),boneScale=new THREE.Vector3();
      const rotate=(axis,angle,anchor,predicate)=>{
        rotation.setFromAxisAngle(axis,angle);
        bones.forEach((bone,i)=>{if(!predicate(data.bones[i]))return;bone.matrix.decompose(position,orientation,boneScale);position.sub(anchor).applyQuaternion(rotation).add(anchor);orientation.premultiply(rotation);bone.matrix.compose(position,orientation,boneScale);bone.matrixWorldNeedsUpdate=true;});
      };
      const all=()=>true;
      rotate(new THREE.Vector3(0,1,0),motion*(.4+Math.min(1,Math.abs(death.vel?.[2]??0)/450)*.45)+settle*.55,pivot,all);
      rotate(new THREE.Vector3(1,0,0),Math.sin(age*6)*.24*swing,pivot,all);
      for(const side of ['le','ri']){
        const sign=side==='le'?1:-1, arm=new RegExp(`(?:clavicle|shoulder|elbow|wrist|thumb|index|mid).*_${side}(?:_|$)`),leg=new RegExp(`(?:hip|knee|ankle|ball).*_${side}(?:_|$)`);
        const shoulder=data.bones.indexOf(`j_shoulder_${side}`),hip=data.bones.indexOf(`j_hip_${side}`);
        if(shoulder>=0){point.setFromMatrixPosition(bones[shoulder].matrix);rotate(new THREE.Vector3(0,1,0),sign*(.3+Math.sin(age*9+sign)*.25*swing),point,name=>arm.test(name));}
        if(hip>=0){point.setFromMatrixPosition(bones[hip].matrix);rotate(new THREE.Vector3(1,0,0),sign*(.16+Math.cos(age*8+sign)*.18*swing),point,name=>leg.test(name));}
      }
      const neck=data.bones.indexOf('j_neck');
      if(neck>=0){point.setFromMatrixPosition(bones[neck].matrix);rotate(new THREE.Vector3(1,0,0),-.14*motion+.1*Math.sin(age*7)*swing,point,name=>/^(j_(head|jaw|eye|brow|lip|mouth)|j_helmet)/.test(name));}
    }
    const motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
    let showcaseEmote = null, showcaseHold = start + 1500, showcaseStill = false, showcaseSeq = 0;
    function playShowcase(now) {
      if (!emoteMotion) return false;
      if (showcaseEmote) {
        const elapsed = (now - showcaseEmote.start) / 1000;
        if (elapsed < showcaseEmote.seconds) { applyEmote({ id: showcaseEmote.id, elapsed, seq: showcaseEmote.seq }); return true; }
        showcaseEmote = null; showcaseHold = now + 1400;
        if (heldWeapon) heldWeapon.root.visible = true;
        return false;
      }
      if (now < showcaseHold) return false;
      // The turntable plays the whole registry, including 100STYLE walks, not only the eight equipped slots.
      const meta = OPERATOR_EMOTES[Math.floor(Math.random() * OPERATOR_EMOTES.length)];
      if (!meta) return false;
      showcaseEmote = { id: meta.id, start: now, seconds: meta.seconds, seq: ++showcaseSeq };
      applyEmote({ id: meta.id, elapsed: 0, seq: showcaseEmote.seq });
      return true;
    }
    function stepShowcase(now) {
      if (!showcase || worldScene) return false;
      if (motionQuery.matches) {
        if (!showcaseStill) { if (!applyLobbyPose(start)) updatePose(start); showcaseStill = true; if (canvas) canvas.dataset.previewPhase = 'showcase-still'; }
        return true;
      }
      if (drag === null) yaw += 0.004;
      if (playShowcase(now)) { if (canvas) canvas.dataset.previewPhase = 'showcase-emote'; return true; }
      if (canvas) canvas.dataset.previewPhase = 'showcase-turn';
      return false;
    }
    const lobbyPoses = ['folded', 'at-ease'];
    function applyLobbyPose(now) {
      // Unarmed menu previews cycle two Quaternius idles. A held weapon keeps
      // the alert pose so the grip stays on the gun.
      if (heldWeapon || !emoteMotion) return false;
      const emote = OPERATOR_EMOTES.find(item => item.id === lobbyPoses[Math.floor((now - start) / 7000) % lobbyPoses.length]);
      const pose = emote && emoteMotion.sample(emote.id, ((now - start) / 1000) % emote.seconds);
      if (!pose) return false;
      pose.forEach((matrix, i) => { matrix.decompose(pos, q, scale); bones[i].matrix.compose(pos, q, scale); bones[i].matrixWorldNeedsUpdate = true; });
      const headBone = data.bones.indexOf('j_head');
      if (eyeGlow && headBone >= 0) { eyeGlow.root.matrix.multiplyMatrices(bones[headBone].matrix, skeleton.boneInverses[headBone]); eyeGlow.root.matrixWorldNeedsUpdate = true; }
      placeHead();
      if (canvas) canvas.dataset.previewPhase = 'lobby-pose';
      return true;
    }
    function render(now) {
      if (!alive) return;
      const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
      if (w !== width || h !== height) { width = w; height = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
      if (!stepShowcase(now) && !applyLobbyPose(now)) updatePose(now);
      updateHem(1/60);
      focusTarget.set(0, 0, 36);
      if (focusGloves && wristBone >= 0) { focusTarget.setFromMatrixPosition(bones[wristBone].matrix); if (leftWristBone >= 0) focusTarget.add(leftWrist.setFromMatrixPosition(bones[leftWristBone].matrix)).multiplyScalar(.5); }
      const d = (focusGloves ? distance * .4 : distance) * Math.max(1, .8 / camera.aspect); camera.position.set(focusTarget.x + Math.cos(yaw) * d, focusTarget.y + Math.sin(yaw) * d, focusTarget.z + (focusGloves ? 5 : 12)); camera.lookAt(focusTarget); renderer.render(scene, camera); frame = requestAnimationFrame(render);
    }
    status.textContent = [gloveError, weaponError].filter(Boolean).join(' · '); status.hidden = !status.textContent; if (canvas) { canvas.dataset.previewPhase = 'player-idle';canvas.dataset.previewHead=head?.id??entry.id; canvas.dataset.heldWeapon = heldWeapon ? weapon.id : ''; canvas.dataset.gloveStyle = gloveStyle; }
    if (worldScene || !applyLobbyPose(start)) updatePose(start); if (!worldScene) render(start);
    const mountPiece=async(item,parent,options)=>{const bytes=await get(item.route,item.sha256);if(!alive)return null;const piece=await cosmeticObject(THREE,bytes,options);if(!alive){piece.dispose();return null;}parent.add(piece.object);return piece;};
    const wantedSkin=!worldScene?KAYKIT_SKINS.find(s=>s.id===normalizeCustomization(appearance).operatorSkin):null;
    if(wantedSkin)mountPiece(wantedSkin,root,{place:'skin'}).then(piece=>{if(!piece)return;skinPiece=piece;skinShown=true;setAppearance(appearance);placeHead();}).catch(error=>console.warn('Operator skin unavailable',error.message));
    if(cosmeticHead)mountPiece(cosmeticHead,headHolder,{place:cosmeticHead.place,tint:cosmeticHead.tint}).then(piece=>{if(!piece)return;headPiece=piece;headPiece.setTint(normalizeCustomization(appearance).accessoryColors.hair?.tint);setAppearance(appearance);placeHead();}).catch(error=>console.warn('Head cosmetic unavailable',error.message));
    createEmoteBubble(THREE).then(item=>{if(!alive){item.dispose();return;}bubble=item;headHolder.add(item.object);placeHead();}).catch(()=>{});
    return { root,setWeapon,setDissolve,emoteReady:!!emoteMotion,poseEmote:applyEmote, update: seconds => updatePose(start + seconds * 1000), animate(state,dt){const pick=state.ragdoll?{clip:'pb_stand_alert',loop:true}:selectPlayerClip(state);if(pick.clip!==activeClip){activeClip=pick.clip;animationTime=0;}const speed=Math.hypot(state.vel?.[0]??0,state.vel?.[1]??0),nativeSpeed=motion?.clips.get(activeClip)?.speed,rate=nativeSpeed>1&&speed>20?Math.min(2,Math.max(.5,speed/nativeSpeed)):1;animationTime+=Math.max(0,Math.min(.1,dt))*rate;updatePose(start+animationTime*1000,motion?.clips.has(activeClip)?activeClip:'pb_stand_alert',pick.loop);if(state.ragdoll)applyRagdoll(state.ragdoll);applyEmote(state.emote);updateHem(dt,state);},dispose, setAppearance, setFocus,hasHood:originalHasHood,parts: [...new Set(parts.map(p => p.part).concat(cosmeticHead?.kind==='hair'?['hair']:[]))].filter(p => p !== 'skin'), weaponReady: !!heldWeapon, backpackTrianglesRemoved:backpack.removedTriangles, capeBody,
      posedMatrix(name, target) { const i = data.bones.indexOf(name); return i < 0 ? null : target.copy(bones[i].matrix); },
      attachmentMatrix(name, target) { const i = data.bones.indexOf(name); return i < 0 ? target.identity() : target.multiplyMatrices(bones[i].matrix, skeleton.boneInverses[i]); } };
  } catch (error) { dispose(); throw error; }
}
