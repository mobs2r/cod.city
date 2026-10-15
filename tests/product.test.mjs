import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PRODUCT } from '../web/product.mjs';
import { SOURCES, MODES } from '../web/model.mjs';
import { buildProductScope } from '../tools/build-product-scope.mjs';

test('cod.city keeps iLL sign-in, no cloud button and a free customization channel', async () => {
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  const visibleHtml = html.replace(/<[^>]*>/g, ' ');
  assert.equal(PRODUCT.name, 'cod.city');
  assert.match(html, /<title>cod.city<\/title>/);
  assert.match(html, /aria-label="cod.city"/);
  assert.doesNotMatch(visibleHtml, /\bWii\b|Wiicomp|Codtendo|Call of Duty/i);
  assert.match(html, /id="mode-list" class="channel-grid"/);
  assert.match(html, /class="wii-pointer"/); // internal style identifier, not branding
  assert.match(html, /Drag a channel to an empty slot/);
  assert.match(html, /ILLICIT<small>CORPORATION/);
  assert.doesNotMatch(html, /home-header|runtime-pill|Mode Select|content-button/);
  assert.match(html, /id="profile-button"/); assert.doesNotMatch(html, /id="cloud-button"|id="cloud-dialog"/);
  assert.match(html, /id="customize-dialog"/);
  assert.match(html, /<span>iLL<\/span><\/button><\/div>/);
  assert.doesNotMatch(html, /id="sd-button"|id="disc-dialog"/);
  assert.match(html, /id="calendar-date"/); assert.match(html, /crt-lines/);
  assert.match(html, /id="enter-city" class="portal-dot" aria-label="Enter cod.city"/);
  assert.match(html, /id="boot-signal"/);
  const splashWords = [...html.matchAll(/<strong class="boot-word[^>]*>(.*?)<\/strong>/g)].map(match => match[1].replace(/<[^>]*>/g, ''));
  assert.deepEqual(splashWords, ['cod', 'city']);
  assert.equal((html.match(/class="boot-letter(?: boot-i)?"/g) ?? []).length, 7);
  assert.match(html, /class="boot-letter boot-i"[^>]*>[\s\S]*id="classified-key" class="boot-i-dot"/);
  assert.match(html, /id="game-shell"[^>]*aria-hidden="true" inert/);
  assert.doesNotMatch(html, /id="enter-game"|ONE CITY\. EVERY ERA\.|CLICK OR PRESS ENTER/);
  const menuCSS = await readFile(new URL('../web/menu-polish.css', import.meta.url), 'utf8');
  assert.match(menuCSS, /#clock \.clock-digit,#clock \.clock-colon\{display:block\}/);
  assert.match(menuCSS, /\.boot-mark \.boot-letter\{[^}]*padding:0;[^}]*font:inherit;[^}]*color:inherit/);
  // Typography is shared by brand.css; font/gloss parity is checked in-browser.
  // Whole-word centering and its gap above the ribbon are checked in-browser,
  // not tied to the former independently positioned word halves.
  assert.match(menuCSS, /\.boot-mark \.boot-letter\{[^}]*background-clip:text/);
  assert.match(menuCSS, /\.boot-mark \.boot-word-right\{[^}]*color:var\(--portal-accent\)/);
  assert.match(menuCSS, /\.boot-i-dot\{[^}]*min-width:20px;min-height:20px/);
  assert.match(html, /class="boot-i-glyph" aria-hidden="true">i<\/span>/);
  assert.doesNotMatch(html, /class="boot-i-stem"/);
  assert.match(menuCSS, /\.boot-signal path\{[^}]*stroke:var\(--portal-accent\)/);
  assert.match(menuCSS, /@keyframes menu-glass-in\{from\{opacity:\.4\}to\{opacity:1\}\}/);
  assert.doesNotMatch(MODES.map(mode => mode.description).join(' '), /\bWii\b|Wiicomp/i);
});

test('scope covers all five campaigns without implying source co-op support or readiness', () => {
  const scope = buildProductScope({ sources: SOURCES.map(s => ({ discId: s.discId, format: 'source', campaignModules: [] })), catalog: {} });
  assert.deepEqual(scope.campaigns.map(c => c.source), SOURCES.map(s => s.discId));
  assert.equal(scope.gameplayReady, false);
  for (const campaign of scope.campaigns) {
    assert.equal(campaign.maxPlayersTarget, 8);
    assert.equal(campaign.gameplayReady, false);
    assert.ok(campaign.pendingGates.includes('checkpoint-save-and-restart'));
    assert.ok(campaign.pendingGates.includes('mission-triggers-and-script-ownership'));
    assert.ok(campaign.pendingGates.includes('eight-player-mission-verification'));
  }
  assert.equal(scope.armory.wonderWeaponsAcrossModes, true);
});

test('map scope deduplicates per source, retains mode coverage and never assumes conversion', () => {
  const catalog = { multiplayerMapPackages: [{ source: 'SC7E52', name: 'mp_shared' }, { source: 'SM8E52', name: 'mp_shared' }], survivalMapPackages: [{ source: 'SM8E52', name: 'mp_shared' }], zombieMapPackages: [{ source: 'SC7E52', name: 'zombie_theater' }] };
  const scope = buildProductScope({ sources: [], catalog });
  assert.equal(scope.maps.length, 3);
  assert.deepEqual(scope.maps.find(m => m.id === 'SM8E52:mp_shared').sourceModes, ['multiplayer', 'survival']);
  assert.ok(scope.maps.every(m => !m.gameplayReady));
  assert.equal(scope.mapCounts.convertedAndPlayable, 0);
  assert.throws(() => buildProductScope({ sources: [], catalog: { zombieMapPackages: [{ source: 'unknown', name: 'fake' }] } }), /Invalid source map/);
});

test('generated scope preserves every indexed source map and every campaign target', async () => {
  const root = new URL('../build/', import.meta.url);
  const [index, generated] = await Promise.all(['content-index.json', 'product-scope.json'].map(async path => JSON.parse(await readFile(new URL(path, root), 'utf8'))));
  assert.deepEqual(generated, buildProductScope(index));
  assert.ok(generated.maps.length > 0);
});
