// Loopback test hook: fire() pulls the trigger through the real input path.
// The next movement steps carry fire held + pressed (as a real click does) until
// the inventory accepts a shot, so ammo, spread, hit traces, onShot and the
// adapter's 'player_fire' emit all run unchanged. Resolves with the onShot
// result, or { fired: false } when no shot was accepted within maxSteps (empty,
// reloading, raising or sprinting the whole time).
export function createDebugFire({ maxSteps = 180 } = {}) {
  let pending = null;
  return {
    fire() {
      if (pending) return pending.promise;
      let resolve; const promise = new Promise(r => { resolve = r; });
      pending = { promise, resolve, steps: 0, shot: null };
      return promise;
    },
    // movement.step: the packet the inventory should see this step.
    packet(packet) {
      if (!pending) return packet;
      pending.steps++;
      return { ...packet, fire: true, pressed: { ...(packet.pressed ?? {}), fire: true } };
    },
    // onShot: remember the shot for the pending request.
    shot(shot) { if (pending && !pending.shot) pending.shot = shot; },
    // After inventory.step: settle once a shot was accepted, or give up.
    settle(result) {
      if (!pending) return;
      if (result?.fireAccepted && pending.shot) { const p = pending; pending = null; p.resolve({ fired: true, ...p.shot }); }
      else if (pending.steps >= maxSteps) { const p = pending; pending = null; p.resolve({ fired: false, steps: p.steps }); }
    },
  };
}
