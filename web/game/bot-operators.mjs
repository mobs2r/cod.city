// Draws each bot with the same customizer body the player uses (Recon CIA).
// The map actor stays in the world as the hit target and is hidden once the
// customizer rig is ready. A missing catalog leaves the actor visible.
import { mountPlayerPreview } from '../player-preview.mjs';
import { loadCustomizationCatalog } from '../customization-preview.mjs';
import { createEditorAssetFetch } from '../editor-assets.mjs';
import { mountLoadoutCape } from '../loadout-cape.mjs';
import { RECON_BODY } from './bot-cosmetics.mjs';

export function createBotOperators({ THREE, scene, fetchImpl = fetch, onError = () => {} }) {
  const live = new Map();
  let disposed = false, catalog = null, body = null, loading = null, time = 0;
  let fetchAssets = null;
  const assets = () => (fetchAssets ??= createEditorAssetFetch({ preview: () => !!catalog?.previewFeed, fetchImpl }));
  function load() {
    loading ??= loadCustomizationCatalog(fetchImpl).then(value => {
      catalog = value;
      body = value.players.find(p => p.id === RECON_BODY) ?? null;
      if (!body) throw Error('Recon CIA is not in the customizer catalog');
    }).catch(error => { if (!disposed) onError(error); });
    return loading;
  }
  async function ensure(bot) {
    if (disposed || live.has(bot.id) || !bot.appearance) return;
    live.set(bot.id, 'pending');
    try {
      await load();
      if (disposed || !body) { live.delete(bot.id); return; }
      const appearance = bot.appearance;
      const headId = appearance.head && appearance.head !== 'outfit' ? appearance.head : null;
      const gloveId = appearance.gloves && appearance.gloves !== 'outfit' ? appearance.gloves : null;
      const rig = await mountPlayerPreview(null, body, { textContent: '', hidden: true }, () => !disposed, appearance, {
        head: headId ? [...catalog.players, ...(catalog.heads ?? [])].find(h => h.id === headId) ?? null : null,
        gloves: gloveId ? catalog.players.find(p => p.id === gloveId) ?? null : null,
        hideBackpack: !!appearance.cape?.style && appearance.cape.style !== 'none',
        worldScene: scene,
        fetchImpl: assets(),
        deferVisibility: true,
      });
      if (disposed) { rig.dispose(); live.delete(bot.id); return; }
      rig.root.name = 'cod-city-bot:' + bot.id;
      rig.root.visible = true;
      if (appearance?.zombie === true || appearance?.kind === 'zombie') rig.root.userData.zombie = true;
      const cape = !rig.root.userData.zombie && appearance.cape?.style && appearance.cape.style !== 'none' ? mountLoadoutCape(THREE, rig, appearance.cape.style) : null;
      live.set(bot.id, { rig, cape });
    } catch (error) {
      live.delete(bot.id);
      if (!disposed) onError(error);
    }
  }
  return {
    sync(bots, dt, viewer = null) {
      if (disposed) return;
      time += Math.max(0, Math.min(.1, dt || 0));
      const ids = new Set();
      for (const bot of bots ?? []) {
        if (!Number.isInteger(bot?.id)) continue;
        ids.add(bot.id);
        void ensure(bot);
        const rec = live.get(bot.id);
        if (!rec || rec === 'pending') continue;
        const dead = !!bot.dead;
        rec.rig.root.visible = !dead;
        bot.handle?.setRendered?.(dead);
        if (dead) continue;
        const pos = bot.pos;
        if (Array.isArray(pos) && pos.length >= 3) rec.rig.root.position.set(pos[0], pos[1], pos[2]);
        rec.rig.root.rotation.z = (bot.yaw ?? 0) * Math.PI / 180;
        rec.rig.animate({ vel: bot.vel ?? [0, 0, 0], yaw: bot.yaw ?? 0, stance: bot.stance ?? 'stand', ads: !!bot.fire }, dt);
        if (rec.rig.root.visible) rec.cape?.update(time, { viewer });
        bot.handle?.setRendered?.(false);
      }
      for (const [id, rec] of live) if (!ids.has(id) && rec !== 'pending') { rec.cape?.dispose?.(); rec.rig.dispose(); live.delete(id); }
    },
    dispose() {
      disposed = true;
      for (const rec of live.values()) if (rec && rec !== 'pending') { rec.cape?.dispose?.(); rec.rig.dispose(); }
      live.clear();
    },
  };
}
