const GRAVITY = 190, DRAG = .14, ANGULAR_DRAG = .32;
const MAX_DT = .1, SUBSTEP = 1 / 120, MAX_SPEED = 900, MAX_COORDINATE = 1000000;
const bounded = (value, fallback, minimum, maximum) => typeof value === 'number' && Number.isFinite(value) ? Math.max(minimum, Math.min(maximum, value)) : fallback;
const dimension = value => bounded(value, 0, 0, 100000);
function seed(index) {
  let value = Math.imul(index + 1, 0x9e3779b1) >>> 0;
  value ^= value >>> 16; value = Math.imul(value, 0x85ebca6b) >>> 0;
  value ^= value >>> 13; value = Math.imul(value, 0xc2b2ae35) >>> 0;
  return ((value ^ value >>> 16) >>> 0) / 4294967296;
}

export function createPortalLetters(bounds, width, height, origin = {}) {
  if (!Array.isArray(bounds)) return [];
  const cx = bounded(origin.centerX, dimension(width) / 2, 0, dimension(width)), cy = bounded(origin.centerY, dimension(height) / 2, 0, dimension(height));
  return bounds.map((rect, index) => {
    const x = bounded(rect?.x, 0, -MAX_COORDINATE, MAX_COORDINATE), y = bounded(rect?.y, 0, -MAX_COORDINATE, MAX_COORDINATE);
    const w = dimension(rect?.width), h = dimension(rect?.height);
    const dx = Math.max(x - cx, cx - x - w, 0), dy = Math.max(y - cy, cy - y - h, 0);
    return { x, y, originalX: x, originalY: y, width: w, height: h, rotation: 0, vx: 0, vy: 0, angularVelocity: 0,
      released: false, culled: false, hitRadius: Math.hypot(dx, dy), index };
  });
}

function launch(letter, cx, cy, frontSpeed, index) {
  const dx = letter.x + letter.width / 2 - cx, dy = letter.y + letter.height / 2 - cy;
  const distance = Math.hypot(dx, dy), random = seed(index), angle = random * Math.PI * 2;
  const nx = distance > .001 ? dx / distance : Math.cos(angle), ny = distance > .001 ? dy / distance : Math.sin(angle);
  const speed = Math.min(620, 180 + frontSpeed * .13) * (.9 + random * .2);
  letter.vx = bounded(nx * speed, 0, -MAX_SPEED, MAX_SPEED);
  letter.vy = bounded(ny * speed - (170 + random * 70), 0, -MAX_SPEED, MAX_SPEED);
  letter.angularVelocity = (index % 2 ? -1 : 1) * (.7 + seed(index + 97) * 2.2);
  letter.released = true;
}

function rotatedBounds(letter) {
  const cosine = Math.abs(Math.cos(letter.rotation)), sine = Math.abs(Math.sin(letter.rotation));
  return { cx: letter.x + letter.width / 2, cy: letter.y + letter.height / 2,
    hx: (letter.width * cosine + letter.height * sine) / 2, hy: (letter.width * sine + letter.height * cosine) / 2 };
}
function projectOutside(letter, radius, clearance, cx, cy, index) {
  if (!letter.released || radius < 0) return;
  const rect = rotatedBounds(letter), dx = rect.cx - cx, dy = rect.cy - cy;
  const target = radius + clearance;
  const nearest = Math.hypot(Math.max(Math.abs(dx) - rect.hx, 0), Math.max(Math.abs(dy) - rect.hy, 0));
  if (nearest >= target) return;
  const distance = Math.hypot(dx, dy), angle = seed(index) * Math.PI * 2;
  const nx = distance > .001 ? dx / distance : Math.cos(angle), ny = distance > .001 ? dy / distance : Math.sin(angle);
  let low = distance, high = Math.max(distance, target + Math.hypot(rect.hx, rect.hy)) + 1;
  // The nearest point of the rotated glyph's AABB moves monotonically away
  // along this ray. Find the minimum outward translation; never alter impulse,
  // gravity or spin. The upper bound guarantees the ENTIRE AABB clears the hole.
  for (let i = 0; i < 42; i++) {
    const middle = (low + high) / 2;
    const gap = Math.hypot(Math.max(Math.abs(nx * middle) - rect.hx, 0), Math.max(Math.abs(ny * middle) - rect.hy, 0));
    if (gap >= target) high = middle; else low = middle;
  }
  letter.x = bounded(cx + nx * high - letter.width / 2, 0, -MAX_COORDINATE, MAX_COORDINATE);
  letter.y = bounded(cy + ny * high - letter.height / 2, 0, -MAX_COORDINATE, MAX_COORDINATE);
}
function outsideScreen(letter, width, height, rotated) {
  if (!rotated) return letter.x + letter.width < -100 || letter.x > width + 100 || letter.y + letter.height < -100 || letter.y > height + 100;
  const rect = rotatedBounds(letter);
  return rect.cx + rect.hx < -100 || rect.cx - rect.hx > width + 100 || rect.cy + rect.hy < -100 || rect.cy - rect.hy > height + 100;
}

// dt is seconds; radius/frontSpeed are pixels and pixels/second. Radius is the
// end-of-step front position. A release crossing gets only the remaining portion
// of this frame; shrinking the radius cannot re-anchor or re-launch a letter.
export function stepPortalLetters(letters, { radius, frontSpeed, dt, width, height, centerX, centerY, keepOutside = false, clearance = 12 } = {}) {
  if (!Array.isArray(letters)) return [];
  const vw = dimension(width), vh = dimension(height), duration = bounded(dt, 0, 0, MAX_DT);
  const cx = bounded(centerX, vw / 2, 0, vw), cy = bounded(centerY, vh / 2, 0, vh);
  const front = typeof radius === 'number' && Number.isFinite(radius) && radius >= 0 ? Math.min(radius, 100000) : -1;
  const speed = bounded(frontSpeed, 0, 0, 5000), margin = bounded(clearance, 12, 0, 10000), constrained = keepOutside === true;
  for (const [index, letter] of letters.entries()) {
    if (!letter || typeof letter !== 'object') continue;
    letter.x = bounded(letter.x, bounded(letter.originalX, 0, -MAX_COORDINATE, MAX_COORDINATE), -MAX_COORDINATE, MAX_COORDINATE);
    letter.y = bounded(letter.y, bounded(letter.originalY, 0, -MAX_COORDINATE, MAX_COORDINATE), -MAX_COORDINATE, MAX_COORDINATE);
    letter.width = dimension(letter.width); letter.height = dimension(letter.height);
    letter.vx = bounded(letter.vx, 0, -MAX_SPEED, MAX_SPEED); letter.vy = bounded(letter.vy, 0, -MAX_SPEED, MAX_SPEED);
    letter.rotation = bounded(letter.rotation, 0, -100000, 100000); letter.angularVelocity = bounded(letter.angularVelocity, 0, -10, 10);
    if (letter.culled) {
      // Hidden letters retain the exclusion invariant as the hole grows, while
      // their motion stays frozen. Default free physics remains unchanged.
      if (constrained) projectOutside(letter, front, margin, cx, cy, index);
      continue;
    }
    let activeTime = duration;
    if (!letter.released) {
      if (!Number.isFinite(letter.hitRadius) || front < letter.hitRadius) continue;
      launch(letter, cx, cy, speed, index);
      if (speed > 0) activeTime = Math.min(duration, Math.max(0, (front - letter.hitRadius) / speed));
    }
    // Apply the FULL incoming front before integrating the capped time interval.
    // Zero-dt frames and large tab-resume radius jumps must also clear the hole.
    if (constrained) projectOutside(letter, front, margin, cx, cy, index);
    let remaining = activeTime;
    while (remaining > 1e-9) {
      const h = Math.min(SUBSTEP, remaining), decay = Math.exp(-DRAG * h), angularDecay = Math.exp(-ANGULAR_DRAG * h);
      const travel = (1 - decay) / DRAG;
      // Exact constant-gravity/linear-drag integration is frame-rate independent.
      letter.x += letter.vx * travel;
      letter.y += letter.vy * travel + GRAVITY / DRAG * (h - travel);
      letter.vx *= decay; letter.vy = Math.min(MAX_SPEED, letter.vy * decay + GRAVITY * travel);
      letter.rotation += letter.angularVelocity * (1 - angularDecay) / ANGULAR_DRAG;
      letter.angularVelocity *= angularDecay;
      remaining -= h;
      if (constrained) projectOutside(letter, front, margin, cx, cy, index);
      if (outsideScreen(letter, vw, vh, constrained)) {
        letter.culled = true; break;
      }
    }
    // A released letter already outside the margin is culled even on a zero-dt
    // frame. Anchored letters remain untouched until the portal reaches them.
    if (constrained) projectOutside(letter, front, margin, cx, cy, index);
    if (letter.released && outsideScreen(letter, vw, vh, constrained)) letter.culled = true;
  }
  return letters;
}
