import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { decodeReferencePNG, referenceIconSVG } from '../tools/signin-icons.mjs';
import { encodePNG } from '../tools/channel-art.mjs';
test('supplied logos retain their exact PNG bytes inside local SVG crops/masks', async () => {
  const root = new URL('../web/assets/signin/', import.meta.url), manifest = JSON.parse(await readFile(new URL('provenance.json', root), 'utf8'));
  assert.equal(manifest.provenance, 'user-supplied-reference');
  assert.deepEqual(manifest.entries.map(e => e.id), ['psn', 'steam', 'windows-live']);
  for (const entry of manifest.entries) {
    const svg = await readFile(new URL(entry.id + '.svg', root), 'utf8');
    const png = Buffer.from(svg.match(/data:image\/png;base64,([^"\s]+)/)[1], 'base64');
    assert.equal(createHash('sha256').update(png).digest('hex'), entry.sourceSha256);
    assert.equal(createHash('sha256').update(svg).digest('hex'), entry.svgSha256);
    assert.ok(svg.includes('viewBox="' + entry.crop.join(' ') + '"'));
    assert.doesNotMatch(svg, /<script|https?:\/\/(?!www.w3.org)|onload=/);
    assert.ok(decodeReferencePNG(png).pixels.length > 0);
    if (entry.id === 'steam') assert.match(svg, /<rect .*rx="65"/);
    if (entry.id === 'windows-live') { assert.match(svg, /<circle /); assert.doesNotMatch(svg, /<path /); }
    if (entry.id === 'psn') { assert.match(svg, /<feMorphology operator="erode"/); assert.match(svg, /<image .*mask="url\(#logo\)"/); }
  }
});
test('PNG reader/mask preserves a dark logo but excludes connected light background', () => {
  const rgba = new Uint8Array(5 * 5 * 4).fill(255); rgba.set([10, 20, 30, 255], (2 * 5 + 2) * 4);
  const png = encodePNG(rgba, 5, 5), decoded = decodeReferencePNG(png);
  assert.deepEqual([...decoded.pixels], [...rgba]);
  const svg = referenceIconSVG(png, { crop: [0, 0, 5, 5] });
  assert.match(svg, /<path d="M2 2h1v1H2Z"/);
  assert.throws(() => referenceIconSVG(png, { crop: [0, 0, 10, 10] }), /crop/);
  assert.throws(() => decodeReferencePNG(png.subarray(0, 60)), /Truncated|Missing/);
});
