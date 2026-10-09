// Browser smoke test: Makin through native-t4-session (WaW's own DB, collision
// and MapEnts in the tab), campaign-ai on the session's trace and entities, no
// rendering. Same checks as tools/ai-sim-waw-campaign.mjs (headless).
//   node tools/ai-browser-run.mjs tools/ai-scenario-waw-session-smoke.mjs --no-launch
export default async function ({ evaluate, log }) {
  const r = await evaluate(`(async () => {
    const t0 = performance.now();
    const manifest = await (await fetch('/api/native-t4', { cache: 'no-store' })).json();
    const { loadNativeT4Session } = await import('/web/runtime/native-t4-session.mjs');
    const session = await loadNativeT4Session(manifest, 'mak', {});
    const loadMs = Math.round(performance.now() - t0);
    const entities = await session.loadEntities();
    const pack = await (await fetch('/build/ai-campaign-pack-mak.json', { cache: 'no-store' })).json();
    const { createAI } = await import('/web/game/ai/campaign-ai.mjs');
    const ents = Array.isArray(entities) ? entities : entities.entities;
    const drift = pack.triggers.filter(t => ents[t.index]?.classname !== t.classname).length + pack.spawners.filter(s => ents[s.index]?.classname !== s.classname).length;
    const start = (ents.find(e => e.classname === 'info_player_start').origin).split(' ').map(Number);
    const events = []; let hits = 0, traces = 0;
    const world = { random: (() => { let x = 5; return () => (x = (x * 16807) % 2147483647) / 2147483647; })(),
      trace: q => { traces++; return session.trace({ ...q, mask: 0x2810011 }); },
      player: { state: () => ({ position: start, stance: 'stand', velocity: [0, 0, 0], health: 100, downed: false }), damage: () => { hits++; return { downed: false }; } },
      emit: (e, d) => events.push([e, d]) };
    const ai = await createAI(world, { level: 'mak', data: { pack } });
    const hero = ai.state.actors.find(a => a.classname === 'actor_ally_us_raid_hero1'), h0 = hero.pos.slice();
    ai.fireTrigger(1106); for (let i = 0; i < 600; i++) ai.step(1 / 60);
    const h = ai.state.actors.find(a => a.id === hero.id);
    ai.fireTrigger(506); const t1 = performance.now(); for (let i = 0; i < 2400; i++) ai.step(1 / 60); const simMs = performance.now() - t1;
    const fire = events.filter(e => e[0] === 'ai_fire'), team = id => ai.state.actors.find(a => a.id === id)?.team;
    const shooters = new Set(fire.map(e => e[1].actorId));
    const out = { loadMs, entities: ents.length, drift, sullivan: { color: h.color, moved: Math.round(Math.hypot(h.pos[0] - h0[0], h.pos[1] - h0[1])) },
      axis: ai.state.actors.filter(a => a.team === 'axis').length, shots: fire.length, alliesFired: [...shooters].filter(id => team(id) === 'allies').length, axisFired: [...shooters].filter(id => team(id) === 'axis').length,
      deaths: events.filter(e => e[0] === 'ai_death').length, hitsOnPlayer: hits, traces, msPerStep40s: Math.round(simMs / 2400 * 100) / 100 };
    session.dispose?.(); return out;
  })()`);
  log('makin session smoke', JSON.stringify(r));
}
