import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { parseT5WiiZone } from './analyze-t5-zones.mjs';
import { findWiiScripts, gscFunctions, literalGscCalls, scriptDependencies } from './kino-dependencies.mjs';
import { findT5WeaponVariantDefs } from './analyze-host-weapon-structs.mjs';
import { findInlineWiiAnimations, resolveWiiAnimationStream } from '../web/runtime/wii-animation.mjs';
import { findInlineWiiSkeletons } from '../web/runtime/t5-assets.mjs';
import { readWiiPak } from '../web/runtime/wii-stream-model.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const output = join(root, '.runtime', 'kino-dependencies');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const host = join(root, '.runtime', 'host', 'SC7E52', 'DATA', 'files');
const sources = [], scripts = [], weapons = [], animations = [], skeletons = [];
const pak = await readFile(join(host, 'highanim.pak')), entries = readWiiPak(pak);
await mkdir(output, { recursive: true });
for (const file of ['common_level_temp_zombie.ff', 'zombie_theater_temp.ff', 'common_zombie.ff', 'zombie_theater.ff']) {
  const compressed = await readFile(join(host, file)), zone = inflateSync(compressed.subarray(12));
  const directory = parseT5WiiZone(zone, file), foundScripts = findWiiScripts(zone);
  for (const record of foundScripts) {
    const path = join(output, 'scripts', file, record.name);
    await mkdir(dirname(path), { recursive: true });
    // Exact original source bytes, never rewritten or included in tracked source.
    await writeFile(path, zone.subarray(record.sourceOffset, record.sourceOffset + record.bytes));
    let functions = [], analysisError = null;
    try { functions = gscFunctions(record.source); } catch (e) { analysisError = e.message; }
    // Preserve malformed/unused retail source too; never silently repair it.
    scripts.push({ ...record, file, functions, analysisError, dependencies: scriptDependencies(record.source, record.name.endsWith('.csc') ? '.csc' : '.gsc') });
  }
  const variants = findT5WeaponVariantDefs(zone);
  weapons.push(...variants.map(w => ({ file, ...w })));
  const foundAnimations = findInlineWiiAnimations(zone, directory.scriptStrings);
  for (const animation of foundAnimations) {
    let stream;
    try {
      const resolved = resolveWiiAnimationStream(pak, entries, animation);
      stream = { status: 'exact-name-hash-bound', entry: resolved.entry, payloadSha256: hash(resolved.payload), consumedBytes: resolved.layout.consumedBytes, boneOrder: resolved.boneOrder, boneNames: resolved.boneNames };
    } catch (e) { stream = { status: 'unresolved', reason: e.message }; }
    animations.push({ file, ...animation, stream });
  }
  const foundSkeletons = findInlineWiiSkeletons(zone, directory.scriptStrings);
  skeletons.push(...foundSkeletons.map(s => ({ file, ...s })));
  sources.push({ file, sha256: hash(compressed), zoneSha256: hash(zone), counts: directory.assetTypeCounts, scriptsExtracted: foundScripts.length, weaponHeadersDecoded: variants.length, animationHeadersDecoded: foundAnimations.length, modelSkeletonsDecoded: foundSkeletons.length });
}
const byName = new Map(scripts.map(s => [s.name.toLowerCase(), s]));
const theater = byName.get('maps/zombie_theater.gsc'), weaponScript = byName.get('maps/_zombiemode_weapons.gsc');
if (!theater || !weaponScript) throw new Error('Required retail Kino weapon scripts are absent.');
const body = (s, name) => { const f = s.functions.find(f => f.name === name); if (!f) throw new Error(`Missing function ${name}.`); return s.source.slice(f.offset, f.end); };
const unquote = s => /^"[^"\\]*"$/.test(s ?? '') ? s.slice(1, -1) : null;
const definitions = new Map(literalGscCalls(body(weaponScript, 'init_weapons'), 'add_zombie_weapon').map(c => [unquote(c.args[0]), c]));
const included = literalGscCalls(body(theater, 'include_weapons'), 'include_weapon');
const limits = new Map(literalGscCalls(theater.source, 'add_limited_weapon').map(c => [unquote(c.args[0]), Number(c.args[1])]));
const roster = included.map(c => {
  const name = unquote(c.args[0]), d = definitions.get(name);
  const variants = weapons.filter(w => w.internalName === name);
  return {
    name, inBox: c.args[1] === undefined || c.args[1] === 'true', collector: c.args[2] === 'true',
    inclusion: { file: theater.file, script: theater.name, function: 'include_weapons', offset: theater.functions.find(f => f.name === 'include_weapons').offset + c.offset },
    upgradedName: d ? unquote(d.args[1]) : null, scriptDefaultCost: d ? Number(d.args[3]) : null,
    costTable: 'mp/zombiemode.csv', effectiveCostReady: false, wallEntityBindingReady: false,
    limitedCopies: limits.get(name) ?? null,
    variants, weaponDefAndModelLinksReady: false,
  };
});
const reachable = new Set(), missing = new Set();
const visit = name => {
  if (reachable.has(name)) return;
  const record = byName.get(name); if (!record) { missing.add(name); return; }
  reachable.add(name); record.dependencies.forEach(visit);
};
visit('maps/zombie_theater.gsc');
const characterScripts = scripts.filter(s => s.name.startsWith('character/')).map(s => ({
  file: s.file, script: s.name, models: [...new Set(literalGscCalls(s.source, 'precacheModel').map(c => unquote(c.args[0])))].map(name => ({ name, skeletons: skeletons.filter(m => m.name === name), gameplayAssignmentReady: false })),
}));
const report = {
  schemaVersion: 1, generatedAt: new Date().toISOString(), status: 'retail-dependencies-not-playable', gameplayReady: false,
  sources, animationPak: { file: 'highanim.pak', sha256: hash(pak), entries: entries.length },
  scripts: scripts.map(({ source, ...s }) => s), dependencyGraph: { root: 'maps/zombie_theater.gsc', reachable: [...reachable].sort(), missing: [...missing].sort(), vmExecutionReady: false },
  weapons: roster, animations, skeletons, characterScripts,
  easterEggScripts: ['maps/zombie_theater_amb.gsc', 'maps/zombie_theater_movie_screen.gsc', 'maps/zombie_theater_teleporter.gsc'].map(name => ({ name, sha256: byName.get(name)?.sha256, functions: byName.get(name)?.functions.map(f => f.name), executionReady: false })),
  totals: { scripts: scripts.length, includedWeaponNames: roster.length, boxIncludedWeaponNames: roster.filter(w => w.inBox).length, includedWeaponHeadersPresent: roster.filter(w => w.variants.length).length, animationHeaders: animations.length, animationStreamsBound: animations.filter(a => a.stream.status === 'exact-name-hash-bound').length, m1911AnimationStreamsBound: animations.filter(a => a.name.startsWith('viewmodel_colt1911') && a.stream.status === 'exact-name-hash-bound').length, skeletons: skeletons.length },
  pending: ['Retail VM/compiler and native builtins', 'WeaponDef to viewmodel/worldmodel/animation links', 'StringTable aliases and effective buy prices', 'Map entity/trigger bindings and collision', 'Native animation graph, DObj hands attachment and skinned GX geometry', 'Full native weapon/Pmove/server game loop', 'Original material/cell-remap world rendering'],
};
await writeFile(join(output, 'manifest.json'), JSON.stringify(report, null, 2) + '\n');
// Tracked status contains counts/hashes, not original scripts or retail assets.
await writeFile(join(root, 'build', 'kino-dependencies-status.json'), JSON.stringify({ schemaVersion: report.schemaVersion, generatedAt: report.generatedAt, status: report.status, gameplayReady: false, totals: report.totals, sources, dependencyGraph: report.dependencyGraph, pending: report.pending }, null, 2) + '\n');
console.log(JSON.stringify(report.totals, null, 2));
console.log(`Native VM still pending; ${reachable.size} reachable script files, ${missing.size} unresolved script dependencies.`);
