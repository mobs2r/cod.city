import { PERKS } from './kino-perks.mjs';

export const PERK_BOTTLES = Object.freeze(Object.values(PERKS).map(perk => perk.bottle));

// Shares the native weapon/viewhands cache, but cannot give a weapon, perk,
// ammo or points. Its clock comes from the authoritative inventory phase.
export function createPerkBottleView({ library, sound = () => {}, warmSounds = () => {}, stopSounds = () => {}, onError = () => {}, now = () => performance.now() }) {
  const ready = new Map(), pending = new Map(), attempts = new Map();
  let active = null, elapsed = 0, disposed = false;
  function warm(id) {
    if (disposed || !PERK_BOTTLES.includes(id)) return Promise.resolve(null);
    if (ready.has(id)) return Promise.resolve(ready.get(id));
    if (pending.has(id)) return pending.get(id);
    if (now() - (attempts.get(id) ?? -Infinity) < 2000) return Promise.resolve(null);
    attempts.set(id, now());
    const promise = Promise.resolve().then(() => library.load(id)).then(entry => {
      if (disposed) return null;
      if (!entry?.hands || !entry.viewmodel.supports('first_raise')) throw Error('Native perk bottle/viewhands are missing.');
      ready.set(id, entry);
      warmSounds(entry.motion.pack.clips.flatMap(c => c.notifies.filter(n => n.name.startsWith('sndnt#')).map(n => n.name.slice(6))));
      return entry;
    }).catch(error => { if (!disposed) onError(id, error); return null; }).finally(() => pending.delete(id));
    pending.set(id, promise); return promise;
  }
  return {
    warm,
    ready(id) { if (ready.has(id)) return true; void warm(id); return false; },
    step(bottle) {
      if (disposed || !bottle) { active = null; elapsed = 0; return null; }
      const entry = ready.get(bottle.weapon); if (!entry) return null;
      if (active !== entry || bottle.elapsed < elapsed) {
        active = entry; elapsed = 0;
        const vm = entry.viewmodel;
        vm.ads = false; vm.adsBlend = 0; vm.sprint = false; vm.dive = 'none'; vm.empty = false;
        vm.play('first_raise', { duration: bottle.duration });
      }
      let remaining = Math.max(0, bottle.elapsed - elapsed), frame;
      do {
        const dt = Math.min(.25, remaining); frame = entry.viewmodel.update(dt); remaining = Math.max(0, remaining - dt);
        for (const event of frame.events) if (event.name.startsWith('sndnt#')) sound(event.name.slice(6));
      } while (remaining > 1e-8);
      elapsed = bottle.elapsed; entry.rig.applyPose(frame.pose); entry.rig.root.visible = true;
      return entry;
    },
    cancel() { if (active) active.rig.root.visible = false; active = null; elapsed = 0; stopSounds(); },
    dispose() { disposed = true; active = null; ready.clear(); stopSounds(); },
  };
}

export function perkDrinkPacket(packet, player) {
  return { ...packet, sprint: false, diveRequested: false, ads: false, fire: false, reload: false, melee: false, switchWeapon: false, underbarrel: false,
    stance: player.stance === 'prone' || packet.stance === 'prone' ? 'crouch' : packet.stance,
    pressed: { ...packet.pressed, fire: false, reload: false, melee: false, switchWeapon: false, usePill: false, underbarrel: false } };
}
