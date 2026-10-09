// HUD presentation of AI events (ai-hooks emit): powerup grabs, notices,
// hellhound spawn flashes and the dog-round indicator. Minimal by design: a
// short centred banner, the original powerup shader when it decodes, a brief
// flash for dog spawns. Pure state + a DOM binder so it can be unit-tested.
export const POWERUP_LABELS = Object.freeze({ insta_kill: 'Insta-Kill', double_points: 'Double Points', full_ammo: 'Max Ammo!', nuke: 'Kaboom!', carpenter: 'Carpenter', fire_sale: 'Fire Sale', bonfire_sale: 'Bonfire Sale', minigun: 'Death Machine' });
// Original Kino HUD shaders for timed powerups (materials resident in the zones).
export const POWERUP_SHADERS = Object.freeze({ insta_kill: 'specialty_instakill_zombies', double_points: 'specialty_doublepoints_zombies', fire_sale: 'specialty_firesale_zombies' });
export const BANNER_SECONDS = 2.5, DOG_FLASH_SECONDS = .6;

export function createHudEventState({ now = () => performance.now() / 1000 } = {}) {
  const s = { banner: null, flashes: [], dogRound: false, round: 0 };
  return {
    handle(event, data = {}) {
      const t = now();
      if (event === 'powerup' && typeof data.name === 'string') s.banner = { text: POWERUP_LABELS[data.name] ?? data.name.replace(/_/g, ' '), icon: POWERUP_SHADERS[data.name] ?? null, until: t + BANNER_SECONDS };
      else if (event === 'notice' && data.text) s.banner = { text: String(data.text), icon: null, until: t + BANNER_SECONDS };
      else if (event === 'dog_spawn' && Array.isArray(data.origin) && data.origin.length === 3 && data.origin.every(Number.isFinite)) s.flashes.push({ origin: data.origin.slice(), until: t + DOG_FLASH_SECONDS });
      else if (event === 'round_start' || event === 'round_end') { s.round = data.round ?? s.round; s.dogRound = event === 'round_start' && data.dogs === true; } // a round_end clears it
      return this.view();
    },
    view() {
      const t = now();
      if (s.banner && t >= s.banner.until) s.banner = null;
      s.flashes = s.flashes.filter(f => t < f.until);
      return { banner: s.banner && { text: s.banner.text, icon: s.banner.icon }, flashes: s.flashes.map(f => ({ origin: f.origin, strength: Math.max(0, (f.until - t) / DOG_FLASH_SECONDS) })), dogRound: s.dogRound, round: s.round };
    },
  };
}
