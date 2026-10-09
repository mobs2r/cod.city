// Shared pieces of the Black Ops level script lites (levels/<level>.mjs), the same mechanics fullahead_b
// spells out inline: flags and beats, "use" triggers held for USE_HOLD s (APPROXIMATED; or the game's
// 'use_complete'), the hero squad following the player (warped when the graph has no route: rooftop
// jumps, rappels, dives), flood spawners (defend_floodspawn / spawn_manager stand-ins) and the end.
// Every scripted set piece that is not simulated (IGCs, player cinematics, vehicles flown or driven by
// the player) is a timed beat emitted with approximated: true.
export const USE_HOLD = 1.5;
export function createBoLite(api, level) {
  const uses = [], floods = [], gates = [], squad = new Set(); let followUntil = null, followAt = 0;
  const lite = {
    complete: false, failed: false,
    F: name => api.setFlag(name),
    flag: name => api.flag(name),
    beat(beat, extra = {}) { api.emit('script', { level, beat, ...extra }); },
    // A set piece played as a timed stand-in: the beat, then fn after `seconds`.
    timed(beat, seconds, fn) { api.emit('script', { level, beat, seconds, approximated: true }); api.after(seconds, fn); },
    obj(done, add) { api.emit('objective', { level, done, add }); },
    // simple_spawn on each targetname; heroes get magic_bullet_shield.
    spawn(names, { hero = false, follow = false } = {}) {
      const ids = [].concat(names).flatMap(n => api.spawnGroup(n));
      if (hero || follow) for (const a of api.actors()) if (ids.includes(a.id)) { if (hero) a.shielded = true; if (follow) squad.add(a.id); }
      return ids;
    },
    // trigger -> simple_spawn groups (the trigger_wait( "trig_x" ); simple_spawn( "ai_x" ) pairs of the level scripts).
    spawnOn(index, names, then) { api.onTrigger(index, () => { lite.spawn(names); then?.(); }); },
    // A trigger_multiple the level script waits on behind a condition: fires when the player is in it and ready() (a once-only
    // generic trigger crossed early would be lost otherwise).
    gate(index, ready, fn) { const g = { index, ready, fn, done: false }; gates.push(g); api.onTrigger(index, () => { if (!g.done && ready()) { g.done = true; fn(); } }); },
    use(index, name, ready, fn) { uses.push({ index, name, ready, fn, held: 0, done: false }); },
    // Up to `max` alive from a flood group, one every `gap` s after a death, until the flag is set.
    flood(targetname, { max = 4, gap = 4, until }) { floods.push({ targetname, max, gap, until, at: 0, ids: [] }); },
    follow(until = null) { followUntil = until; },
    alive: ids => api.actors().filter(a => ids.includes(a.id) && a.state !== 'dead').length,
    finish(outro = 0) { if (lite.complete || lite.ending) return; lite.ending = true; api.after(outro, () => { lite.complete = true; api.emit('mission_complete', { level, time: api.time() }); }); },
    fail(reason) { if (lite.failed || lite.complete) return; lite.failed = true; api.emit('mission_failed', { level, reason }); },
    step(dt) {
      for (const u of uses) { if (u.done || !u.ready()) continue; u.held = api.playerIn(u.index) ? u.held + dt : 0; if (u.held >= USE_HOLD) { u.done = true; u.fn(); } }
      for (const g of gates) if (!g.done && g.ready() && api.playerIn(g.index)) { g.done = true; g.fn(); }
      for (const f of floods) {
        if (api.flag(f.until)) continue;
        f.ids = f.ids.filter(id => api.actors().some(a => a.id === id && a.state !== 'dead'));
        if (f.ids.length >= f.max || api.time() < f.at) continue;
        const id = api.spawnOne(f.targetname); f.at = api.time() + (id === null ? 1 : f.gap); if (id !== null) f.ids.push(id);
      }
      if (squad.size && !(followUntil && api.flag(followUntil)) && api.time() >= followAt) {
        followAt = api.time() + 2; const p = api.playerPos();
        if (p) for (const a of api.actors()) if (squad.has(a.id) && a.state !== 'dead') { const d = Math.hypot(a.pos[0] - p[0], a.pos[1] - p[1]), dz = Math.abs(a.pos[2] - p[2]); if ((d > 1200 || dz > 300) && !api.routeTo(a, p)) api.warp(a, p); api.goTo(a, p, 200); }
      }
    },
  };
  api.onWorldEvent?.('use_complete', d => { for (const u of uses) if (!u.done && u.ready() && d?.target === u.name) { u.done = true; u.fn(); } });
  return lite;
}
