import test from 'node:test';
import assert from 'node:assert/strict';
import { prestigeStage, prestigeArtwork, PRESTIGE_ERAS } from '../web/prestige-track.mjs';
test('legacy career is chronological and exhausts each prestige set before advancing', () => {
  let at = 0;
  assert.equal(prestigeStage(0).id, 'cod3');
  for (const era of PRESTIGE_ERAS) {
    for (let i = 0; i <= era.prestiges; i++) { const s = prestigeStage(at++); assert.equal(s.id, era.id); assert.equal(s.icon, i); }
  }
  assert.equal(prestigeStage(at).id, 'legacy-master');
});
test('badges never borrow another game artwork or an external route', () => {
  const images = [{ source:'SM8E52', name:'rank_prestige_1', route:'/api/customization/files/mw3-one' }, { source:'RJAE52', name:'rank_prestige_1', route:'https://wrong.test/art' }];
  assert.equal(prestigeArtwork(images, 2).route, null);
  images.push({ source:'RJAE52', name:'rank_prestige_1', route:'/api/customization/files/cod4-one' });
  assert.equal(prestigeArtwork(images, 2).route, '/api/customization/files/cod4-one');
});
