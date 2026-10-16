import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutPlayerBackpack } from '../web/player-backpack.mjs';
function fixture() {
  const triangles = [
    { p:[-12,-4,43,-6,-4,43,-8,4,58],bone:0 },
    { p:[1,-4,43,5,-4,43,2,4,58],bone:0 },
    { p:[-12,-4,63,-6,-4,63,-8,4,70],bone:1 },
    { p:[-12,-4,30,-6,-4,30,-8,4,35],bone:2 }
  ];
  return {bones:['j_spine4','j_head','j_mainroot'],surfaces:[{material:'sc/mtl_mp_usa_cia_camo',textureIndex:0,positions:triangles.flatMap(t=>t.p),normals:triangles.flatMap(()=>[1,0,0,1,0,0,1,0,0]),uvs:triangles.flatMap(()=>[0,0,1,0,0,1]),skinIndex:triangles.flatMap(t=>[t.bone,0,0,0,t.bone,0,0,0,t.bone,0,0,0]),skinWeight:triangles.flatMap(()=>[1,0,0,0,1,0,0,0,1,0,0,0])}]};
}
test('cape removes backpack geometry but preserves vest, hood, belt, weights, and source outfit', () => {
  const source = fixture(), before = JSON.stringify(source), result = withoutPlayerBackpack(source);
  assert.equal(result.removedTriangles,1); assert.equal(result.bundle.surfaces[0].positions.length,27);
  assert.deepEqual(result.bundle.surfaces[0].positions,source.surfaces[0].positions.slice(9));
  assert.equal(result.bundle.surfaces[0].skinIndex.length,36);
  assert.equal(JSON.stringify(source),before,'cape removal can restore the untouched original backpack');
});
test('unknown materials and components joined to the torso remain intact', () => {
  const source = fixture(); source.surfaces[0].material = 'unknown';
  assert.equal(withoutPlayerBackpack(source).removedTriangles,0);
  source.surfaces[0].material = 'sc/mtl_mp_usa_cia_camo';
  source.surfaces[0].positions.splice(9,3,...source.surfaces[0].positions.slice(0,3));
  assert.equal(withoutPlayerBackpack(source).removedTriangles,0);
});
test('cape removes detached CIA rear belt rope and hook but preserves lower body',()=>{
 const source=fixture();source.bones[2]='j_mainroot';source.surfaces[0].positions.splice(27,9,-12,-4,37,-6,-4,37,-8,4,42);
 assert.equal(withoutPlayerBackpack(source).removedTriangles,2);
 source.surfaces[0].positions[27]=2;assert.equal(withoutPlayerBackpack(source).removedTriangles,1,'component extending into the torso cannot be removed');
});
