import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readCod3BundleDirectory } from '../web/runtime/cod3-bundle.mjs';
function fixture() {
  const b = new Uint8Array(256), v = new DataView(b.buffer);
  b.set(new TextEncoder().encode('KAPF')); v.setFloat32(4, 2.06, true); v.setUint32(8, 48, true); v.setUint32(12, 1, true);
  v.setUint16(60, 1, true); v.setUint16(62, 1, true); v.setUint32(64, 72, true); v.setUint32(68, 104, true);
  v.setUint32(72, 200, true); v.setUint32(76, 20, true); v.setUint32(80, 20, true);
  v.setUint32(104, 124, true); v.setUint32(112, 20, true); b.set(new TextEncoder().encode('test.gctex'), 124); return b;
}
test('CoD 3 directory reader reports metadata without claiming decoded gameplay', () => {
  const r = readCod3BundleDirectory(fixture()); assert.equal(r.sections[0].files[0].name, 'test.gctex'); assert.equal(r.gameplayReady, false); assert.equal(r.payloadsDecoded, false);
});
test('CoD 3 directory rejects foreign, truncated and out-of-bounds input', () => {
  assert.throws(() => readCod3BundleDirectory(new Uint8Array(5)), /Truncated/);
  const b = fixture(); b[0] = 0; assert.throws(() => readCod3BundleDirectory(b), /KAPF/);
  const c = fixture(); new DataView(c.buffer).setUint32(104, 99999, true); assert.throws(() => readCod3BundleDirectory(c), /outside/);
  const d = fixture(); new DataView(d.buffer).setUint32(76, 99999, true); assert.throws(() => readCod3BundleDirectory(d), /outside/);
});
test('local Saint-Lo bundle exposes its actual world, texture, animation and audio directory', async context => {
  const b = await readFile(new URL('../.runtime/analysis/cod3-campaign/DATA/files/sp/saint_lo/saint_lo.cod', import.meta.url)).catch(() => null);
  if (!b) return context.skip('Local CoD 3 inspection bundle not prepared.');
  const r = readCod3BundleDirectory(b);
  assert.deepEqual(r.sections.map(s => s.name), ['BUILD', 'ANIM', 'AUDIO', 'FLI', 'STRING']);
  assert.equal(r.sections[0].files.length, 117); assert.equal(r.sections[1].files.length, 16);
  assert.equal(r.sections[0].files[0].name, 'saint_lo.gc.ib'); assert.equal(r.gameplayReady, false);
});
