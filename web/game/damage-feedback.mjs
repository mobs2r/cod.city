// A short, directional hit pulse shared by Zombies and multiplayer. This is a
// DOM overlay, so incoming damage never adds a render pass to the 3D scene.
export function damagePulseStrength(amount, health, maxHealth = 100) {
  const fraction = Math.max(0, Math.min(1, (Number(amount) || 0) / Math.max(1, maxHealth)));
  const danger = 1 - Math.max(0, Math.min(1, (Number(health) || 0) / Math.max(1, maxHealth)));
  return Math.min(.86, .24 + fraction * .75 + danger * .23);
}

export function createDamageFeedback(hud) {
  if (!hud?.ownerDocument) return { hit() {}, dispose() {} };
  const doc = hud.ownerDocument;
  const shade = doc.createElement('div'), bearing = doc.createElement('div');
  shade.className = 'cod-damage-pulse';
  shade.style.cssText = 'position:absolute;inset:0;pointer-events:none;opacity:0;background:radial-gradient(ellipse at center,transparent 38%,rgba(172,28,24,.64) 83%,rgba(95,5,8,.83) 100%);';
  bearing.className = 'cod-damage-bearing';
  bearing.style.cssText = 'position:absolute;left:50%;top:50%;width:250px;height:250px;margin:-125px 0 0 -125px;box-sizing:border-box;border:10px solid transparent;border-top-color:#ff7967;border-radius:50%;filter:drop-shadow(0 0 9px #e51d17);opacity:0;pointer-events:none;';
  hud.append(shade,bearing);
  let shadeAnim = null, bearingAnim = null, timeout = null, disposed = false;
  return {
    hit({ amount = 0, health = 100, maxHealth = 100, angle = null } = {}) {
      if (disposed) return;
      shadeAnim?.cancel(); bearingAnim?.cancel(); if (timeout) clearTimeout(timeout);
      const strength = damagePulseStrength(amount,health,maxHealth);
      shade.style.opacity = String(strength);
      bearing.style.opacity = angle == null || !Number.isFinite(angle) ? '0' : '1';
      if (Number.isFinite(angle)) bearing.style.transform = `rotate(${angle}deg)`;
      if (shade.animate) {
        shadeAnim = shade.animate([{ opacity: strength }, { opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.13,.75,.25,1)' });
        if (Number.isFinite(angle)) bearingAnim = bearing.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 720, easing: 'ease-out' });
        shadeAnim.onfinish = () => { shade.style.opacity = '0'; bearing.style.opacity = '0'; };
      } else timeout = setTimeout(() => { shade.style.opacity = '0'; bearing.style.opacity = '0'; }, 520);
    },
    dispose() { disposed = true; shadeAnim?.cancel(); bearingAnim?.cancel(); if (timeout) clearTimeout(timeout); shade.remove(); bearing.remove(); },
  };
}
