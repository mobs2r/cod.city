import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { shockIntensity, createShellshock, createKinoEffects } from '../web/game/kino-effects.mjs';
import { parseShockFiles } from '../tools/build-kino-shock.mjs';

const explosion = { screenType: 'blurred', screenBlurBlendTime: 1, screenBlurBlendFadeTime: .5, movement: 1 };
const death = { screenType: 'blurred', screenBlurBlendTime: .4, screenBlurBlendFadeTime: 1, movement: .4 };

test('shellshock follows the original blend-in / fade-out times and movement scale', () => {
  assert.equal(shockIntensity(explosion, 0, 3), 0); assert.equal(shockIntensity(explosion, .5, 3), .5); assert.equal(shockIntensity(explosion, 2, 3), 1);
  assert.equal(shockIntensity(explosion, 2.75, 3), .5); assert.equal(shockIntensity(explosion, 3, 3), 0);
  assert.equal(shockIntensity({ screenType: 'none' }, 1, 3), 0);
  let t = 0; const shock = createShellshock({ explosion, death }, { now: () => t });
  assert.equal(shock.start(0), false); assert.equal(shock.filter(), '');
  shock.start(2, 'death'); t = 1;
  const s = shock.state(); assert.equal(s.intensity, 1); assert.equal(s.movement, .4); assert.match(shock.filter(), /^blur\(4\.00px\) grayscale\(0\.70\)$/);
  t = 2.5; assert.deepEqual(shock.state(), { intensity: 0, movement: 1, screenType: 'none' });
  shock.start(2); t = 3; assert.equal(shock.state().name, 'explosion', 'default shock is "explosion"');
});

test('shock rawfiles parse to their bg_shock_ values', async context => {
  const zone = Buffer.from('xx\0shock/explosion.shock\0bg_shock_screenType "blurred"\nbg_shock_screenBlurBlendTime "1"\nbg_shock_soundLoop "chr_tinitus_loop"\nbg_shock_movement "1.0"\n\0rest', 'latin1');
  assert.deepEqual(parseShockFiles(zone), { explosion: { screenType: 'blurred', screenBlurBlendTime: 1, soundLoop: 'chr_tinitus_loop', movement: 1 } });
  let built; try { built = JSON.parse(await readFile(new URL('../build/kino-shock.json', import.meta.url), 'utf8')); } catch { return context.skip('build/kino-shock.json is not built.'); }
  assert.equal(built.shocks.explosion.screenBlurBlendTime, 1); assert.equal(built.shocks.death.movement, .4);
});

test('gas, gib and rise effects live for their time, then leave the scene', async () => {
  const THREE = await import('../web/vendor/three/three.module.js'), scene = new THREE.Scene(), fx = createKinoEffects({ THREE, scene });
  fx.gas([0, 0, 0], 200, 1); fx.gib([10, 0, 40]); fx.rise([0, 10, 0], true); fx.rise([0, 10, 0]);
  assert.equal(fx.count, 4); assert.equal(scene.children.length, 4);
  for (let i = 0; i < 32; i++) fx.update(1 / 30); // just past 1 s: gas ends
  assert.equal(scene.children.some(c => c.isMesh), false);
  for (let i = 0; i < 30; i++) fx.update(1 / 30);
  assert.equal(fx.count, 0); assert.equal(scene.children.length, 0);
});

test('map fire fields keep their authored origins and follow trap activation', async () => {
  const THREE = await import('../web/vendor/three/three.module.js'), scene = new THREE.Scene(), fx = createKinoEffects({ THREE, scene });
  const fire = fx.flameField([[1, 2, 3], [10, 20, 30]]);
  assert.equal(scene.children.filter(c => c.isPoints).length, 2); assert.equal(scene.children.filter(c => c.isPointLight).length, 2);
  fire.setActive(true); fx.update(.1);
  assert.ok(scene.children.filter(c => c.isPoints).every(c => c.visible && c.material.opacity > 0));
  assert.ok(scene.children.filter(c => c.isPointLight).every(c => c.intensity > 0));
  fire.setActive(false); fx.update(.1);
  assert.ok(scene.children.filter(c => c.isPoints).every(c => !c.visible));
  fx.dispose(); assert.equal(scene.children.length, 0);
});

test('the Kino adapter surfaces the new AI emits and world.player.shellshock', async () => {
  const src = await readFile(new URL('../web/game/kino-adapter.mjs', import.meta.url), 'utf8');
  for (const event of ['quad_explode', 'shellshock', 'zombie_gib', 'zombie_rise']) assert.match(src, new RegExp(`event === '${event}'`));
  assert.match(src, /shellshock: \(seconds, name\) => shock\.start\(seconds, name\)/);
});
