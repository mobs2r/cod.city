// Original BG weapon registry. This is not yet the firing/reload state machine.
export const NATIVE_WEAPONS = Object.freeze({ reset: 0x80838894, initializeDefault: 0x80838ba4,
  initializeAmmo: 0x808370a8, register: 0x8083908c, definition: 0x80838820,
  isDefaultAsset: 0x808db178,
  registry: 0x80e16038, variants: 0x80e16048 });
const NAME = 0x93d01000;
export function createNativeWeapons(database) {
  const { memory, call } = database;
  const view = (a, n) => { const b = memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  let initialized = false, failed = false;
  return {
    initialize() {
      if (failed) throw new Error('Dispose the database after interrupted weapon registry initialization.');
      if (initialized) return;
      // 80839E08's exact default name is read by the original code. Require
      // its real asset first so DB_FindXAssetHeader cannot fabricate a default.
      const bytes = memory.view(0x80d60000 - 16928, 128), zero = bytes.indexOf(0);
      if (zero < 0) throw new Error('Native default weapon name is unterminated.');
      const name = new TextDecoder().decode(bytes.subarray(0, zero));
      if (!database.findAsset(24, name)) throw new Error('Original default weapon is missing.');
      failed = true;
      call(NATIVE_WEAPONS.reset);
      call(NATIVE_WEAPONS.initializeDefault);
      call(NATIVE_WEAPONS.initializeAmmo);
      if (view(NATIVE_WEAPONS.variants, 4).getUint32(0) !== database.findAsset(24, name).address) throw new Error('Original BG default registration differs from the asset DB.');
      initialized = true; failed = false;
    },
    register(name) {
      if (failed) throw new Error('Dispose the database after interrupted weapon registration.');
      if (!initialized) throw new Error('Initialize the original weapon registry first.');
      const asset = database.findAsset(24, name);
      if (!asset) throw new Error('Weapon is not present in the native database.');
      const text = new TextEncoder().encode(name + '\0');
      if (text.length > 1024 || name.includes('\0')) throw new Error('Invalid original weapon name.');
      memory.copy(NAME, text);
      // DB body loading alone currently gives assets zone owner 0. The ORIGINAL
      // DB_IsXAssetDefault considers those fallback assets, and BG refuses them.
      // Do not patch that predicate or insert pointers into BG by hand.
      if (call(NATIVE_WEAPONS.isDefaultAsset, [24, NAME])) throw new Error('Original zone ownership is not initialized: the retail engine treats this weapon as a default asset.');
      failed = true;
      const index = call(NATIVE_WEAPONS.register, [NAME]);
      if (!index || index >= 128 || view(NATIVE_WEAPONS.variants + index * 4, 4).getUint32(0) !== asset.address) throw new Error('Native BG weapon registration returned an incorrect variant.');
      const definition = call(NATIVE_WEAPONS.definition, [index]);
      if (!definition || definition !== view(asset.address + 8, 4).getUint32(0)) throw new Error('Original weapon definition lookup failed.');
      failed = false;
      return { name, index, variant: asset.address, definition, originalEntry: NATIVE_WEAPONS.register, gameplayReady: false };
    },
  };
}
