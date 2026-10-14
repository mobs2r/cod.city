import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import factory from '../.runtime/database-subset-wasm/database-subset.mjs';
import { createNativeDatabase } from '../web/runtime/native-database.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';
import { wiiPakNameHash } from '../web/runtime/wii-animation.mjs';
import { readSoundBanks, decodeSoundEntry, decodeLoadedSound, SOUND_BANK_TYPE } from '../web/runtime/native-sound-banks.mjs';
import { kinoSoundAliases } from '../web/game/kino-sound-events.mjs';

// Kino's original sounds: every alias the game uses (weapon WeaponDef sound
// fields + KINO_SOUND_EVENTS) resolved through the zmb_* banks. Streamed
// variants become hash-locked sound.pak / voice.pak ranges; loaded variants
// stay in the zone (decoded from session memory) and are checked here.
const root = new URL('../', import.meta.url), host = new URL('.runtime/host/SC7E52/DATA/', root);
const hash = b => createHash('sha256').update(b).digest('hex');
export const KINO_SOUND_BANKS = Object.freeze(['zmb_ui.all', 'zmb_ui.english', 'zmb_common.all', 'zmb_common.english', 'zmb_theater.all', 'zmb_theater.english']);
const manifest = JSON.parse(await readFile(new URL('build/native-database-status.json', root), 'utf8'));
const weapons = JSON.parse(await readFile(new URL('build/kino-weapons.json', root), 'utf8')).weapons;
const motions = [];
for (const entry of await readdir(new URL('.runtime/customization/', root), { withFileTypes: true })) {
  if (entry.isFile() && /^(armory-motion-.*|m1911-motion)\.json$/.test(entry.name)) motions.push(JSON.parse(await readFile(new URL(`.runtime/customization/${entry.name}`, root), 'utf8')));
}
const [dol, rel, fst] = await Promise.all(['sys/main.dol', 'files/wii_t5zombie_revf_rel.rel', 'sys/fst.bin'].map(p => readFile(new URL(p, host))));
const db = createNativeDatabase(await factory(), dol, rel, { zoneLifecycle: true });
const sounds = {}, missing = [], skipped = [];
let bankNames = [...KINO_SOUND_BANKS];
try {
  db.installFileTable(fst);
  const loaded = [];
  for (const z of manifest.zones) loaded.push(db.loadOriginalZone(z.file.replace(/\.ff$/, ''), await readFile(new URL('files/' + z.file, host))));
  bankNames = [...new Set([...bankNames, ...loaded.flatMap(z => db.zoneAssets(z, SOUND_BANK_TYPE).map(a => a.name))])];
  const aliases = readSoundBanks(db.memory, bankNames.map(name => ({ name, address: db.findAsset(SOUND_BANK_TYPE, name).address })));
  console.log('Original sound banks:', bankNames.join(', '));
  const paks = {};
  for (const file of ['sound.pak', 'voice.pak']) { const bytes = await readFile(new URL('files/' + file, host)); paks[file] = { bytes, entries: new Map(readWiiPak(bytes).map(e => [e.key, e])) }; }
  for (const alias of kinoSoundAliases(weapons, motions)) {
    const a = aliases.get(alias); if (!a) { missing.push(alias); continue; }
    const variants = [];
    for (const v of a.variants) {
      if (v.type === 'loaded') { const d = decodeLoadedSound(db.memory, v); variants.push({ type: 'loaded', path: v.path, samples: d.pcm.length, rate: d.rate }); continue; }
      const key = wiiPakNameHash(v.pakName);
      for (const [file, pak] of Object.entries(paks)) {
        const e = pak.entries.get(key); if (!e) continue;
        const payload = pak.bytes.subarray(e.offset, e.offset + e.size);
        try { const d = decodeSoundEntry(payload); variants.push({ type: 'streamed', path: v.path, file, key, offset: e.offset, size: e.size, sha256: hash(payload), samples: d.pcm.length, rate: d.rate, channels: d.channels.length, ...(d.layout ? { layout: d.layout } : {}) }); } catch (error) { skipped.push({ alias, path: v.path, reason: error.message }); }
        break;
      }
    }
    if (variants.length) sounds[alias] = { bank: a.bank, variants }; else missing.push(alias);
  }
} finally { db.dispose?.(); }
const report = { status: 'original-kino-sounds-verified', banks: bankNames, sounds, missing, skipped, gameplayReady: false };
await writeFile(new URL('.runtime/database-subset-wasm/sounds-probe.json', root), JSON.stringify(report, null, 2) + '\n');
const v = Object.values(sounds).flatMap(s => s.variants);
console.log(`Kino sounds: ${Object.keys(sounds).length} aliases, ${v.filter(x => x.type === 'streamed').length} streamed + ${v.filter(x => x.type === 'loaded').length} loaded variants; missing ${missing.length}: ${missing.slice(0, 12).join(', ')}; undecoded ${skipped.length}: ${[...new Set(skipped.map(s => s.reason))].join(', ')}`);
