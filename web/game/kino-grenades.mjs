import { viewForward } from './kino-weapon.mjs';

// Offhand preparation is timed by the retail WeaponDef, including cooking.
// Ammo is consumed at pin pull; gun input stays blocked until recovery ends.
export function createGrenadeActions({ stats, offhand, onPrepare = () => {}, onThrow = () => {} }) {
  let active = null, serial = 0;
  const names = { throwLethal: 'frag_grenade_zm', throwTactical: 'zombie_cymbal_monkey', placeEquipment: 'claymore_zm' };
  return {
    get state() { return active ? { ...active } : { phase: 'idle', serial }; },
    get busy() { return !!active; },
    step(packet, dt, player, allowed = true) {
      if (!Number.isFinite(dt) || dt <= 0 || dt > .066) throw Error('Invalid grenade action timestep.');
      if (!active && allowed) {
        for (const [action, name] of Object.entries(names)) {
          if (!packet.pressed?.[action] || !stats[name] || !offhand.use(name)) continue;
          const s = stats[name];
          active = { action, name, phase: 'prepare', time: 0, prepare: (s.holdFireTime || 0) / 1000,
            delay: (s.fireDelay || 0) / 1000, recovery: (s.fireTime || 0) / 1000,
            fuse: (s.fuseTime || (name === 'frag_grenade_zm' ? 3500 : 8000)) / 1000,
            released: false, releaseAt: null, serial: ++serial };
          onPrepare({ name, serial });
          break;
        }
      }
      if (!active) return;
      const a = active; a.time += dt;
      if (a.phase === 'recover') { if (a.time + 1e-8 >= a.recovery) active = null; return; }
      if (!packet[a.action]) a.released = true;
      if (a.time + 1e-8 < a.prepare) return;
      a.phase = 'hold';
      if (a.released && a.releaseAt === null) a.releaseAt = a.prepare > a.time - dt ? a.prepare : a.time - dt;
      const cooked = a.name === 'frag_grenade_zm' ? Math.max(0, a.time - a.prepare) : 0;
      const inHand = cooked + 1e-8 >= a.fuse;
      if (!inHand && (a.releaseAt === null || a.time + 1e-8 < a.releaseAt + a.delay)) return;
      const eye = player.position.map((v, i) => v + (i === 2 ? player.eyeHeight - 4 : 0));
      const forward = viewForward(packet.yaw - (packet.aimYaw || 0), packet.pitch + (packet.aimPitch || 0));
      onThrow({ name: a.name, origin: eye, forward, velocity: player.velocity ?? [0, 0, 0], cooked, inHand });
      a.phase = 'recover'; a.time = 0;
    },
    cancel() { active = null; },
  };
}
