import { validateWeaponBundle, configureOriginalSampler } from './customization-preview.mjs';
import { createWeaponRig } from './game/weapon-rig.mjs';
import { applyWeaponFinish } from './weapon-cosmetics.mjs';
import {loadWeaponGrips,weaponGripTransform} from './weapon-grip.mjs';

// The customization preview uses the selected armory mesh at its authored gun
// origin. This is a preview attachment, not a new gameplay loadout grant.
export async function loadPlayerWeapon(THREE, entry, finish, get) {
  const textures = [], bitmaps = [], materials = [], cache = new Map(); let rig;
  const dispose = () => { rig?.dispose(); materials.forEach(m => m.dispose()); textures.forEach(t => t.dispose()); bitmaps.forEach(b => b.close()); };
  const image = async (asset, color = true, sampler = null) => {
    const key = asset.route + ':' + color + ':' + sampler;
    if (cache.has(key)) return cache.get(key);
    const bitmap = await createImageBitmap(new Blob([await get(asset.route, asset.sha256)], { type: 'image/png' })); bitmaps.push(bitmap);
    const texture = new THREE.Texture(bitmap); textures.push(texture);
    texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace; texture.flipY = false;
    if (sampler !== null) configureOriginalSampler(THREE, texture, sampler);
    texture.needsUpdate = true; cache.set(key, texture); return texture;
  };
  try {
    const bundle = validateWeaponBundle(JSON.parse(new TextDecoder().decode(await get(entry.route, entry.sha256))));
    const originals = entry.textures ?? [{ route: entry.textureRoute, sha256: entry.textureSha256 }];
    for (const [i, surface] of bundle.surfaces.entries()) {
      const texture = originals[surface.textureIndex ?? 0]; if (!texture) throw Error('Missing held weapon texture');
      const links = bundle.materials?.[i]?.links ?? [];
      const map = await image(texture, true, links.find(l => l.semantic === 3 && l.nameHash === 2695565377)?.samplerState ?? null);
      const material = surface.normals.length ? new THREE.MeshStandardMaterial({ map, roughness:.78,metalness:.15,side:THREE.DoubleSide }) : new THREE.MeshBasicMaterial({map,side:THREE.DoubleSide,transparent:true}); materials.push(material);
    }
    await applyWeaponFinish({THREE,entry,bundle,finish,materials,resources:textures,bitmaps,image:(route,sha256,color,sampler)=>image({route,sha256},color,sampler)});
    rig = createWeaponRig(THREE, bundle, materials, materials, { hiddenBoneIndices: entry.visibility?.hiddenBoneIndices ?? [] });
    const origin = bundle.bindPose[Math.max(0, bundle.boneNames?.indexOf('j_gun') ?? 0)];
    const mount = new THREE.Group(); mount.matrixAutoUpdate = false; mount.add(rig.root);mount.userData.finishId=finish?.id??'standard';
    const inverseGun = new THREE.Matrix4().compose(new THREE.Vector3(...origin.slice(4, 7)), new THREE.Quaternion(...origin.slice(0, 4)).normalize(), new THREE.Vector3(1, 1, 1)).invert();
    rig.root.applyMatrix4(inverseGun);
    const measured=await loadWeaponGrips().catch(()=>({})),grip=measured[entry.id]?.modelSha256===entry.sha256?measured[entry.id]:null;
    return { root: mount,grip, dispose, attach(matrix) { mount.matrix.copy(matrix); mount.matrixWorldNeedsUpdate = true; },attachToWrist(wrist,orientation){if(!grip)return false;weaponGripTransform(THREE,grip,wrist,mount.matrix,orientation);mount.matrixWorldNeedsUpdate=true;return true;},handMatrix(side,target=new THREE.Matrix4()){return grip?target.copy(mount.matrix).multiply(new THREE.Matrix4().fromArray(grip[side])):null;},leftHandMatrix(target=new THREE.Matrix4()){return this.handMatrix('left',target);} };
  } catch (error) { dispose(); throw error; }
}
