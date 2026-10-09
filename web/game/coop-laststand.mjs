// Co-op last stand, revive and bleed-out (Wii _laststand.gsc + _zombiemode.gsc):
//  - revive_trigger_radius 75 and player_lastStandBleedoutTime 45 (_zombiemode
//    SetDvar); reviveTime 3 s, halved for a reviver with specialty_quickrevive;
//  - a downed player holds only a pistol (inventory.lastStand) and bleeds out
//    when the timer ends; a bled-out player spectates and respawns at the next
//    round start (zombiemode spectator respawn), keeping points.
// Pure state: the adapter feeds use-held, positions and relayed events.
export const REVIVE_TRIGGER_RADIUS = 75, BLEEDOUT_SECONDS = 45, REVIVE_SECONDS = 3;
export const reviveSeconds = quickRevive => quickRevive ? REVIVE_SECONDS / 2 : REVIVE_SECONDS;

export function createCoopLastStand({ onDown = () => {}, onRevived = () => {}, onBleedOut = () => {}, onRespawn = () => {} } = {}) {
  let state = 'up', bleed = 0, reviving = null; // reviving: { target, t, need }
  return {
    get state() { return state; }, get downed() { return state === 'downed'; }, get out() { return state === 'out'; }, get bleedout() { return bleed; },
    get reviving() { return reviving && { target: reviving.target, progress: Math.min(1, reviving.t / reviving.need) }; },
    down() { if (state !== 'up') return false; state = 'downed'; bleed = BLEEDOUT_SECONDS; reviving = null; onDown(); return true; },
    // A teammate finished reviving this player.
    revived(by = null) { if (state !== 'downed') return false; state = 'up'; bleed = 0; onRevived(by); return true; },
    reset() { state = 'up'; bleed = 0; reviving = null; },
    // Round start: spectators come back.
    roundStart() { if (state !== 'out') return false; state = 'up'; onRespawn(); return true; },
    // dt step. useHeld: the local use button is held; teammates: [{ id, pos, downed }];
    // self: { position, quickRevive }. Returns the id revived this step, if any.
    step(dt, { useHeld = false, teammates = [], self = null } = {}) {
      if (state === 'downed') { bleed -= dt; if (bleed <= 0) { state = 'out'; bleed = 0; onBleedOut(); } return null; }
      if (state !== 'up' || !self) { reviving = null; return null; }
      // Nearest downed teammate within the revive trigger.
      let near = null, best = Infinity;
      for (const t of teammates) {
        if (!t.downed || t.out || !t.pos) continue;
        const d = Math.hypot(t.pos[0] - self.position[0], t.pos[1] - self.position[1], t.pos[2] - self.position[2]);
        if (d <= REVIVE_TRIGGER_RADIUS && d < best) { best = d; near = t; }
      }
      if (!useHeld || !near) { reviving = null; return null; }
      if (reviving?.target !== near.id) reviving = { target: near.id, t: 0, need: reviveSeconds(!!self.quickRevive) };
      reviving.t += dt;
      if (reviving.t >= reviving.need) { const id = reviving.target; reviving = null; return id; }
      return null;
    },
    // A downed teammate in revive range (for the hint).
    reviveTarget(teammates, position) { return teammates.find(t => t.downed && !t.out && t.pos && Math.hypot(t.pos[0] - position[0], t.pos[1] - position[1], t.pos[2] - position[2]) <= REVIVE_TRIGGER_RADIUS) ?? null; },
  };
}
