import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { findWiiScripts, literalGscCalls, gscFunctions, scriptDependencies } from '../tools/kino-dependencies.mjs';
import { parseT5WiiZone, T5_ASSET_TYPES } from '../tools/analyze-t5-zones.mjs';
import { parseRel } from '../tools/analyze-host-runtime.mjs';
import { findInlineWiiSkeletons } from '../web/runtime/t5-assets.mjs';

test('script analysis ignores comments and string braces without interpreting gameplay', () => {
  const source = '#include maps\\_utility;\nmain(){ /* bogus( "fake" ); } */\ntext="a } { brace"; include_weapon("m1911_zm", false); maps\\_zombiemode::main(); }\n// include_weapon("fake");\nnext(){ return; }';
  assert.deepEqual(gscFunctions(source).map(f => f.name), ['main', 'next']);
  assert.deepEqual(literalGscCalls(source, 'include_weapon').map(c => c.args), [['"m1911_zm"', 'false']]);
  assert.deepEqual(scriptDependencies(source), ['maps/_utility.gsc', 'maps/_zombiemode.gsc']);
  assert.throws(() => gscFunctions('bad(){'), /Unterminated/);
});

test('script extraction validates RawFile length, inline pointers and terminator', () => {
  const name = Buffer.from('maps/test.gsc\0'), source = Buffer.from('main(){return;}');
  const b = Buffer.alloc(12 + name.length + source.length + 1);
  b.writeUInt32BE(0xffffffff); b.writeUInt32BE(source.length, 4); b.writeUInt32BE(0xffffffff, 8);
  name.copy(b, 12); source.copy(b, 12 + name.length);
  const scripts = findWiiScripts(b);
  assert.equal(scripts.length, 1); assert.equal(scripts[0].source, source.toString());
  assert.equal(scripts[0].sha256, createHash('sha256').update(source).digest('hex'));
  const bad = Buffer.from(b); bad[bad.length - 1] = 1;
  assert.equal(findWiiScripts(bad).length, 0);
  bad.writeUInt32BE(0xfffffff, 4); assert.equal(findWiiScripts(bad).length, 0);
});

test('shifted asset enum agrees with the actual retail Wii REL name table', async context => {
  let bytes;
  try { bytes = await readFile(new URL('../.runtime/host/SC7E52/DATA/files/wii_t5zombie_revf_rel.rel', import.meta.url)); }
  catch (e) { if (e.code === 'ENOENT') return context.skip('Local retail REL unavailable.'); throw e; }
  const rel = parseRel(bytes), fixes = rel.imports.find(i => i.moduleId === rel.moduleId).relocations;
  for (const [index, name] of [[27, 'camosettable'], [37, 'rawfile'], [38, 'stringtable'], [39, 'packindex'], [40, 'xGlobals'], [41, 'ddl'], [42, 'glasses']]) {
    const fix = fixes.find(f => f.type === 1 && f.sourceSection === 5 && f.sourceOffset === 121416 + index * 4);
    assert.ok(fix); assert.equal(fix.targetSection, 5);
    const offset = rel.sections[5].fileOffset + fix.addend;
    assert.equal(bytes.toString('ascii', offset, bytes.indexOf(0, offset)), name);
    assert.equal(T5_ASSET_TYPES[index].replaceAll('_', '').toLowerCase(), name.toLowerCase());
  }
});

test('retail Kino weapon and Easter-egg source stays exact and separate from readiness', async context => {
  let compressed;
  try { compressed = await readFile(new URL('../.runtime/host/SC7E52/DATA/files/zombie_theater_temp.ff', import.meta.url)); }
  catch (e) { if (e.code === 'ENOENT') return context.skip('Local retail Kino unavailable.'); throw e; }
  const zone = inflateSync(compressed.subarray(12)), scripts = findWiiScripts(zone);
  assert.equal(parseT5WiiZone(zone).assetTypeCounts.RAWFILE, 27);
  assert.equal(scripts.length, 26); // empty zone marker is not a script
  const theater = scripts.find(s => s.name === 'maps/zombie_theater.gsc');
  const calls = literalGscCalls(theater.source, 'include_weapon');
  assert.equal(calls.length, 53);
  assert.ok(calls.some(c => c.args[0] === '"thundergun_zm"' && c.args[1] === 'true'));
  assert.ok(calls.some(c => c.args[0] === '"m1911_zm"' && c.args[1] === 'false'));
  const ambient = scripts.find(s => s.name === 'maps/zombie_theater_amb.gsc');
  assert.ok(gscFunctions(ambient.source).some(f => f.name === 'meteor_egg'));
  assert.ok(gscFunctions(ambient.source).some(f => f.name === 'projector_song'));
  assert.equal(createHash('sha256').update(zone.subarray(theater.sourceOffset, theater.sourceOffset + theater.bytes)).digest('hex'), theater.sha256);
});

test('Wii skeleton inventory preserves the actual M1911 hierarchy without claiming skinned rendering', async context => {
  let compressed;
  try { compressed = await readFile(new URL('../.runtime/host/SC7E52/DATA/files/common_zombie.ff', import.meta.url)); }
  catch (e) { if (e.code === 'ENOENT') return context.skip('Local retail asset unavailable.'); throw e; }
  const zone = inflateSync(compressed.subarray(12)), skeletons = findInlineWiiSkeletons(zone, parseT5WiiZone(zone).scriptStrings);
  const model = skeletons.find(m => m.name === 't5_weapon_1911_viewmodel_zm');
  assert.equal(model.numBones, 10); assert.equal(model.boneNames[0], 'j_gun');
  assert.equal(model.parentDistances.length, 9); assert.equal(model.bindPose.length, 10);
  assert.equal(model.geometryReady, false);
});
