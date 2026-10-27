// Quiet teammate lines for bot matches. One line at a time, and never in a burst.
export function createBotCallouts(voice) {
  const prev = new Map(), grenades = new Set();
  let lastGo = -Infinity;
  return {
    sync(snapshot, place = {}) {
      if (!snapshot || !voice) return;
      const live = new Set();
      for (const grenade of snapshot.grenades ?? []) {
        if (!Array.isArray(grenade.to)) continue;
        const key = grenade.to.map(n => Math.round(n / 8)).join(':');
        live.add(key);
        if (grenade.in >= 3 && !grenades.has(key) && voice.callout('grenade', { ...place, position: grenade.to })) grenades.add(key);
      }
      for (const key of [...grenades]) if (!live.has(key)) grenades.delete(key);
      for (const bot of snapshot.bots ?? []) {
        const was = prev.get(bot.id);
        const reload = !!bot.anim?.reload && !bot.dead;
        const firing = !!bot.anim?.fire && !bot.dead;
        if (was && !was.reload && reload) voice.callout('reloading', { ...place, position: bot.pos });
        if (was && was.health > 35 && bot.health > 0 && bot.health <= 35 && !bot.dead) voice.callout('cover', { ...place, position: bot.pos });
        if (was && !was.fire && firing && performance.now() - lastGo > 14000 && voice.callout('goGo', { ...place, position: bot.pos })) lastGo = performance.now();
        prev.set(bot.id, { reload, health: bot.health ?? 0, fire: firing, dead: !!bot.dead });
      }
    },
    killed(feed, snapshot, place = {}) {
      if (!voice || !feed?.killer || feed.killer === feed.victim) return;
      const bots = snapshot?.bots ?? [];
      const killer = bots.find(bot => 'bot' + bot.id === feed.killer);
      const mate = killer ?? bots.find(bot => !bot.dead);
      if (mate?.pos) voice.callout('destroyed', { ...place, position: mate.pos });
    },
  };
}
