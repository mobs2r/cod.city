// Applies server-ordered effects. A client frame cannot grant these.

let lastPosition = null;

export function noteAdminPosition(position) {
  if (!Array.isArray(position) || position.length < 3) return;
  lastPosition = position.slice(0, 3);
  globalThis.__codcityAdminPosition = lastPosition;
}

export function bindAdminEffects({ controller, input, cvars, setBlocking } = {}) {
  const doc = globalThis.document;
  if (!doc) return () => {};
  let fovCap = null;
  const onEffect = event => {
    const effect = event.detail || {};
    if (effect.effect === 'cvar' && effect.key === 'sv_max_fov') fovCap = effect.value;
    if (effect.effect === 'freeze') { doc.documentElement.dataset.adminFrozen = '1'; setBlocking?.(true); if (input) input.lookSuppressed = true; }
    if (effect.effect === 'unfreeze') { delete doc.documentElement.dataset.adminFrozen; if (input) input.lookSuppressed = false; setBlocking?.(false); }
    if (effect.effect === 'god') doc.documentElement.dataset.adminGod = effect.enabled ? '1' : '0';
    if (effect.effect === 'noclip') doc.documentElement.dataset.adminNoclip = effect.enabled ? '1' : '0';
    if (effect.effect === 'teleport' && Array.isArray(effect.position)) controller?.teleport?.(effect.position);
    if (effect.effect === 'slay') controller?.slay?.();
    if (effect.effect === 'slap') controller?.damage?.(effect.damage || 5);
    if (effect.effect === 'team') doc.documentElement.dataset.adminTeam = effect.team || '';
    if (effect.effect === 'spectate') doc.documentElement.dataset.adminSpectate = effect.targetId || '';
    if (fovCap != null && cvars && cvars.get('fov') > fovCap) cvars.exec(`fov ${fovCap}`);
  };
  const onConsole = () => {};
  doc.addEventListener('codcity:admin-effect', onEffect);
  doc.addEventListener('codcity:console', onConsole);
  return () => { doc.removeEventListener('codcity:admin-effect', onEffect); doc.removeEventListener('codcity:console', onConsole); };
}
