import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createNativeMovement } from '../web/runtime/native-movement.mjs';

test('retail Wii acceleration and plane clipping execute translated PPC, not replacement formulas', async context => {
  let factory, dol, rel;
  try {
    factory = (await import('../.runtime/movement-subset-wasm/movement-subset.mjs')).default;
    dol = await readFile(new URL('../.runtime/host/SC7E52/DATA/sys/main.dol', import.meta.url));
    rel = await readFile(new URL('../.runtime/host/SC7E52/DATA/files/wii_t5zombie_revf_rel.rel', import.meta.url));
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ERR_MODULE_NOT_FOUND') { context.skip('Local source or movement WASM is unavailable.'); return; }
    throw e;
  }
  const runtime = await factory(), movement = createNativeMovement(runtime, dol, rel);
  const accelerate = (overrides = {}) => movement.accelerate({ velocity: [0, 0, 0], wishDirection: [1, 0, 0], wishSpeed: 200, acceleration: 10, dt: .016, minimumSpeed: 100, ...overrides });
  const near = (a, b, epsilon = .002) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`);
  try {
    near(accelerate()[0], 32);
    near(accelerate({ velocity: [190, 0, 0] })[0], 200); // no overshoot
    assert.deepEqual(accelerate({ velocity: [240, 0, 0] }), [240, 0, 0]); // no added speed
    near(accelerate({ wishSpeed: 20 })[0], 16); // retail minimum-speed dvar path
    near(accelerate({ wishSpeed: 20, flags: 8 })[0], 3.2); // distinct retail flag branch
    const preserved = accelerate({ velocity: [0, 50, 0] }); near(preserved[1], 50);
    const switched = accelerate({ velocity: [0, 50, 0], flags: 8 }); assert.ok(switched[1] < 50);
    assert.deepEqual(accelerate({ dt: 0 }), [0, 0, 0]);
    const clipped = movement.clipVelocity([-100, 50, 0], [1, 0, 0]);
    near(clipped[0], .1); near(clipped[1], 50); near(clipped[2], 0);
    assert.ok(runtime._codtendo_get_dispatch_count() > 0);
    assert.equal(runtime._codtendo_get_exception(), 0);
    assert.throws(() => accelerate({ dt: .5 }), /66 ms/);
    assert.throws(() => accelerate({ minimumSpeed: undefined }), /Invalid/);
  } finally { movement.dispose(); }
  assert.throws(() => accelerate(), /disposed/);
});
