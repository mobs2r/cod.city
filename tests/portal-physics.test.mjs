import test from 'node:test';
import assert from 'node:assert/strict';
import { createPortalLetters, stepPortalLetters } from '../web/portal-physics.mjs';

const options = extra => ({ radius: 1000, frontSpeed: 800, dt: 1 / 60, width: 1200, height: 800, ...extra });
const fields = ['x', 'y', 'width', 'height', 'rotation', 'vx', 'vy', 'angularVelocity', 'hitRadius'];
const close = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);
const rotatedNearest = (letter, width, height) => {
  const c = Math.abs(Math.cos(letter.rotation)), s = Math.abs(Math.sin(letter.rotation));
  const hx = (letter.width * c + letter.height * s) / 2, hy = (letter.width * s + letter.height * c) / 2;
  return Math.hypot(Math.max(Math.abs(letter.x + letter.width / 2 - width / 2) - hx, 0), Math.max(Math.abs(letter.y + letter.height / 2 - height / 2) - hy, 0));
};

test('letter states are anchored, mutable and deterministic with nearest-rectangle hit radii', () => {
  const bounds = [{ x: 590, y: 390, width: 20, height: 20 }, { x: 700, y: 350, width: 30, height: 20 }];
  const letters = createPortalLetters(bounds, 1200, 800);
  assert.deepEqual(letters, createPortalLetters(bounds, 1200, 800));
  assert.equal(letters[0].hitRadius, 0);
  assert.equal(letters[1].hitRadius, Math.hypot(100, 30));
  assert.equal(letters[1].x, bounds[1].x); assert.equal(letters[1].y, bounds[1].y);
  assert.equal(letters[1].released, false); assert.equal(letters[1].culled, false);
  assert.equal(letters[1].vx, 0); assert.equal(letters[1].rotation, 0);
  assert.equal(stepPortalLetters(letters, options({ radius: 50 })), letters);
  assert.equal(letters[1].x, bounds[1].x); assert.equal(letters[1].released, false);
});

test('letter release and exclusion use the actual period origin after whole-word centering', () => {
  const origin = { centerX: 650, centerY: 350 };
  const letters = createPortalLetters([{ x: 640, y: 340, width: 20, height: 20 }], 1200, 800, origin);
  assert.equal(letters[0].hitRadius, 0);
  stepPortalLetters(letters, options({ ...origin, radius: 160, keepOutside: true, dt: 0 }));
  assert.equal(letters[0].released, true);
  assert.ok(rotatedNearest(letters[0], origin.centerX * 2, origin.centerY * 2) >= 172 - 1e-7);
});

test('portal releases exactly once and shrink/regrowth never reset the impulse', () => {
  const letters = createPortalLetters([{ x: 700, y: 350, width: 30, height: 20 }], 1200, 800);
  stepPortalLetters(letters, options({ radius: letters[0].hitRadius, dt: 0 }));
  const launched = { ...letters[0] };
  assert.equal(launched.released, true); assert.ok(launched.vx > 0); assert.ok(launched.vy < 0);
  stepPortalLetters(letters, options({ radius: 0, frontSpeed: 5000, dt: 0 }));
  assert.deepEqual(letters[0], launched);
  stepPortalLetters(letters, options({ radius: 10000, frontSpeed: 5000, dt: 0 }));
  assert.deepEqual(letters[0], launched);
});

test('30, 60 and 120Hz trajectories agree, including a growing-front crossing', () => {
  const run = fps => {
    const letters = createPortalLetters([{ x: 700, y: 350, width: 30, height: 20 }], 1200, 800);
    for (let frame = 1; frame <= fps; frame++) stepPortalLetters(letters, options({ radius: frame / fps * 800, frontSpeed: 800, dt: 1 / fps }));
    return letters[0];
  };
  const baseline = run(120);
  for (const fps of [30, 60]) {
    const letter = run(fps);
    assert.equal(letter.released, true); assert.equal(letter.culled, false);
    for (const field of ['x', 'y', 'vx', 'vy', 'rotation', 'angularVelocity']) close(letter[field], baseline[field]);
  }
});

test('gravity is gentle: about 190 pixels/s², not a heavy instant fall', () => {
  const letters = createPortalLetters([{ x: 590, y: 390, width: 20, height: 20 }], 1200, 800);
  const letter = letters[0]; letter.released = true; letter.vx = 0; letter.vy = 0; letter.angularVelocity = 0;
  for (let frame = 0; frame < 60; frame++) stepPortalLetters(letters, options({ radius: 0 }));
  assert.ok(letter.vy > 170 && letter.vy < 200);
  assert.ok(letter.y - 390 > 85 && letter.y - 390 < 100);
});

test('zero, negative, corrupt and very long dt cannot create invalid or unbounded motion', () => {
  const initial = createPortalLetters([{ x: 700, y: 350, width: 30, height: 20 }], 1200, 800);
  stepPortalLetters(initial, options({ dt: 0 }));
  for (const dt of [0, -1, NaN, Infinity, '1']) {
    const letters = initial.map(letter => ({ ...letter }));
    stepPortalLetters(letters, options({ dt }));
    assert.deepEqual(letters, initial);
  }
  const capped = initial.map(letter => ({ ...letter })), long = initial.map(letter => ({ ...letter }));
  stepPortalLetters(capped, options({ dt: .1 })); stepPortalLetters(long, options({ dt: 10000 }));
  assert.deepEqual(long, capped);
  const malformed = createPortalLetters([{ x: NaN, y: Infinity, width: -10, height: 'bad' }], Infinity, NaN);
  malformed[0].vx = Infinity; malformed[0].vy = NaN;
  stepPortalLetters(malformed, options({ radius: NaN, frontSpeed: Infinity, dt: NaN }));
  assert.ok(fields.every(field => Number.isFinite(malformed[0][field])));
  assert.equal(malformed[0].released, false);
});

test('released offscreen letters cull beyond the generous margin and never reactivate', () => {
  const letters = createPortalLetters([{ x: 1000, y: 300, width: 30, height: 20 }], 1200, 800);
  letters[0].released = true; letters[0].vx = 900;
  for (let frame = 0; frame < 120; frame++) stepPortalLetters(letters, options());
  assert.equal(letters[0].culled, true); assert.ok(letters[0].x > 1300);
  const ended = { ...letters[0] };
  stepPortalLetters(letters, options({ radius: 0, width: 10000, height: 10000 }));
  assert.deepEqual(letters[0], ended);
  assert.equal(createPortalLetters(null, 1200, 800).length, 0);
  assert.deepEqual(stepPortalLetters(null, options()), []);
});

test('30, 60 and 120Hz constrained rotating glyph extents never enter the revealed circle', () => {
  for (const fps of [30, 60, 120]) {
    const letters = createPortalLetters([{ x: 555, y: 389, width: 90, height: 22 }, { x: 705, y: 390, width: 60, height: 34 }], 1200, 800);
    for (let frame = 1; frame <= fps * 2; frame++) {
      const radius = frame / fps * 450;
      stepPortalLetters(letters, options({ radius, frontSpeed: 450, dt: 1 / fps, keepOutside: true }));
      for (const letter of letters.filter(letter => letter.released)) {
        assert.ok(rotatedNearest(letter, 1200, 800) >= radius + 12 - 1e-7, `Glyph entered hole at ${fps}Hz/${frame}`);
        assert.ok(fields.every(field => Number.isFinite(letter[field])));
      }
    }
    assert.ok(letters.every(letter => letter.released));
  }
});

test('projection preserves gravity, launch velocity and angular spin instead of re-launching', () => {
  const bounds = [{ x: 685, y: 390, width: 50, height: 20 }];
  const free = createPortalLetters(bounds, 1200, 800), constrained = createPortalLetters(bounds, 1200, 800);
  for (let frame = 1; frame <= 6; frame++) {
    const config = options({ radius: 150, frontSpeed: 500 });
    stepPortalLetters(free, config); stepPortalLetters(constrained, { ...config, keepOutside: true });
    for (const field of ['vx', 'vy', 'angularVelocity', 'rotation']) close(free[0][field], constrained[0][field]);
  }
  assert.ok(rotatedNearest(constrained[0], 1200, 800) >= 162 - 1e-7);
  assert.notEqual(free[0].x, constrained[0].x);
});

test('zero clearance, tiny viewports and exact-centered glyphs still clear rotated AABBs', () => {
  const letters = createPortalLetters([{ x: -16, y: -3, width: 40, height: 12 }], 8, 6);
  letters[0].rotation = Math.PI / 3;
  stepPortalLetters(letters, { radius: 5, frontSpeed: 0, dt: 0, width: 8, height: 6, keepOutside: true, clearance: 0 });
  assert.ok(rotatedNearest(letters[0], 8, 6) >= 5 - 1e-7);
  assert.ok(fields.every(field => Number.isFinite(letters[0][field])));
  stepPortalLetters(letters, { radius: 15, dt: 0, width: 8, height: 6, keepOutside: true, clearance: 3 });
  assert.ok(rotatedNearest(letters[0], 8, 6) >= 18 - 1e-7);
});

test('full incoming radius projects and culls despite zero dt or a huge front/time jump', () => {
  for (const dt of [0, 10000]) {
    const letters = createPortalLetters([{ x: 580, y: 385, width: 40, height: 30 }], 1200, 800);
    stepPortalLetters(letters, options({ radius: 1e9, frontSpeed: 1e9, dt, keepOutside: true }));
    assert.equal(letters[0].released, true); assert.equal(letters[0].culled, true);
    assert.ok(rotatedNearest(letters[0], 1200, 800) >= 100000 + 12 - 1e-7);
    assert.ok(fields.every(field => Number.isFinite(letters[0][field])));
  }
  const invalid = createPortalLetters([{ x: 590, y: 390, width: 20, height: 20 }], 1200, 800);
  stepPortalLetters(invalid, options({ radius: NaN, dt: Infinity, keepOutside: true, clearance: NaN }));
  assert.equal(invalid[0].released, false);
});
