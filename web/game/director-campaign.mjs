// cod.city design values, not extracted ZombiU/CoD balance. Match credits never
// represent Illicit currency. This model runs only on the match host.
export const DIRECTOR_CAMPAIGN = Object.freeze({ preparation: 20, assault: 75, recovery: 15, rounds: 10, startCredits: 1000, creditCap: 6000, carryCap: 500, survivorStart: 1500 });
export const SECTOR_ITEMS = Object.freeze({
  sentry: { name: 'Sentry', cost: 1500, power: 4, limit: 2 },
  medic: { name: 'Medical station', cost: 1000, power: 2, limit: 1 },
  squad: { name: 'Friendly soldier', cost: 2000, power: 3, limit: 2 },
  juggernog: { name: 'Jugger-Nog machine', cost: 2500, power: 2, limit: 1 },
  speedcola: { name: 'Speed Cola machine', cost: 2000, power: 2, limit: 1 },
  doubletap: { name: 'Double Tap machine', cost: 2000, power: 2, limit: 1 },
  quickrevive: { name: 'Quick Revive machine', cost: 1500, power: 1, limit: 1 },
});
export const SECTOR_PERKS = Object.freeze({ juggernog: { name: 'Jugger-Nog', cost: 2500 }, speedcola: { name: 'Speed Cola', cost: 3000 }, doubletap: { name: 'Double Tap', cost: 2000 }, quickrevive: { name: 'Quick Revive', cost: 1500 } });
const position = p => Array.isArray(p) && p.length === 3 && p.every(n => Number.isFinite(n) && Math.abs(n) <= 65536);
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const fail = reason => ({ ok: false, reason });

// Deterministic, walkable hub sites from each map's own navigation. Far-apart
// sites form Voronoi sectors rather than guessed map-specific coordinates.
export function directorSectors(nodes, start, count = 4) {
  const sites = nodes.map(n => n.origin ?? n).filter(position);
  if (!sites.length || !position(start)) throw Error('Director needs a navigable map.');
  const first = sites.reduce((a, b) => distance(a, start) < distance(b, start) ? a : b), selected = [first];
  while (selected.length < count) {
    const next = sites.reduce((a, b) => Math.min(...selected.map(p => distance(p, a))) > Math.min(...selected.map(p => distance(p, b))) ? a : b);
    if (Math.min(...selected.map(p => distance(p, next))) < 400) break;
    selected.push(next);
  }
  return selected.map((origin, i) => ({ id: `sector_${i}`, name: i === 0 ? 'Base camp' : `Sector ${String.fromCharCode(65 + i)}`, origin: origin.slice(), opened: i === 0, powered: false, level: 0, capacity: 8, installations: [] }));
}

export function createDirectorCampaign({ sectors, players = [], rules = DIRECTOR_CAMPAIGN, emit = () => {}, install = () => true, supportReady = () => true } = {}) {
  if (!Array.isArray(sectors) || !sectors.length) throw Error('Sectors are required.');
  const areas = structuredClone(sectors), wallets = new Map(), upgrades = new Map();
  const participants = new Set(players);
  let round = 1, phase = 'preparation', remaining = rules.preparation, credits = rules.startCredits, deployed = 0, nextInstallation = 1, winner = null;
  for (const id of participants) wallets.set(id, { points: rules.survivorStart, perks: [] });
  const used = s => s.installations.reduce((n, x) => n + SECTOR_ITEMS[x.kind].power, 0);
  const sectorAt = p => position(p) ? areas.reduce((a, b) => distance(a.origin, p) < distance(b.origin, p) ? a : b) : null;
  const grant = () => Math.min(rules.creditCap, rules.startCredits + (round - 1) * 350);
  const maxAlive = () => Math.min(32, 8 + round * 2);
  function transition(next) { phase = next; remaining = rules[next] ?? 0; emit('director_phase', { round, phase, remaining }); }
  function finish(side) { if (phase === 'over') return; winner = side; transition('over'); emit('director_over', { round, winner }); }
  const wallet = id => wallets.get(id);
  function buy(id, command, player) {
    if (!participants.has(id) || phase === 'over') return fail('invalid');
    const s = areas.find(s => s.id === command?.sector), w = wallet(id);
    if (!s || !position(player?.position) || player.downed || player.targetable === false) return fail('invalid');
    // No remote menu purchases. The host checks the survivor's latest position.
    if (distance(player.position, s.origin) > 160) return fail('too_far');
    const action = command.action, item = command.item;
    let cost, apply;
    if (action === 'unlock') {
      if (s.opened) return fail('already_owned');
      cost = 750 + areas.indexOf(s) * 250; apply = () => { s.opened = true; };
    } else if (!s.opened) return fail('locked');
    else if (action === 'power') {
      if (s.powered) return fail('already_owned');
      cost = s.activated ? 0 : 1000; apply = () => { s.powered = true; s.activated = true; };
    } else if (action === 'shutdown') {
      if (!s.powered) return fail('no_power');
      cost = 0; apply = () => { s.powered = false; };
    } else if (action === 'upgrade') {
      if (!s.powered) return fail('no_power');
      if (s.level >= 3) return fail('limit');
      cost = 1500 + s.level * 1000; apply = () => { s.level++; s.capacity += 4; };
    } else if (action === 'install') {
      const spec = Object.hasOwn(SECTOR_ITEMS, item) && SECTOR_ITEMS[item]; if (!spec) return fail('invalid');
      if (!s.powered) return fail('no_power');
      if (!supportReady(item)) return fail('not_ready');
      if (s.installations.filter(x => x.kind === item).length >= spec.limit) return fail('limit');
      if (used(s) + spec.power > s.capacity) return fail('capacity');
      cost = spec.cost;
      apply = () => {
        const entry = { id: `installation_${nextInstallation}`, kind: item, owner: id, origin: s.origin.slice() };
        if (install(entry, s) === false) return false;
        nextInstallation++; s.installations.push(entry);
      };
    } else if (action === 'perk') {
      const spec = Object.hasOwn(SECTOR_PERKS, item) && SECTOR_PERKS[item]; if (!spec) return fail('invalid');
      if (!s.powered) return fail('no_power');
      if (!s.installations.some(x => x.kind === item)) return fail('not_ready');
      if (w.perks.includes(item)) return fail('already_owned');
      if (w.perks.length >= 4) return fail('limit');
      cost = spec.cost; apply = () => { w.perks.push(item); };
    } else if (action === 'salvage') {
      const entry = s.installations.find(x => x.id === item && x.owner === id); if (!entry) return fail('invalid');
      s.installations.splice(s.installations.indexOf(entry), 1); emit('sector_salvage', { sector: s.id, installation: entry });
      return { ok: true, cost: 0 }; // dismantle, no refund farming
    } else return fail('invalid');
    if (w.points < cost) return fail('budget');
    if (apply() === false) return fail('not_ready');
    w.points -= cost; emit('sector_purchase', { player: id, sector: s.id, action, item, cost });
    return { ok: true, cost };
  }
  return {
    buy, sectorAt, finish,
    canDeploy() { return phase === 'assault'; },
    spend(cost) { if (phase !== 'assault' || !Number.isInteger(cost) || cost < 0 || credits < cost) return false; credits -= cost; deployed++; return true; },
    refund(cost) { if (Number.isInteger(cost) && cost > 0) credits = Math.min(rules.creditCap, credits + cost); },
    award(id, points) { const w = wallet(id); if (!w || !Number.isSafeInteger(points) || points < 0) return false; w.points = Math.min(1000000, w.points + points); return true; },
    clearPerks(id) { const w = wallet(id); if (w) w.perks = []; },
    setPoints(id, points) { const w = wallet(id); if (!w || !Number.isSafeInteger(points) || points < 0 || points > 1000000) return false; w.points = points; return true; },
    upgrade(kind, knownKinds) {
      if (!Object.hasOwn(knownKinds, kind) || !['preparation', 'recovery'].includes(phase)) return fail('phase');
      if (['trap','box'].includes(knownKinds[kind].kind)) return fail('invalid');
      const level = upgrades.get(kind) ?? 0, cost = 300 * (level + 1);
      if (level >= 3) return fail('limit'); if (credits < cost) return fail('budget');
      credits -= cost; upgrades.set(kind, level + 1); return { ok: true, cost, level: level + 1 };
    },
    unitScale(kind) { return 1 + (round - 1) * .08 + (upgrades.get(kind) ?? 0) * .25; },
    ready() { if (phase !== 'preparation') return false; transition('assault'); return true; },
    step(dt, { alive = 0, survivors = [], connected = true } = {}) {
      if (!Number.isFinite(dt) || dt <= 0 || dt > .25 || phase === 'over' || !connected) return;
      if (survivors.length && survivors.every(p => p.downed || p.targetable === false)) { finish('director'); return; }
      // Preparation waits for players to finish loading; does not erase an empty lobby.
      if (!survivors.length) return;
      remaining = Math.max(0, remaining - dt);
      if (phase === 'preparation' && remaining === 0) transition('assault');
      else if (phase === 'assault' && (remaining === 0 || (deployed > 0 && alive === 0 && credits < 100))) transition('cleanup');
      else if (phase === 'cleanup' && alive === 0) {
        for (const id of participants) this.award(id, 500 + round * 100);
        emit('director_round_end', { round });
        if (round >= rules.rounds) { finish('survivors'); return; }
        transition('recovery');
      } else if (phase === 'recovery' && remaining === 0) {
        const carry = Math.min(rules.carryCap, credits); round++; deployed = 0; credits = Math.min(rules.creditCap, grant() + carry);
        transition('preparation'); emit('director_round_start', { round, credits });
      }
    },
    get state() { return { round, phase, remaining: Math.ceil(remaining), credits, grant: grant(), maxAlive: maxAlive(), deployed, winner, upgrades: Object.fromEntries(upgrades),
      sectors: areas.map(s => ({ ...structuredClone(s), used: used(s) })), survivors: [...wallets].map(([id, w]) => ({ id, ...structuredClone(w) })) }; },
  };
}

// Wall PA is spatial, not global chat. Full gain near a speaker, silent outside
// its radius; use the strongest speaker so overlapping zones never amplify.
export function directorSpeakerGain(listener, speakers, { inner = 80, outer = 650 } = {}) {
  if (!position(listener) || outer <= inner) return 0;
  return (speakers ?? []).reduce((gain, p) => {
    if (!position(p)) return gain;
    const t = Math.max(0, Math.min(1, (outer - distance(listener, p)) / (outer - inner)));
    return Math.max(gain, t * t * (3 - 2 * t));
  }, 0);
}
