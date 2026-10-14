import { relocateNativeGXStream } from '../web/runtime/native-world.mjs';
import { readWiiAnimationHeader, wiiPakNameHash } from '../web/runtime/wii-animation.mjs';
import { readNativeCharacterModel, flattenCharacterModel } from '../web/runtime/native-xmodel.mjs';

// The original stream callback populates VAT registers and CPU skin blocks.
// Use the already verified character skin-program decoder for flexible gun
// straps/cables as well as zone-resident knife/grenade geometry.
export function decodeRegisteredSkinnedWeapon(db, descriptor, boneNameLookup) {
  const model = readNativeCharacterModel(db.memory, descriptor.address, { boneName: id => boneNameLookup.get(id) });
  const flat = flattenCharacterModel(model), surfaces = [];
  for (const [i, s] of model.surfaces.entries()) {
    const groups = new Map();
    for (let t = 0; t < s.corners.length / 3; t++) {
      const skin = s.kind === 'skinned' || !!s.cornerInfluences;
      const boneIndex = skin ? null : s.triBone?.[t] ?? s.partBones[0];
      const key = skin ? 'weighted' : boneIndex;
      if (!groups.has(key)) groups.set(key, { ...(skin ? { skinIndex: [], skinWeight: [], partBones: s.partBones } : { boneIndex }), sourceSurfaceIndex: s.index, triangleCount: 0, positions: [], normals: [], uvs: [], normalsSource: 'original-GX-normal-channel' });
      const out = groups.get(key); out.triangleCount++;
      for (let c = t * 3; c < t * 3 + 3; c++) {
        out.positions.push(...flat.surfaces[i].positions.subarray(c * 3, c * 3 + 3));
        out.normals.push(...flat.surfaces[i].normals.subarray(c * 3, c * 3 + 3));
        out.uvs.push(...flat.surfaces[i].uvs.subarray(c * 2, c * 2 + 2));
        if (!skin) continue;
        const list = s.kind === 'skinned' ? s.influences[s.corners[c][0]] : s.cornerInfluences[c];
        const merged = new Map();
        for (const w of list) {
          if (!Number.isInteger(w.bone) || w.bone < 0 || w.bone >= model.numBones || !Number.isFinite(w.weight) || w.weight < 0) throw Error('Invalid original weapon skin influence.');
          merged.set(w.bone, (merged.get(w.bone) ?? 0) + w.weight);
        }
        const weights = [...merged].filter(([, weight]) => weight > 0), sum = weights.reduce((n, [, w]) => n + w, 0);
        if (!weights.length || weights.length > 4 || Math.abs(sum - 1) > .01) throw Error('Unsupported original weapon skin influence count or sum.');
        for (let k = 0; k < 4; k++) { out.skinIndex.push(weights[k]?.[0] ?? 0); out.skinWeight.push((weights[k]?.[1] ?? 0) / sum); }
      }
    }
    surfaces.push(...groups.values());
  }
  return { surfaces, binding: 'native-name-hash-size-surface-order-and-all-triangle-counts', layout: 'original-native-GX-rigid-and-weighted', originalSurfaceCount: descriptor.surfaces };
}

function reader(memory){
  const bytes=(a,n)=>{if(!Number.isInteger(a)||!a||!Number.isInteger(n)||n<0)throw Error('Invalid original weapon memory span.');return memory.view(a,n);};
  const view=(a,n)=>{const b=bytes(a,n);return new DataView(b.buffer,b.byteOffset,b.length);};
  const string=a=>{const b=[];for(let i=0;i<256;i++){const value=bytes(a+i,1)[0];if(!value)return String.fromCharCode(...b);b.push(value);}throw Error('Unterminated original weapon string.');};
  return {bytes,view,string,word:a=>view(a,4).getUint32(0)};
}

export function decodeCI8PaletteTexture(pixels,width,height,palette,paletteFormat){
  const needed=Math.ceil(width/8)*Math.ceil(height/4)*32;
  if(!(pixels instanceof Uint8Array)||pixels.length<needed||!(palette instanceof Uint8Array)||palette.length<2||palette.length>512||palette.length%2||![0,1,2].includes(paletteFormat)||!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>2048||height>2048)throw Error('Invalid original CI8 texture or TLUT.');
  const pv=new DataView(palette.buffer,palette.byteOffset,palette.length),rgba=new Uint8Array(width*height*4),expand5=n=>(n<<3)|(n>>2),expand6=n=>(n<<2)|(n>>4);let cursor=0;
  for(let ty=0;ty<height;ty+=4)for(let tx=0;tx<width;tx+=8)for(let y=0;y<4;y++)for(let x=0;x<8;x++){
    const index=pixels[cursor++];if(index*2+2>palette.length)throw Error('Original CI8 palette index is out of range.');const n=pv.getUint16(index*2);let color;
    if(paletteFormat===0)color=[n&255,n&255,n&255,n>>>8];
    else if(paletteFormat===1)color=[expand5(n>>>11),expand6((n>>>5)&63),expand5(n&31),255];
    else if(n&0x8000)color=[expand5((n>>>10)&31),expand5((n>>>5)&31),expand5(n&31),255];
    else{const a=(n>>>12)&7;color=[((n>>>8)&15)*17,((n>>>4)&15)*17,(n&15)*17,(a<<5)|(a<<2)|(a>>>1)];}
    if(tx+x<width&&ty+y<height)rgba.set(color,((ty+y)*width+tx+x)*4);
  }
  return rgba;
}

export function readRegisteredWeaponAnimation(db,name,scriptStrings){
  const asset=db.findAsset(4,name);if(!asset)throw Error('Original linked animation is unregistered.');
  const{bytes,view,string}=reader(db.memory),h=view(asset.address,108),originalName=string(h.getUint32(0));
  // The original registry and PAK hash are case-insensitive; WeaponVariantDef
  // uses ADS while these registered XAnim names are authored as ads.
  if(originalName.toLowerCase()!==name.toLowerCase())throw Error('Registered animation name mismatch.');
  const header=readWiiAnimationHeader(bytes(asset.address,108));
  const boneIds=Array.from({length:header.numBones},(_,i)=>view(h.getUint32(68)+i*2,2).getUint16(0)),boneNames=boneIds.map(id=>scriptStrings.get(id));
  if(boneNames.some(n=>typeof n!=='string'))throw Error('Registered animation bone string aliases remain unresolved.');
  const notifies=Array.from({length:header.notifyCount},(_,i)=>{const n=view(h.getUint32(100)+i*8,8),id=n.getUint16(0),time=n.getFloat32(4),name=scriptStrings.get(id);
    if(typeof name!=='string'||!Number.isFinite(time)||time<0||time>1)throw Error('Registered animation notify string remains unresolved.');return{id,name,time};});
  return{name,originalName,...header,boneIds,boneNames,notifies,streamHash:wiiPakNameHash(name+'.ahi'),headerSource:'original-registered-XAnimParts'};
}

// Snapshot the registered native model's exact skeleton arrays. This avoids
// guessing serialized aliases and supports model headers whose rigid lists
// contain multiple original bone groups. No geometry or poses are invented.
export function readRegisteredWeaponSkeleton(db,descriptor,boneNameLookup){
  const {bytes,view,word,string}=reader(db.memory),h=view(descriptor.address,252),numBones=h.getUint8(4),numRootBones=h.getUint8(5),numSurfs=h.getUint8(6);
  if(string(h.getUint32(0))!==descriptor.name||numBones!==descriptor.bones||numRootBones!==descriptor.roots||numSurfs!==descriptor.surfaces||numBones<1||numBones>160||numRootBones<1||numRootBones>numBones||numSurfs<1||numSurfs>128)throw Error('Registered weapon skeleton disagrees with original descriptor.');
  const boneIds=Array.from({length:numBones},(_,i)=>view(h.getUint32(8)+i*2,2).getUint16(0)),boneNames=boneIds.map(id=>boneNameLookup.get(id));
  if(boneNames.some(n=>typeof n!=='string'||!/^[a-z0-9_]+$/i.test(n))||new Set(boneNames).size!==numBones)throw Error('Original registered weapon bone names remain unresolved.');
  const children=numBones-numRootBones,parts=[Uint8Array.from(bytes(descriptor.address,252))],offsets={};let cursor=252;
  for(const[field,name,length]of[[12,'parents',children],[16,'quats',children*8],[20,'translations',children*16],[28,'baseMat',numBones*32]]){
    offsets[name]=cursor;const copy=length?Uint8Array.from(bytes(h.getUint32(field),length)):new Uint8Array();parts.push(copy);cursor+=length;
  }
  const zoneBytes=new Uint8Array(cursor);let offset=0;for(const p of parts){zoneBytes.set(p,offset);offset+=p.length;}
  const v=new DataView(zoneBytes.buffer),parents=[...zoneBytes.subarray(offsets.parents,offsets.parents+children)];
  if(parents.some((distance,i)=>!distance||distance>i+numRootBones))throw Error('Invalid registered weapon parent distances.');
  const bindPose=Array.from({length:numBones},(_,i)=>Array.from({length:8},(_,j)=>v.getFloat32(offsets.baseMat+i*32+j*4)));
  if(bindPose.some(p=>p.some(n=>!Number.isFinite(n)||Math.abs(n)>1e8)))throw Error('Invalid original weapon bind matrices.');
  const surfaces=Array.from({length:numSurfs},(_,i)=>{
    const s=view(h.getUint32(32)+i*84,84),count=s.getUint8(1),groups=[];
    if(count>160)throw Error('Invalid original rigid group count.');
    for(let j=0;j<count;j++){const g=view(s.getUint32(32)+j*12,12),boneOffset=g.getUint16(0),boneIndex=boneOffset/64;
      if(!Number.isInteger(boneIndex)||boneIndex>=numBones||g.getUint32(8))throw Error('Unsupported original rigid bone or collision-tree binding.');
      groups.push({boneIndex,vertexCount:g.getUint16(2),triangleOffset:g.getUint16(4),triangleCount:g.getUint16(6)});
    }
    return{sourceSurfaceIndex:i,vertexCount:s.getUint16(4),groups,weighted:count===0,blendCounts:Array.from({length:8},(_,j)=>s.getUint16(12+j*2))};
  });
  return{name:descriptor.name,headerOffset:0,numBones,numRootBones,numSurfs,boneNames:boneIds,resolvedBoneNames:boneNames,parents,bindPose,boneOffsets:offsets,zoneBytes,surfaces,
    streamBytes:h.getUint32(212),streamLocator:h.getUint32(224),nativeHeaderAddress:descriptor.address};
}

function faceNormals(positions){
  const output=[];for(let o=0;o<positions.length;o+=9){const ax=positions[o+3]-positions[o],ay=positions[o+4]-positions[o+1],az=positions[o+5]-positions[o+2],bx=positions[o+6]-positions[o],by=positions[o+7]-positions[o+1],bz=positions[o+8]-positions[o+2];
    const x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx,length=Math.hypot(x,y,z)||1;for(let i=0;i<3;i++)output.push(x/length,y/length,z/length);}
  return output;
}

// Multi-rigid display lists use a separate descriptor and an explicit native
// bone-to-PNMTXIDX table. Split by that table into ordinary rigid surfaces;
// every emitted triangle must match its original rigid-list bone/count.
export function decodeRegisteredRigidWeaponStream(payload,model){
  if(!(payload instanceof Uint8Array)||payload.length!==model.streamBytes)throw Error('Original weapon stream size mismatch.');
  const relocated=relocateNativeGXStream(payload),{view,bytes,string}=reader(relocated.memory),surfaces=[];
  if(relocated.records.length!==model.numSurfs)throw Error('Original weapon stream surface count mismatch.');
  for(const[si,record]of relocated.records.entries()){
    if(record.surfaceId!==si)throw Error('Original weapon stream surface order mismatch.');
    const meta=model.surfaces[si];if(meta.weighted)throw Error('Original surface '+si+' requires weighted GX skinning; no rigid substitute is exported.');
    const d=view(record.display,32),count=d.getUint16(0),flags=d.getUint16(2);
    if(count<2||count>8||![0,1].includes(flags))throw Error('Unsupported original weapon GX display layout.');
    const bindings=view(d.getUint32(4),count*8),ids=new Set(),storedCount=new Set(Array.from({length:count},(_,i)=>bindings.getUint32(i*8+4))).size;
    const attributes=Array.from({length:storedCount},(_,i)=>{const a=view(record.arrays+i*32,32),name=string(a.getUint32(24)),n=a.getUint16(2),stride=a.getUint8(6);
      if(!/^(Position|Normal|TexCoord|Texcoord(?:_[2-8])?|Lightmap|Color)$/.test(name)||!n||![3,4,6,8,12].includes(stride)||stride===8&&!/^(TexCoord|Texcoord(?:_[2-8])?|Lightmap)$/.test(name))throw Error('Unsupported original weapon GX array '+name+'/'+stride+'.');
      return{name,count:n,stride,fraction:a.getUint8(8)&31,data:a.getUint32(28),values:view(a.getUint32(28),n*stride),indexBytes:n>=255?2:1};
    });
    const ordered=Array.from({length:count},(_,i)=>{const gxId=bindings.getUint8(i*8),data=bindings.getUint32(i*8+4),a=attributes.find(a=>a.data===data);
      if(!a||ids.has(gxId)||gxId<9||gxId>20)throw Error('Invalid original weapon GX binding.');ids.add(gxId);return{...a,gxId};
    }).sort((a,b)=>a.gxId-b.gxId),position=ordered.findIndex(a=>a.gxId===9),normal=ordered.findIndex(a=>a.gxId===10),uv=ordered.findIndex(a=>a.gxId===13);
    if(position<0||uv<0)throw Error('Original weapon GX position or UV binding missing.');
    let command=d.getUint32(20),length=d.getUint32(24);const matrixBones=new Map();
    if(flags===1){const info=view(d.getUint32(8),16),groups=info.getUint32(8);command=info.getUint32(0);length=info.getUint32(4);
      if(groups!==meta.groups.length)throw Error('Original multi-rigid bone directory count mismatch.');
      const table=view(info.getUint32(12),groups*4);for(let i=0;i<groups;i++){const bone=table.getUint16(i*4),matrix=table.getUint16(i*4+2);
        if(bone!==meta.groups[i].boneIndex||matrixBones.has(matrix)||matrix>255)throw Error('Original multi-rigid matrix directory mismatch.');matrixBones.set(matrix,bone);}
    }else if(meta.groups.length!==1)throw Error('Single-rigid stream has multiple original bone groups.');
    if(!length||length>16*1024*1024)throw Error('Invalid original weapon GX command length.');
    const cv=view(command,length),stride=ordered.reduce((n,a)=>n+a.indexBytes,flags===1?1:0),outputs=new Map(meta.groups.map(g=>[g.boneIndex,{boneIndex:g.boneIndex,sourceSurfaceIndex:si,triangleCount:0,positions:[],normals:[],uvs:[]}]));
    let cursor=0;
    const vertex=()=>{let boneIndex=meta.groups[0].boneIndex;if(flags===1){const matrix=cv.getUint8(cursor++);if(!matrixBones.has(matrix))throw Error('Original vertex matrix has no bone directory binding.');boneIndex=matrixBones.get(matrix);}
      return{boneIndex,indices:ordered.map(a=>{const i=a.indexBytes===2?cv.getUint16(cursor):cv.getUint8(cursor);cursor+=a.indexBytes;if(i>=a.count)throw Error('Original weapon GX index is outside its array.');return i;})};
    };
    const append=(out,which,indices)=>{const a=ordered[which],floating=a.stride===8||a.stride===12,step=floating?4:a.stride===3?1:2;
      for(let k=0;k<(which===position||which===normal?3:2);k++){const o=indices[which]*a.stride+k*step,value=floating?a.values.getFloat32(o):step===1?a.values.getInt8(o)/2**a.fraction:a.values.getInt16(o)/2**a.fraction;
        if(!Number.isFinite(value))throw Error('Non-finite original weapon GX vertex.');out.push(value);}
    };
    const emit=(a,b,c)=>{if(a.indices[position]===b.indices[position]||b.indices[position]===c.indices[position]||a.indices[position]===c.indices[position])return;
      if(a.boneIndex!==b.boneIndex||a.boneIndex!==c.boneIndex)throw Error('Original triangle spans multiple rigid groups.');const out=outputs.get(a.boneIndex);out.triangleCount++;
      for(const v of[a,b,c]){append(out.positions,position,v.indices);if(normal>=0)append(out.normals,normal,v.indices);append(out.uvs,uv,v.indices);}
    };
    while(cursor<length){const op=cv.getUint8(cursor++);if(!op)continue;if(op!==0x90&&op!==0x98)throw Error('Unsupported original weapon GX command 0x'+op.toString(16)+'.');
      if(cursor+2>length)throw Error('Truncated original weapon GX primitive.');const n=cv.getUint16(cursor);cursor+=2;if(cursor+n*stride>length||op===0x90&&n%3)throw Error('Truncated original weapon GX vertices.');
      const list=Array.from({length:n},vertex);if(op===0x90)for(let i=0;i<n;i+=3)emit(list[i],list[i+1],list[i+2]);else for(let i=2;i<n;i++)emit(list[i&1?i-1:i-2],list[i&1?i-2:i-1],list[i]);
    }
    for(const group of meta.groups){const out=outputs.get(group.boneIndex);if(out.triangleCount!==group.triangleCount)throw Error('Original rigid bone '+group.boneIndex+' triangle count '+out.triangleCount+' differs from '+group.triangleCount+'.');
      if(!out.triangleCount)continue;if(normal<0){out.normals=faceNormals(out.positions);out.normalsSource='derived-face-normal-original-triangles';}else out.normalsSource='original-GX-normal-channel';
      surfaces.push(out);}
  }
  if(surfaces.length>128)throw Error('Original multi-rigid split exceeds browser surface bound.');
  return{surfaces,binding:'native-name-hash-size-surface-order-and-all-triangle-counts',layout:'original-multi-rigid-GX-directory-split',originalSurfaceCount:model.numSurfs};
}
