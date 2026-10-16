// Open hand built from the selected soldier's original unposed arm/glove
// surfaces, not the weapon-grip bake. Coordinates are wrist-relative.
export function appendPillPalm({THREE,group,parts,bundle,maps,resources,tint=()=>{}}){
  const index=name=>bundle.bones.indexOf(name),wi=index('j_wrist_le');if(wi<0)return;
  const point=i=>new THREE.Vector3(...bundle.bind[i].slice(4,7));
  const finger=index('j_mid_le_1')>=0?index('j_mid_le_1'):index('j_index_le_1'),thumb=index('j_thumb_le_1');if(finger<0||thumb<0)return;
  const wrist=point(wi),x=point(finger).sub(wrist).normalize(),z=new THREE.Vector3().crossVectors(x,point(thumb).sub(wrist)).normalize(),y=new THREE.Vector3().crossVectors(z,x).normalize();
  const p=new THREE.Vector3(),n=new THREE.Vector3();
  for(const part of parts){const positions=[],normals=[],uvs=[];
    for(let v=0;v<part.positions.length/3;v+=3){let left=true;
      for(let k=v;k<v+3;k++)for(let s=0;s<4;s++)if(part.skinWeight[k*4+s]>0&&!/^j_(?:shoulder|elbow|wrist|thumb|index|mid|ring|pinky).*_le(?:_|$)/.test(bundle.bones[part.skinIndex[k*4+s]]))left=false;
      if(!left)continue;
      for(let k=v;k<v+3;k++){p.fromArray(part.positions,k*3).sub(wrist);n.fromArray(part.normals,k*3);positions.push(p.dot(x),p.dot(y),p.dot(z));normals.push(n.dot(x),n.dot(y),n.dot(z));uvs.push(...part.uvs.slice(k*2,k*2+2));}
    }
    if(!positions.length)continue;
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
    const material=new THREE.MeshLambertMaterial({map:maps.get(part.textureIndex)??null,side:THREE.DoubleSide,alphaTest:.15});
    // Match selected glove tint without tinting exposed skin.
    tint(material,part.part);
    resources.push(geometry,material);group.add(new THREE.Mesh(geometry,material));
  }
}
export function createPillPalm(THREE,resources){
  const group=new THREE.Group();group.visible=false;
  const capsule=new THREE.Group(),geometry=new THREE.CapsuleGeometry(.23,.65,4,8),material=new THREE.MeshLambertMaterial({color:0x9ce9c7}),bandGeometry=new THREE.CylinderGeometry(.245,.245,.16,12),bandMaterial=new THREE.MeshLambertMaterial({color:0xf4eee0});resources.push(geometry,material,bandGeometry,bandMaterial);
  const pill=new THREE.Mesh(geometry,material),band=new THREE.Mesh(bandGeometry,bandMaterial);pill.rotation.z=Math.PI/2;band.rotation.z=Math.PI/2;capsule.add(pill,band);capsule.position.set(1.3,0,2);group.add(capsule);group.scale.setScalar(.6);
  return {root:group,update(amount,color){group.visible=amount>0;group.position.set(24-15*amount,1.5,-8+5*amount);group.rotation.set(0,-.65*amount,-.12);capsule.visible=amount<.98;capsule.rotation.x=amount*.25;material.color.set(color);}};
}
