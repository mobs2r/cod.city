import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {sharedArmory,canonicalWeaponId,resolveArmorySelection,migrateArmorySelection} from '../web/game/armory-catalog.mjs';
const gun=id=>({id,name:id,motion:{}});
test('one merged gun choice retains source variants internally',()=>{
  const guns=['cz75dw_zm','cz75dw_upgraded_zm','cz75lh_zm','cz75lh_upgraded_zm','m1911_upgraded_zm','m1911_zm','m16_gl_zm','m16_zm','dog_bite_zm'].map(gun);
  const groups=sharedArmory(guns);assert.equal(groups.length,3);
  const cz=groups.find(g=>g.key==='cz75');assert.equal(cz.name,'CZ75');assert.equal(cz.variants.length,4);assert.equal(cz.entry.id,'cz75dw_zm');
  assert.equal(resolveArmorySelection(groups,'m1911_upgraded_zm').entry.id,'m1911_zm');assert.equal(groups.find(g=>g.key==='m16').entry.id,'m16_zm');
  assert.equal(canonicalWeaponId(gun('ray_gun_upgraded_zm')),'raygun');
  assert.equal(resolveArmorySelection([], 'missing'),null);
  const save={weapon:'m1911_upgraded_zm',skin:'pack-a-punch',weaponSkins:{m1911_upgraded_zm:'pack-a-punch',m1911_zm:'standard'}};
  migrateArmorySelection(save,groups);assert.equal(save.weapon,'m1911_zm');assert.equal(save.skin,'pack-a-punch');assert.equal(save.weaponSkins.m1911_upgraded_zm,'pack-a-punch');
});
test('armory menu has no manual playback buttons or technical asset captions',async()=>{
  const source=await readFile(new URL('../web/playercard-menu.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/data-motion|custom-progress|original bones|partial surfaces|source-mask surfaces|verified source|release artwork/);
  assert.match(source,/sharedArmory\(c.weapons\)/);assert.match(source,/preview\(\{demo:false\}\)/);
});
