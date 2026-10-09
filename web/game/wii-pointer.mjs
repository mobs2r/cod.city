// Wii-style pointer aiming (Black Ops / World at War on Wii):
// the IR pointer moves the reticle freely inside a centred bounding box; past
// the box edge the view turns, faster the further out the pointer is. Shots
// and the crosshair follow the pointer, not the screen centre.
// Defaults are borrowed approximations of the Wii "Standard" preset (the
// retail tuning values are not recovered); every player can adjust them.
export const WII_POINTER_DEFAULTS = Object.freeze({
  boxX: .55,          // bounding box half-width as a fraction of the half-screen
  boxY: .5,           // bounding box half-height
  yawSpeed: 3.2,      // rad/s at the very edge (about 183 deg/s)
  pitchSpeed: 2.2,    // rad/s at the very edge
  adsScale: .45,      // turn-speed scale while aiming down sights
  deadzone: .015,     // pointer jitter ignored around the last position
  smoothing: .35,     // pointer smoothing per 60 Hz frame (0 = raw)
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Turn rate outside the box: linear ramp from the box edge to the screen edge.
export function boundingBoxTurn(pointer, dt, settings = WII_POINTER_DEFAULTS, ads = false) {
  if (!pointer || !Number.isFinite(pointer.x) || !Number.isFinite(pointer.y) || !(dt >= 0)) return { yawDelta: 0, pitchDelta: 0 };
  const s = { ...WII_POINTER_DEFAULTS, ...settings }, scale = ads ? s.adsScale : 1;
  const ramp = (v, box) => { const a = Math.abs(clamp(v, -1, 1)); return a <= box ? 0 : Math.sign(v) * (a - box) / (1 - box); };
  // Positive yawDelta turns right (FPSController subtracts it); positive pitchDelta looks down.
  return { yawDelta: ramp(pointer.x, s.boxX) * s.yawSpeed * scale * dt, pitchDelta: ramp(pointer.y, s.boxY) * s.pitchSpeed * scale * dt };
}

// Angular offset of the pointer from the view centre for a perspective camera
// (horizontal fov in degrees, viewport aspect width/height).
export function pointerAimOffset(pointer, hfovDegrees, aspect) {
  if (!pointer) return { yaw: 0, pitch: 0 };
  const tanH = Math.tan(hfovDegrees * Math.PI / 360), tanV = tanH / aspect;
  return { yaw: Math.atan(clamp(pointer.x, -1, 1) * tanH), pitch: Math.atan(clamp(pointer.y, -1, 1) * tanV) };
}

// Pointer filter: small deadzone against IR jitter, then exponential smoothing.
export function createPointerFilter(settings = WII_POINTER_DEFAULTS) {
  let last = null;
  return {
    update(raw, dt = 1 / 60) {
      if (!raw || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return last;
      const s = { ...WII_POINTER_DEFAULTS, ...settings }, target = { x: clamp(raw.x, -1, 1), y: clamp(raw.y, -1, 1) };
      if (!last) { last = target; return last; }
      if (Math.hypot(target.x - last.x, target.y - last.y) < s.deadzone) return last;
      const k = 1 - Math.pow(s.smoothing, dt * 60);
      last = { x: last.x + (target.x - last.x) * k, y: last.y + (target.y - last.y) * k };
      return last;
    },
    reset() { last = null; },
    get value() { return last; },
  };
}
