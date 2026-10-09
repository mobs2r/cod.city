// SPDX-License-Identifier: GPL-3.0-only
// JavaScript adaptation of KisakBlack's PM_Accelerate and PM_ClipVelocity.
// Upstream: SwagSoftware/KisakBlack, commit
// 306bb14a8e052a6244bd1df4e4df7d8504c04ef4, src/bgame/bg_pmove.cpp.
// Modifications: explicit input arguments, immutable outputs, validation and
// float32 arithmetic at the Wii operation boundaries. No Windows/game globals.
// License and provenance: ../vendor/kisakblack/{LICENSE,provenance.json}.
// This is a source-based reconstruction component, NOT a full Pmove/controller,
// gameplay loop, or proof that all PC Black Ops behavior matches the Wii donor.

const f32 = Math.fround;
const mul = (a, b) => f32(a * b);
const add = (a, b) => f32(a + b);
const sub = (a, b) => f32(a - b);
const dot = (a, b) => add(add(mul(a[0], b[0]), mul(a[1], b[1])), mul(a[2], b[2]));

function vector(value, name) {
  if (!value || value.length !== 3 || !Array.from(value).every(n => Number.isFinite(n) && Number.isFinite(f32(n)))) {
    throw new Error(`${name} must contain three finite float32 components.`);
  }
  return Array.from(value, f32);
}

export function accelerateCoD({ velocity, wishDirection, wishSpeed, acceleration, dt, minimumSpeed, flags = 0 }) {
  const current = vector(velocity, 'Velocity'), direction = vector(wishDirection, 'Wish direction');
  if (![wishSpeed, acceleration, dt, minimumSpeed].every(n => Number.isFinite(n) && n >= 0 && Number.isFinite(f32(n))) || dt > .066) {
    throw new Error('Invalid CoD acceleration inputs; supply the recovered dvar and a command slice of at most 66 ms.');
  }
  if (!Number.isInteger(flags) || flags < 0 || flags > 0xffffffff) throw new Error('Movement flags must be an unsigned 32-bit integer.');
  wishSpeed = f32(wishSpeed); acceleration = f32(acceleration); dt = f32(dt); minimumSpeed = f32(minimumSpeed);
  if (flags & 8) {
    // Preserve the source branch. Do not infer its gameplay meaning from a bit.
    const push = current.map((n, i) => sub(mul(wishSpeed, direction[i]), n));
    const length = f32(Math.sqrt(dot(push, push)));
    const inverse = length > 0 ? f32(1 / length) : 1;
    const canPush = Math.min(mul(mul(acceleration, dt), wishSpeed), length);
    return current.map((n, i) => add(n, mul(canPush, mul(push[i], inverse))));
  }
  const additionalSpeed = sub(wishSpeed, dot(current, direction));
  if (additionalSpeed <= 0) return current;
  const control = Math.max(minimumSpeed, wishSpeed);
  const accelerationSpeed = Math.min(mul(mul(acceleration, dt), control), additionalSpeed);
  return current.map((n, i) => add(n, mul(accelerationSpeed, direction[i])));
}

export function clipVelocityCoD(velocity, normal) {
  const current = vector(velocity, 'Velocity'), plane = vector(normal, 'Plane normal');
  const parallel = dot(current, plane);
  // Upstream EQUAL_EPSILON is 0.001f. Retail Wii also subtracts this from
  // the signed projection; generic zero-projection sliding loses the residual.
  const scale = -sub(parallel, mul(Math.abs(parallel), f32(.001)));
  return current.map((n, i) => add(n, mul(scale, plane[i])));
}
