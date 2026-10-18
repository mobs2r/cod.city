// Original WeaponFullDef field table from the Zombies REL: 12-byte rows of
// { const char *name, int offset, int type } (846 rows, found at 0x80D60ECC in
// the verified REL). Offsets below 228 address the Wii WeaponVariantDef; the
// rest address WeaponDef at (offset - 228). Types used here: 0 string,
// 5 int, 6 bool (byte), 8 float, 9 milliseconds (stored as int ms).
// Locating the table by its own "fireTime" reference avoids a hard-coded
// address; every row must point at a name string inside the REL image.

const VARIANT_BYTES = 228;

export function findWeaponFieldTable(memory, { start = 0x80800000, length = 0x700000 } = {}) {
  const image = memory.view(start, length), view = new DataView(image.buffer, image.byteOffset, length);
  const name = address => {
    if (address < start || address >= start + length) return null;
    const o = address - start, end = image.indexOf(0, o);
    if (end < 0 || end - o < 1 || end - o > 64) return null;
    const text = new TextDecoder().decode(image.subarray(o, end));
    return /^[A-Za-z0-9_]+$/.test(text) ? text : null;
  };
  const needle = new TextEncoder().encode('fireTime\0'), stringAddresses = [];
  for (let i = image.indexOf(needle[0]); i >= 0; i = image.indexOf(needle[0], i + 1)) if (needle.every((b, k) => image[i + k] === b) && (i === 0 || image[i - 1] === 0)) stringAddresses.push(start + i);
  for (const target of stringAddresses) for (let o = 0; o + 12 <= length; o += 4) {
    if (view.getUint32(o) !== target) continue;
    let first = o; while (first >= 12 && name(view.getUint32(first - 12))) first -= 12;
    let last = o; while (last + 24 <= length && name(view.getUint32(last + 12))) last += 12;
    const rows = [];
    for (let r = first; r <= last; r += 12) rows.push({ name: name(view.getUint32(r)), offset: view.getInt32(r + 4), type: view.getInt32(r + 8) });
    if (rows.length >= 200) return { address: start + first, rows, fields: new Map(rows.map(r => [r.name, r])) };
  }
  throw new Error('Original WeaponFullDef field table was not found.');
}

export function readWeaponField(memory, variantAddress, definitionAddress, row) {
  const base = row.offset < VARIANT_BYTES ? variantAddress + row.offset : definitionAddress + row.offset - VARIANT_BYTES;
  const b = memory.view(base, 4), v = new DataView(b.buffer, b.byteOffset, 4);
  if (row.type === 0) {
    const p = v.getUint32(0); if (!p) return '';
    const s = memory.view(p, 128), e = s.indexOf(0); return new TextDecoder().decode(s.subarray(0, e < 0 ? 0 : e));
  }
  if (row.type === 6) return b[0] !== 0;
  if (row.type === 8) return v.getFloat32(0);
  return v.getInt32(0);
}

export const COMBAT_FIELDS = Object.freeze(['clipSize', 'startAmmo', 'maxAmmo', 'ammoCountClipRelative', 'sharedAmmoCap', 'damage', 'minDamage', 'playerDamage', 'meleeDamage', 'maxDamageRange', 'minDamageRange',
  'fireTime', 'lastFireTime', 'rechamberTime', 'fireDelay', 'reloadTime', 'reloadEmptyTime', 'reloadAddTime', 'reloadEmptyAddTime', 'reloadStartAddTime', 'reloadAmmoAdd', 'reloadStartAdd',
  'raiseTime', 'dropTime', 'firstRaiseTime', 'quickRaiseTime', 'quickDropTime', 'sprintInTime', 'sprintOutTime', 'adsTransInTime', 'adsTransOutTime', 'adsZoomFov1', 'adsAimPitch',
  'fireType', 'shotCount', 'unlimitedAmmo', 'moveSpeedScale', 'adsMoveSpeedScale', 'explosionRadius', 'explosionInnerDamage', 'explosionOuterDamage', 'projectileSpeed', 'boltAction', 'clipOnly',
  'hipSpreadStandMin', 'adsSpread', 'maxRange', 'meleeTime', 'meleeDelay', 'holdFireTime', 'fuseTime', 'projectileSpeedUp',
  'sprintBobH', 'sprintBobV', 'adsBobFactor', 'swayMaxAngle', 'swayLerpSpeed', 'swayPitchScale', 'swayYawScale', 'swayHorizScale', 'swayVertScale',
  'adsSwayMaxAngle', 'adsSwayLerpSpeed', 'adsSwayPitchScale', 'adsSwayYawScale', 'adsSwayHorizScale', 'adsSwayVertScale',
  // Enums (Wii values: weaponType 0 bullet / 1 grenade / 2 projectile / 7 melee;
  // weaponClass 4 pistol, 5 grenade, 11 melee) and the bullet MOD source.
  'weaponType', 'weaponClass', 'inventoryType', 'offhandClass', 'projExplosionType', 'useAsMelee', 'rifleBullet', 'bRifleBullet', 'meleeChargeRange',
  // Hit-location damage multipliers (G_GetWeaponHitLocationMultiplier).
  ...['None', 'Helmet', 'Head', 'Neck', 'TorsoUpper', 'TorsoLower', 'RightArmUpper', 'RightArmLower', 'RightHand', 'LeftArmUpper', 'LeftArmLower', 'LeftHand', 'RightLegUpper', 'RightLegLower', 'RightFoot', 'LeftLegUpper', 'LeftLegLower', 'LeftFoot', 'Gun'].map(n => 'loc' + n)]);

// Sound alias names (type 0 strings) the player and others hear; the banks
// (asset type 9, native-sound-banks.mjs) resolve them to original files.
export const SOUND_FIELDS = Object.freeze(['fireSoundPlayer', 'fireSound', 'lastShotSoundPlayer', 'emptyFireSoundPlayer', 'pickupSoundPlayer', 'ammoPickupSoundPlayer', 'meleeSwipeSoundPlayer', 'rechamberSoundPlayer', 'reloadSoundPlayer', 'reloadEmptySoundPlayer', 'deploySoundPlayer']);
export function weaponSoundAliases(memory, variantAddress, definitionAddress, table) {
  const out = {};
  for (const name of SOUND_FIELDS) { const row = table.fields.get(name); if (!row || row.type !== 0) continue; const v = readWeaponField(memory, variantAddress, definitionAddress, row); if (v) out[name] = v; }
  return out;
}

// Derived values follow the field semantics: clip-relative ammo counts are
// multiples of clipSize (ammoCountClipRelative), otherwise rounds.
export function weaponCombatStats(memory, variantAddress, definitionAddress, table) {
  const raw = {};
  for (const name of COMBAT_FIELDS) { const row = table.fields.get(name); if (row) raw[name] = readWeaponField(memory, variantAddress, definitionAddress, row); }
  const perClip = raw.ammoCountClipRelative ? raw.clipSize : 1;
  return { ...raw, startRounds: raw.startAmmo * perClip, maxRounds: raw.maxAmmo * perClip, fireTypeName: ['full-auto', 'single-shot', 'burst-2', 'burst-3', 'burst-4'][raw.fireType] ?? `type-${raw.fireType}` };
}

// WeaponDef +780 points at the worldModel XModel* array (FullDef row
// "worldModel", offset 3148); slot 0 is the dropped/box model. Verified for
// ak74u_zm -> t5_weapon_ak74u_world_zm and ray_gun_zm -> weapon_usa_ray_gun_zm.
export function weaponWorldModel(memory, definition) {
  const view = (a, n) => { const b = memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  const array = view(definition + 780, 4).getUint32(0); if (!array) return null;
  const model = view(array, 4).getUint32(0); if (!model) return null;
  const name = view(model, 4).getUint32(0), bytes = memory.view(name, 128), end = bytes.indexOf(0);
  if (end < 1) throw new Error('Invalid native world model name.');
  return new TextDecoder().decode(bytes.subarray(0, end));
}
