import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { accelerateCoD, clipVelocityCoD } from '../web/game/cod-mechanics.mjs';
import { createNativeMovement } from '../web/runtime/native-movement.mjs';

const input = overrides => ({ velocity: [0, 0, 0], wishDirection: [1, 0, 0], wishSpeed: 200, acceleration: 10, dt: .016, minimumSpeed: 100, ...overrides });
function close(actual, expected, label) {
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(actual[i] - expected[i]) <= .002, `${label}[${i}]: ${actual[i]} vs ${expected[i]}`);
}

test('source-based CoD mechanics preserve acceleration branches, residual and input ownership', () => {
  const data = input(); Object.freeze(data.velocity); Object.freeze(data.wishDirection);
  close(accelerateCoD(data), [32, 0, 0], 'acceleration');
  close(accelerateCoD(input({ velocity: [190, 0, 0] })), [200, 0, 0], 'cap');
  assert.deepEqual(accelerateCoD(input({ velocity: [240, 0, 0] })), [240, 0, 0]);
  close(accelerateCoD(input({ wishSpeed: 20 })), [16, 0, 0], 'minimum speed');
  close(accelerateCoD(input({ wishSpeed: 20, flags: 8 })), [3.2, 0, 0], 'flag 8');
  assert.deepEqual(accelerateCoD(input({ flags: 8, wishSpeed: 0 })), [0, 0, 0]);
  close(clipVelocityCoD([-100, 50, 0], [1, 0, 0]), [.1, 50, 0], 'retail clipping residual');
  close(clipVelocityCoD([100, 50, 0], [1, 0, 0]), [.1, 50, 0], 'positive projection');
  assert.deepEqual(data.velocity, [0, 0, 0]);
  assert.throws(() => accelerateCoD(input({ minimumSpeed: undefined })), /recovered dvar/);
  assert.throws(() => accelerateCoD(input({ dt: .067 })), /66 ms/);
  assert.throws(() => accelerateCoD(input({ flags: -1 })), /unsigned/);
  assert.throws(() => accelerateCoD(input({ flags: 1.5 })), /unsigned/);
  assert.throws(() => clipVelocityCoD([Infinity, 0, 0], [1, 0, 0]), /finite/);
  assert.throws(() => clipVelocityCoD([1e100, 0, 0], [1, 0, 0]), /float32/);
});

test('KisakBlack adaptation ships a pinned source identity and full license, not a readiness claim', async () => {
  const base = new URL('../web/vendor/kisakblack/', import.meta.url);
  const p = JSON.parse(await readFile(new URL('provenance.json', base), 'utf8'));
  assert.equal(p.revision, '306bb14a8e052a6244bd1df4e4df7d8504c04ef4');
  assert.equal(p.license, 'GPL-3.0-only');
  const license = await readFile(new URL(p.licenseFile, base));
  assert.equal(createHash('sha256').update(license).digest('hex'), p.licenseSha256);
  assert.match(license.toString(), /GNU GENERAL PUBLIC LICENSE/);
  assert.equal(p.gameplayReady, false);
  assert.deepEqual(p.adaptations[0].functions, ['PM_Accelerate', 'PM_ClipVelocity']);
});

test('KisakBlack-derived browser functions match local original Wii movement across varied inputs', async context => {
  let factory, dol, rel;
  try {
    factory = (await import('../.runtime/movement-subset-wasm/movement-subset.mjs')).default;
    const root = new URL('../.runtime/host/SC7E52/DATA/', import.meta.url);
    [dol, rel] = await Promise.all([readFile(new URL('sys/main.dol', root)), readFile(new URL('files/wii_t5zombie_revf_rel.rel', root))]);
  } catch (error) {
    if (['ENOENT', 'ERR_MODULE_NOT_FOUND'].includes(error.code)) { context.skip('Local original Wii movement oracle unavailable.'); return; }
    throw error;
  }
  const runtime = await factory(), original = createNativeMovement(runtime, dol, rel);
  let seed = 0xc0d1911;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000; };
  const direction = () => { const v = [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1], length = Math.hypot(...v); return v.map(n => n / length); };
  try {
    const cases = [input({ dt: 0 }), input({ flags: 8, wishSpeed: 0 }), input({ flags: 8, velocity: [200, 0, 0] }), input({ flags: 8, velocity: [0, 50, 0] }), input({ wishSpeed: 20 })];
    for (let i = 0; i < 512; i++) cases.push(input({ velocity: [random() * 800 - 400, random() * 800 - 400, random() * 300 - 150], wishDirection: direction(), wishSpeed: random() * 350, acceleration: random() * 20, dt: [0, .001, .016, .033, .066][i % 5], minimumSpeed: [0, 100, 150][i % 3], flags: i % 2 ? 8 : 0 }));
    for (const [i, data] of cases.entries()) close(accelerateCoD(data), original.accelerate(data), `Wii acceleration case ${i}`);
    for (let i = 0; i < 256; i++) {
      const velocity = [random() * 1000 - 500, random() * 1000 - 500, random() * 1000 - 500], normal = direction();
      close(clipVelocityCoD(velocity, normal), original.clipVelocity(velocity, normal), `Wii clipping case ${i}`);
    }
    assert.equal(runtime._codtendo_get_mmio_reads(), 0);
    assert.equal(runtime._codtendo_get_mmio_writes(), 0);
    assert.equal(runtime._codtendo_get_exception(), 0);
  } finally { original.dispose(); }
});
