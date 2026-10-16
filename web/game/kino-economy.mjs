// Zombies points. Start value comes from the original mp/zombiemode.csv
// (zombie_score_start_1p). `unlimited` is a loopback-only test toggle so buys
// can be exercised without zombies; it is never offered on hosted builds.
export function createKinoEconomy({ start, unlimited = false }) {
  if (!Number.isInteger(start) || start < 0) throw new Error('Original starting points are required.');
  let points = start, spent = 0, pillScalar=1;
  return {
    get points() { return points; }, get spent() { return spent; }, unlimited: !!unlimited,
    canAfford(cost) { return Number.isInteger(cost) && cost >= 0 && (unlimited || points >= cost); },
    spend(cost) { if (!this.canAfford(cost)) return false; if (!unlimited) points -= cost; spent += cost; return true; },
    setPillScalar(value){pillScalar=value===2?2:1;},
    add(amount,reason) { if (!Number.isInteger(amount) || amount < 0) throw new Error('Invalid points award.'); points += amount * (['zombie_kill','zombie_damage'].includes(reason)?pillScalar:1); },
  };
}
