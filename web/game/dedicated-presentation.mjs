import { ammoCue, createCombatFeedback } from './combat-feedback.mjs';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const number = value => Number.isFinite(value) ? value : 0;
export function matchTime(seconds) {
  const s = Math.max(0, Math.ceil(number(seconds)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export function weaponLabel(name) {
  return String(name ?? '').replace(/^(?:zombie_|t[345]_)/, '').replace(/_(?:mp|zm)$/, '').replace(/_/g, ' ').toUpperCase();
}

// Consume authoritative changes once, even when several render frames share
// one snapshot. Held mouse/reload input must never manufacture animation hits.
export function createWeaponPresentationEvents(initial) {
  let previous = initial, fire = false, reload = false, emptyReload = false;
  return {
    observe(w) {
      if (!w) return;
      const same = previous?.weapon === w.weapon && w.shots >= previous.shots;
      if (!same) { fire = reload = false; }
      if (same && w.shots > previous.shots) fire = true;
      if (w.phase === 'reloading' && (!same || previous.phase !== 'reloading')) {
        reload = true; emptyReload = w.clip === 0;
      }
      previous = { ...w };
    },
    consume() {
      const cues = { fireAccepted: fire, reloadAccepted: reload, emptyReload };
      fire = reload = false; return cues;
    },
  };
}

export function dedicatedHudView(snapshot, player, { status = 'playing', result = null } = {}) {
  const z = snapshot.zombies, w = player.weapon ?? {}, health = Math.max(0, number(player.health));
  const healthRatio = clamp(health / Math.max(1, number(player.maxHealth) || 100), 0, 1);
  const dead = health <= 0, over = !!result || snapshot.phase !== 'active';
  const mode = z ? 'ZOMBIES' : snapshot.mode === 'ffa' ? 'FREE-FOR-ALL' : 'TEAM DEATHMATCH';
  const own = snapshot.scores?.[player.team] ?? 0, other = snapshot.scores?.[1 - player.team] ?? 0;
  const score = z ? `${number(z.alive)} ACTIVE` : snapshot.mode === 'ffa' ? `${number(player.kills)} ELIMINATIONS` : `${own} — ${other}`;
  return {
    mode, clock: z ? `ROUND ${number(z.round)}` : matchTime(snapshot.remaining), score,
    health: String(Math.ceil(health)), healthRatio, dead, over,
    points: z ? number(player.points).toLocaleString('en-US') : String(number(player.kills)), pointsLabel: z ? 'POINTS' : 'ELIMINATIONS',
    clip: String(number(w.clip)), stock: String(number(w.stock)), weapon: weaponLabel(w.weapon),
    ammoHint: ammoCue(w), lowAmmo: w.clip <= Math.max(1, Math.floor(number(w.clipSize) * .25)),
    frags: player.offhand ? String(number(player.offhand.frag_grenade_zm)) : null,
    tactical: player.offhand ? String(number(player.offhand.zombie_cymbal_monkey)) : null,
    equipment: player.offhand?.claymore_zm === undefined ? null : String(number(player.offhand.claymore_zm)),
    stance: player.mantling ? 'MANTLING' : player.dive && player.dive !== 'none' ? 'DIVING' : player.sprint ? 'SPRINTING' : player.stance === 'prone' ? 'PRONE' : player.stance === 'crouch' ? 'CROUCHED' : '',
    hint: over ? '' : status === 'interrupted' ? 'Connection interrupted · waiting for server' : player.reviveProgress > 0 ? 'BEING REVIVED · hold on' : dead ? z ? 'DOWNED · hold on for a revive' : 'ELIMINATED · awaiting respawn' : player.hint ?? '',
    revive: clamp(number(player.reviveProgress) / Math.max(.1, number(player.reviveDuration) || 5), 0, 1),
    title: !over ? '' : snapshot.phase === 'ended' ? z ? 'SURVIVORS ELIMINATED' : 'MATCH COMPLETE' : 'MATCH INTERRUPTED',
    summary: `${z ? `${number(snapshot.completedRounds)} ROUNDS COMPLETED · ` : ''}${number(player.kills)} KILLS · ${number(player.deaths)} ${z ? 'DOWNS' : 'DEATHS'}`,
    verification: result?.recorded ? 'SERVER-VERIFIED RESULT' : 'UNRANKED TEST · NOT ADDED TO LEADERBOARDS',
    connection: status === 'playing' ? 'DEDICATED · UNRANKED TEST' : status.toUpperCase(),
  };
}

export function createDedicatedHud(hud, { now = () => performance.now() } = {}) {
  hud.innerHTML = `
    <div class="dedicated-damage" aria-hidden="true"></div>
    <header class="dedicated-status"><small data-mode></small><strong data-clock></strong><span data-score></span><small data-connection></small></header>
    <div class="dedicated-reticle" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <div class="dedicated-announcement" role="status" aria-live="polite" hidden><small data-banner-kicker></small><strong data-banner></strong></div>
    <section class="dedicated-vitals" aria-label="Player status"><small data-points-label></small><strong data-points></strong><div class="dedicated-health-label"><span>HEALTH</span><b data-health></b></div><div class="dedicated-health-track"><i data-health-bar></i></div><small data-stance></small></section>
    <section class="dedicated-ammo" aria-label="Weapon and ammunition"><small data-weapon></small><div><strong data-clip></strong><span class="dedicated-reserve">/ <b data-stock></b></span></div><small data-offhand></small></section>
    <div class="dedicated-hint" hidden><span data-hint></span><div class="dedicated-revive" hidden><i></i></div></div>
    <section class="dedicated-result" role="status" hidden><small>AFTER ACTION REPORT</small><h2 data-result-title></h2><p data-result-summary></p><small data-verification></small><span>Esc to release controls · Back to return to the menu</span></section>
    <div class="dedicated-capture" data-capture><small>READY WHEN YOU ARE</small><b>Click to play</b><span>WASD move · Shift sprint · Right mouse aim<br>R reload · E use · F flashlight · G drop gun · C grenade · T monkey · 4 Claymore<br>Space jump / mantle · Ctrl crouch · Sprint + Ctrl slide · Sprint + Z dive<br>Y all chat · U team chat · Esc pause</span><div><button data-wii-connect>Connect Wii Remote</button><label><input type="checkbox" data-pointer-mode>Pointer aim</label></div><span data-wii-status></span></div>`;
  const nodes = new Map([...hud.querySelectorAll('[data-mode],[data-clock],[data-score],[data-connection],[data-banner-kicker],[data-banner],[data-points-label],[data-points],[data-health],[data-stance],[data-weapon],[data-clip],[data-stock],[data-offhand],[data-hint],[data-result-title],[data-result-summary],[data-verification]')].map(el => [el.attributes[0].name.slice(5), el]));
  const set = (key, value) => { const el = nodes.get(key); if (el.textContent !== value) el.textContent = value; };
  const reticle = hud.querySelector('.dedicated-reticle'), damage = hud.querySelector('.dedicated-damage'), banner = hud.querySelector('.dedicated-announcement');
  const healthBar = hud.querySelector('[data-health-bar]'), hint = hud.querySelector('.dedicated-hint'), revive = hud.querySelector('.dedicated-revive'), report = hud.querySelector('.dedicated-result');
  const feedback = createCombatFeedback(hud);
  let bannerUntil = 0, hurtAt = -Infinity, priorHealth = null;
  return {
    event(e, you) {
      if (e.type === 'hit_confirm' && e.player === you) feedback.hit(e.killed, e.hitLocation);
      if (e.type === 'damage' && e.target === you) hurtAt = now();
      if (e.type === 'round_start' || e.type === 'round_end') {
        set('banner-kicker', e.type === 'round_start' ? 'STAY TOGETHER. STAY ALIVE.' : 'TAKE A BREATH. REARM.');
        set('banner', e.type === 'round_start' ? `ROUND ${e.round}` : `ROUND ${e.round} COMPLETE`); bannerUntil = now() + 2600;
      }
    },
    render(snapshot, player, frame, options) {
      const v = dedicatedHudView(snapshot, player, options), pointer = frame.camera.pointer;
      for (const key of ['mode', 'clock', 'score', 'connection', 'points', 'health', 'stance', 'weapon', 'clip', 'stock', 'hint']) set(key, v[key]);
      set('points-label', v.pointsLabel);
      set('offhand', v.frags === null ? '' : `${v.frags} FRAGS · ${v.tactical} MONKEYS${v.equipment === null ? '' : ` · ${v.equipment} CLAYMORES [4]`}`);
      set('result-title', v.title); set('result-summary', v.summary); set('verification', v.verification);
      if (priorHealth !== null && player.health < priorHealth) hurtAt = now(); priorHealth = player.health;
      const hurt = Math.max(0, 1 - (now() - hurtAt) / 600), critical = (1 - v.healthRatio) * .35;
      damage.style.opacity = v.over ? '0' : String(Math.max(hurt * .7, critical));
      healthBar.style.transform = `scaleX(${v.healthRatio})`;
      hud.dataset.critical = String(v.healthRatio <= .3); hud.dataset.lowAmmo = String(v.lowAmmo);
      hud.dataset.over = String(v.over);
      reticle.style.left = `${50 + clamp(number(pointer?.x), -1, 1) * 50}%`;
      reticle.style.top = `${50 + clamp(number(pointer?.y), -1, 1) * 50}%`;
      const speed = Math.hypot(...(player.velocity ?? [0, 0, 0]).slice(0, 2));
      reticle.style.setProperty('--reticle-gap', `${5 + Math.min(8, speed / 30)}px`);
      reticle.hidden = v.over || v.dead || player.sprint || player.mantling || player.dive !== 'none' || frame.camera.adsBlend > .6;
      hint.hidden = !v.hint; revive.hidden = !v.revive; revive.firstElementChild.style.transform = `scaleX(${v.revive})`;
      banner.hidden = v.over || now() >= bannerUntil; report.hidden = !v.over;
      feedback.render(pointer, v.over || v.dead ? null : player.weapon);
    },
  };
}
