import { createServer } from "node:http";
import { createIllicitStatusLoader } from './runtime/access-status.mjs';
import { createCosmeticProgressionService, createOmertaCoinReader } from './runtime/cosmetic-progression.mjs';
import { loadConfig, assertDeployable, publicConfig } from './runtime/config.mjs';
import { transportFor } from './runtime/transport.mjs';
import { hasGameAccess, hasDeveloperAccess } from './web/access-policy.mjs';
import { localDevelopmentStatus } from './runtime/local-development.mjs';
import { acceptWebSocket } from './runtime/websocket.mjs';
import { createMatchmaking } from './runtime/matchmaking.mjs';
import { createDedicatedService } from './runtime/dedicated/service.mjs';
import { createOmertaIntegration } from './runtime/omerta-integration.mjs';
import { applyXboxLicenses } from './runtime/license-status.mjs';
import { applyDeveloperAccess } from './runtime/developer-access.mjs';
import { createBunnyAssetGateway } from './runtime/bunny-cdn.mjs';
import { createDiscEntitlementCache, applyDiscEntitlement, browserDiscEntitlement, discDeliveryOpen, discBindAllowed, createRateLimit, normalizeDiscEntitlement } from './runtime/disc-entitlement.mjs';
import { deriveDiscIdentity, REQUIRED_DISCS } from './web/disc-identity.mjs';
import { createBackpackPreview } from './runtime/backpack-preview.mjs';
import { createHostedPack } from './runtime/hosted-pack.mjs';
import { createMapThumbnails } from './runtime/map-thumbnails.mjs';
import { runtimeReleaseReady } from './runtime/runtime-release.mjs';
import { packRoute } from './web/runtime/local-pack.mjs';
import { Readable } from 'node:stream';
import { readFileSync, readdirSync } from 'node:fs';
import { t4StreamRouteId } from './web/runtime/native-world-t4.mjs';
import { t4mpZoneId, t4mpStreamId } from './web/runtime/native-t4mp-routes.mjs';
// WaW multiplayer maps served through the T4 MP routes (only verified ones reach a session).
const WAW_MP_MAPS = ['mp_asylum'];
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, relative, isAbsolute } from "node:path";
import { createHash } from 'node:crypto';
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
// Instance settings (port, Illicit API, links) come from the environment; see .env.example.
let config;
try { config = assertDeployable(loadConfig(process.env, process.argv.slice(2))); }
catch (error) { console.error('cod.city cannot start: ' + error.message); process.exit(1); }
const illicitStatus = createIllicitStatusLoader({ origin: config.illicitApiUrl });
// Identity/gameplay callbacks intentionally fail closed until the trusted
// Illicit session and match service are connected. Never trust browser totals.
const cosmeticProgression = createCosmeticProgressionService({ readCoinBalance: createOmertaCoinReader({ apiKey: config.illicitApiKey, origin: config.illicitApiUrl }) });
const omerta = createOmertaIntegration({ origin: config.illicitApiUrl, apiKey: config.codcityApiSecret, apiKeyId: config.codcityApiKeyId, authCookieDomain: config.authCookieDomain });
const discEntitlements = createDiscEntitlementCache({ load: linkId => omerta.discStatus({ verified: true, linkId }) });
const allowDiscRate = createRateLimit();
const BIND_LIMIT = 8, BIND_REVIEW_LIMIT = 4, BIND_WINDOW_MS = 60 * 60 * 1000, UNLINK_LIMIT = 6, UNLINK_WINDOW_MS = 24 * 60 * 60 * 1000;
const DISC_IDEMPOTENCY = /^[A-Za-z0-9_-]{8,128}$/;
const discIdempotencySeen = new Map();
function discIdempotencyKey(request, input) {
  const header = request.headers['idempotency-key'];
  const fromHeader = typeof header === 'string' ? header : '';
  const fromBody = input?.idempotencyKey ?? input?.idempotency_key ?? '';
  if (fromHeader && fromBody && fromHeader !== fromBody) throw Object.assign(Error('Idempotency-Key does not match.'), { statusCode: 400 });
  const value = fromHeader || fromBody || '';
  if (!value) return null;
  if (!DISC_IDEMPOTENCY.test(value)) throw Object.assign(Error('Idempotency-Key is not valid.'), { statusCode: 400 });
  return value;
}
function allowDisc(bucket, limit, windowMs, idem) {
  const seen = idem ? discIdempotencySeen.get(bucket + '\0' + idem) : 0;
  if (seen && Date.now() - seen < windowMs) return true;
  if (!allowDiscRate(bucket, limit, windowMs)) return false;
  if (idem) {
    if (discIdempotencySeen.size > 5000) discIdempotencySeen.delete(discIdempotencySeen.keys().next().value);
    discIdempotencySeen.set(bucket + '\0' + idem, Date.now());
  }
  return true;
}
async function authenticatedAccess(request) {
  const status = await illicitStatus(), account = omerta.fromRequest(request);
  if (!account) return status;
  status.accountVerified = true;
  status.identity = { ...status.identity, status: 'verified', sessionShared: true, account: { name: account.name, avatar: account.avatar } };
  try {
    applyDeveloperAccess(status, account, await omerta.developerAccess(account));
    if (hasDeveloperAccess(status)) return status;
  } catch { /* Unavailable or revoked developer access never becomes a grant. */ }
  let licenses;
  try { licenses = await omerta.licenses(account); }
  catch { licenses = { provider: 'xbox', status: 'service-unavailable', configured: false }; }
  const licensed = applyXboxLicenses(status, account, licenses);
  try { applyDiscEntitlement(licensed, await discEntitlements.get(account.linkId)); } catch { /* A missing disc service never becomes a grant. */ }
  return licensed;
}
const bunnyAssets = createBunnyAssetGateway({ origin: config.assetCdnOrigin, release: config.assetRelease, tokenKey: config.bunnyTokenAuthKey, tokenIp: config.bunnyTokenIp });
const developerPack = createHostedPack({ gateway: bunnyAssets });
const mapThumbnails = createMapThumbnails({ readSource: async descriptor => {
  if (!config.hosted) return readFile(join(root,'.runtime','host',descriptor.disc,'DATA','files',descriptor.file));
  const {response:asset,entry} = await developerPack.read(descriptor.route);
  if (entry.bytes > 16 * 1024 ** 2) { await asset.body?.cancel(); throw Error('Map artwork source is too large.'); }
  const bytes = Buffer.from(await asset.arrayBuffer());
  if (bytes.length !== entry.bytes) throw Error('Map artwork source is incomplete.');
  return bytes;
} });
const backpackPreview = createBackpackPreview({ gateway: bunnyAssets, onError: code => console.warn('[Backpack preview]', code) });
const channelArtFiles = new Map(['kino', 'nuketown', 'underground', 'campaign', 'zombies-reference'].map(id => [id, join(root, '.runtime', 'channel-art', id + '.png')]));
// Railway and other container hosts route traffic to the process through the
// injected PORT and require a non-loopback bind (runtime/config.mjs). Local
// development keeps port 4173 while remaining reachable at localhost.
const { port, host } = config;

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
};

const sliceFiles = new Map([
  ["main-dol", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "sys", "main.dol") }],
  ["kino-fst", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "sys", "fst.bin") }],
  ["boot-zombie", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "code_post_gfx_zombie.ff") }],
  ["database-subset-wasm", { path: join(root, ".runtime", "database-subset-wasm", "database-subset.wasm"), type: "application/wasm" }],
  ["database-subset-module", { path: join(root, ".runtime", "database-subset-wasm", "database-subset.mjs"), type: "text/javascript; charset=utf-8" }],
  ["movement-subset-wasm", { path: join(root, ".runtime", "movement-subset-wasm", "movement-subset.wasm"), type: "application/wasm" }],
  ["movement-subset-module", { path: join(root, ".runtime", "movement-subset-wasm", "movement-subset.mjs"), type: "text/javascript; charset=utf-8" }],
  ["zombies-rel", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "wii_t5zombie_revf_rel.rel") }],
  ["kino-zone", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "zombie_theater.ff") }],
  ["kino-load", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "zombie_theater_load.ff") }],
  ["kino-loose", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "zombie_theater_loose.ff") }],
  ["kino-temp", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "zombie_theater_temp.ff") }],
  ["kino-pak", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "zombie_theater.pak") }],
  ["common-zombie", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "common_zombie.ff") }],
  ["common-zombie-pak", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "common_zombie.pak") }],
  ["common-level-temp-zombie", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "common_level_temp_zombie.ff") }],
  ["highanim", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "highanim.pak") }],
  ["highmip-pak", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "highmip.pak") }],
  ["sound-pak", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "sound.pak") }],
  ["voice-pak", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "voice.pak") }],
  ["nuketown-zone", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "mp_nuked.ff") }],
  ["nuketown-load", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "mp_nuked_load.ff") }],
  ["nuketown-loose", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "mp_nuked_loose.ff") }],
  ["nuketown-pak", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "mp_nuked.pak") }],
  ["kino-recomp-wasm", { path: join(root, ".runtime", "kino-wasm", "kino-recomp.wasm"), type: "application/wasm" }],
  ["kino-recomp-module", { path: join(root, ".runtime", "kino-wasm", "kino-recomp.mjs"), type: "text/javascript; charset=utf-8" }],
  ["kino-subset-wasm", { path: join(root, ".runtime", "kino-subset-wasm", "kino-subset.wasm"), type: "application/wasm" }],
  ["kino-subset-module", { path: join(root, ".runtime", "kino-subset-wasm", "kino-subset.mjs"), type: "text/javascript; charset=utf-8" }],
  ["animation-subset-wasm", { path: join(root, ".runtime", "animation-subset-wasm", "animation-subset.wasm"), type: "application/wasm" }],
  ["animation-subset-module", { path: join(root, ".runtime", "animation-subset-wasm", "animation-subset.mjs"), type: "text/javascript; charset=utf-8" }],
  ["kino-dol", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "sys", "main.dol") }],
  ["nuketown-dol", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "sys", "main.dol") }],
  ["underground-dol", { path: join(root, ".runtime", "host", "SM8E52", "DATA", "sys", "main.dol") }],
  ["multiplayer-rel", { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", "wii_t5mp_revf_rel.rel") }],
  ["survival-rel", { path: join(root, ".runtime", "host", "SM8E52", "DATA", "files", "iw5so_revf_rel.rel") }],
  ["nuketown-subset-wasm", { path: join(root, ".runtime", "nuketown-subset-wasm", "multiplayer-subset.wasm"), type: "application/wasm" }],
  ["nuketown-subset-module", { path: join(root, ".runtime", "nuketown-subset-wasm", "multiplayer-subset.mjs"), type: "text/javascript; charset=utf-8" }],
  ["underground-subset-wasm", { path: join(root, ".runtime", "underground-subset-wasm", "survival-subset.wasm"), type: "application/wasm" }],
  ["underground-subset-module", { path: join(root, ".runtime", "underground-subset-wasm", "survival-subset.mjs"), type: "text/javascript; charset=utf-8" }],
  ["underground-zone", { path: join(root, ".runtime", "host", "SM8E52", "DATA", "files", "mp_underground.ff") }],
  ["underground-load", { path: join(root, ".runtime", "host", "SM8E52", "DATA", "files", "mp_underground_load.ff") }],
  ["underground-survival", { path: join(root, ".runtime", "host", "SM8E52", "DATA", "files", "so_survival_mp_underground.ff") }],
  ["underground-survival-loose", { path: join(root, ".runtime", "host", "SM8E52", "DATA", "files", "so_survival_mp_underground_loose.ff") }],
  ["common-survival", { path: join(root, ".runtime", "host", "SM8E52", "DATA", "files", "common_survival.ff") }],
  ["common-specialops", { path: join(root, ".runtime", "host", "SM8E52", "DATA", "files", "common_specialops.ff") }],
  // Multiplayer native DB (own subset; build/native-mp-status.json) and the
  // shared multiplayer zones. Per-map routes follow below.
  ["database-mp-subset-wasm", { path: join(root, ".runtime", "database-mp-subset-wasm", "database-mp-subset.wasm"), type: "application/wasm" }],
  ["database-mp-subset-module", { path: join(root, ".runtime", "database-mp-subset-wasm", "database-mp-subset.mjs"), type: "text/javascript; charset=utf-8" }],
  ...[["code-post-gfx-mp", "code_post_gfx_mp.ff"], ["common-mp", "common_mp.ff"], ["common-mp-pak", "common_mp.pak"], ["common-level-temp-mp", "common_level_temp_mp.ff"]]
    .map(([id, file]) => [id, { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", file) }]),
  // Black Ops multiplayer rotation (Nuketown's routes are above).
  ...[["firingrange", "mp_firingrange"], ["summit", "mp_mountain"], ["array", "mp_array"], ["launch", "mp_cosmodrome"]].flatMap(([slug, map]) =>
    [["zone", ".ff"], ["load", "_load.ff"], ["loose", "_loose.ff"], ["pak", ".pak"]].map(([kind, suffix]) => [`${slug}-${kind}`, { path: join(root, ".runtime", "host", "SC7E52", "DATA", "files", map + suffix) }])),
  // World at War (RVYE52) native DB subset (build/native-t4-status.json):
  // executables, Makin's zone chain and its loose entity text.
  ["database-t4-subset-wasm", { path: join(root, ".runtime", "database-t4-subset-wasm", "database-t4-subset.wasm"), type: "application/wasm" }],
  ["database-t4-subset-module", { path: join(root, ".runtime", "database-t4-subset-wasm", "database-t4-subset.mjs"), type: "text/javascript; charset=utf-8" }],
  ["waw-dol", { path: join(root, ".runtime", "host", "RVYE52", "DATA", "sys", "main.dol") }],
  ["waw-fst", { path: join(root, ".runtime", "host", "RVYE52", "DATA", "sys", "fst.bin") }],
  ["waw-rel", { path: join(root, ".runtime", "host", "RVYE52", "DATA", "files", "cod5_revf_rel.rel") }],
  ...["code_post_gfx", "common", "common_level_temp", "mak_temp", "mak"].map(name => [`waw-${name.replace(/_/g, "-")}`, { path: join(root, ".runtime", "host", "RVYE52", "DATA", "files", `${name}.ff`) }]),
  ["waw-mak-mapents", { path: join(root, ".runtime", "host", "RVYE52", "DATA", "files", "mak", "mak.mapEnts") }],
  // Makin's loose world stream cells (files/mak/*.sgm), one route each.
  ...(() => { try { return readdirSync(join(root, ".runtime", "host", "RVYE52", "DATA", "files", "mak")).filter(f => f.endsWith(".sgm")).map(f => [t4StreamRouteId("mak", f), { path: join(root, ".runtime", "host", "RVYE52", "DATA", "files", "mak", f) }]); } catch { return []; } })(),
  // World at War multiplayer (cod5mp REL) native DB subset (build/native-t4mp-status.json):
  // its executables, the MP zone chain and each WaW MP map's zone, MapEnts and loose .sgm
  // cells (route ids as tools/verify-native-t4mp.mjs writes them).
  ["database-t4mp-subset-wasm", { path: join(root, ".runtime", "database-t4mp-subset-wasm", "database-t4mp-subset.wasm"), type: "application/wasm" }],
  ["database-t4mp-subset-module", { path: join(root, ".runtime", "database-t4mp-subset-wasm", "database-t4mp-subset.mjs"), type: "text/javascript; charset=utf-8" }],
  ["waw-mp-rel", { path: join(root, ".runtime", "host", "RVYE52", "DATA", "files", "cod5mp_revf_rel.rel") }],
  ...["code_post_gfx_mp", "ui_mp", "common_mp", "common_level_temp_mp", ...WAW_MP_MAPS].map(name => [t4mpZoneId(name), { path: join(root, ".runtime", "host", "RVYE52", "DATA", "files", `${name}.ff`) }]),
  ...WAW_MP_MAPS.flatMap(map => {
    const folder = join(root, ".runtime", "host", "RVYE52", "DATA", "files", map);
    let cells = []; try { cells = readdirSync(folder).filter(f => f.endsWith(".sgm")); } catch {}
    return [[`waw-mp-${map.replace(/_/g, "-")}-mapents`, { path: join(folder, `${map}.mapEnts`) }], ...cells.map(f => [t4mpStreamId(map, f), { path: join(folder, f) }])];
  }),
]);

function safePath(urlPath) {
  const pathname = urlPath.split('?')[0];
  const requested = pathname === "/" ? "/web/index.html" : pathname;
  let decoded;
  try { decoded = decodeURIComponent(requested.split("?")[0]); } catch { return null; }
  const candidate = resolve(root, `.${normalize(decoded)}`);
  const path = relative(root, candidate);
  // Retail executables/archives are available ONLY via explicit slice IDs.
  // A common path prefix is insufficient (sibling folders can share it).
  if (isAbsolute(path) || path === '..' || path.startsWith('..\\') || path.startsWith('../')) return null;
  const first = path.split(/[\\/]/)[0].toLowerCase();
  return ['web', 'build'].includes(first) ? candidate : null;
}

async function unifiedConfiguration() {
  const content = await readFile(join(root, "build", "unified.json"), "utf8");
  return JSON.parse(content);
}

async function sliceConfiguration() {
  return JSON.parse(await readFile(join(root, "build", "kino-slice.json"), "utf8"));
}

async function subsetTrace() {
  return JSON.parse(await readFile(join(root, "build", "kino-subset-trace.json"), "utf8"));
}

async function playableSlices() {
  return JSON.parse(await readFile(join(root, "build", "playable-slices.json"), "utf8"));
}

async function sendSliceFile(request, response, id) {
  const file = sliceFiles.get(id);
  if (!file) {
    json(response, 404, { error: "Unknown slice file" });
    return;
  }
  const info = await stat(file.path);
  const range = request.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0;
  let end = info.size - 1;
  let status = 200;
  if (range) {
    start = range[1] ? Number(range[1]) : start;
    end = range[2] ? Number(range[2]) : end;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end >= info.size) {
      response.writeHead(416, { "Content-Range": `bytes */${info.size}` }).end();
      return;
    }
    status = 206;
  }
  response.writeHead(status, {
    "Content-Type": file.type ?? "application/octet-stream",
    "Content-Length": end - start + 1,
    "Accept-Ranges": "bytes",
    ...(status === 206 ? { "Content-Range": `bytes ${start}-${end}/${info.size}` } : {}),
    "Cache-Control": "private, no-store",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  });
  createReadStream(file.path, { start, end }).pipe(response);
}

// Retail-derived data (zones, PAKs, executables, decoded assets and build
// outputs computed from the discs) is served only to the loopback developer.
// Hosted builds follow bring-your-own-disc: each player's disc is decoded in
// their browser and nothing retail-derived is served to non-loopback clients.
const RETAIL_API = [/^\/api\/slice(\/|$)/, /^\/api\/native-kino$/, /^\/api\/native-mp$/, /^\/api\/native-t4$/, /^\/api\/native-t4mp$/, /^\/api\/customization(\/|$)/, /^\/api\/channel-art(\/|$)/];
const RETAIL_BUILD = /^\/build\/(kino-|ai-|native-|mp-|t4-|t4mp-|t5-|host-|shared-armory|database-|multiplayer-|screenshots\/|channel-art|[^/]+\.bin$)/;
function retailRoute(pathname) { return RETAIL_API.some(r => r.test(pathname)) || RETAIL_BUILD.test(pathname); }
function retailAllowed(request) { return localDevelopmentStatus(request, { bindHost: host }).unlocked; }

// Matchmaking WebSocket (/api/matchmaking): same-origin upgrades only, from a
// loopback host on a loopback bind or a configured public host when hosted.
function sameOriginUpgrade(request) {
  const hostHeader = request.headers.host, origin = request.headers.origin;
  if (typeof hostHeader !== 'string' || typeof origin !== 'string') return false;
  let parsed; try { parsed = new URL(origin); } catch { return false; }
  if (!['http:', 'https:'].includes(parsed.protocol) || (!config.matchService && parsed.host !== hostHeader)) return false;
  if (['127.0.0.1', 'localhost', '::1'].includes(host)) return ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  return config.publicHosts.includes(parsed.hostname) || (config.onionUrl !== null && parsed.origin === config.onionUrl);
}
// Ready multiplayer maps for the lobby rotation (build/multiplayer-maps.json,
// entries with ready: true). None are ready until the MP map loader lands.
// Survival co-op lobbies use the survival rotation (verified stand-in maps).
function readyMultiplayerMaps(playlist = null) {
  try { const data = JSON.parse(readFileSync(join(root, 'build', 'multiplayer-maps.json'), 'utf8')); return ((playlist?.coop === 'survival' ? data.survival : data.maps) ?? []).filter(m => m.ready === true && typeof m.id === 'string' && typeof m.name === 'string'); } catch { return []; }
}
const matchmaking = createMatchmaking({ readyMaps: readyMultiplayerMaps, testFill: client => client.local, chatEmotes: account => omerta.emotes(account) });
const dedicated = createDedicatedService({ root, chatEmotes: account => omerta.emotes(account),
  directory: process.env.CODCITY_STANDINGS_DIRECTORY || null,
  // Incomplete coverage can only be exercised on an explicitly opted-in
  // loopback server. A deployed instance cannot waive competitive acceptance.
  development: ['127.0.0.1', 'localhost', '::1'].includes(host) && process.env.CODCITY_DEDICATED_TEST === '1' });
setInterval(() => matchmaking.tick(), 1000).unref();

function json(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 16 * 1024) throw new Error("Request body is too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function sameSitePost(request) {
  let sameOrigin = false;
  try { const origin = new URL(request.headers.origin); sameOrigin = ['http:', 'https:'].includes(origin.protocol) && origin.host === request.headers.host; } catch {}
  return sameOrigin && /^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '');
}

// Signed Bunny URLs stay on the server. The master-file path is pending a
// legal and business decision; this proxy is the implementation that decision
// still has to accept. COEP require-corp would block a cross-origin redirect.
async function proxySignedAsset(response, signedUrl, contentType) {
  const upstream = await fetch(signedUrl, { redirect: 'error', signal: AbortSignal.timeout(120000) });
  if (!upstream.ok || !upstream.body) { await upstream.body?.cancel().catch(() => {}); json(response, 502, { error: 'Protected asset delivery failed.' }); return; }
  response.writeHead(upstream.status, { 'Content-Type': contentType || upstream.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'Accept-Ranges': 'bytes', ...(upstream.headers.get('content-range') ? { 'Content-Range': upstream.headers.get('content-range') } : {}) });
  const stream = Readable.fromWeb(upstream.body);
  stream.on('error', () => response.destroy());
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}

const server = createServer(async (request, response) => {
  const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
  const transport = transportFor(request, config);
  if (transport.redirect) { response.writeHead(301, { Location: transport.redirect }); response.end(); return; }
  for (const [name, value] of Object.entries(transport.headers)) response.setHeader(name, value);

  if (requestUrl.pathname === "/api/health" && request.method === "GET") {
    json(response, 200, { ok: true, service: config.matchService ? 'cod.city-match' : 'cod.city', stage: config.matchService ? 'match-worker' : 'browser-shell' });
    return;
  }

  if (requestUrl.pathname === '/api/backpack-preview/catalog' || requestUrl.pathname === '/api/backpack-preview/file') {
    response.setHeader('Access-Control-Allow-Origin', '*');
    if (request.method !== 'GET') { json(response, 405, { error: 'Method not allowed' }); return; }
    try {
      if (requestUrl.pathname.endsWith('/catalog')) { json(response, 200, await backpackPreview.catalog()); return; }
      const asset = await backpackPreview.file(requestUrl.searchParams.get('route'));
      response.writeHead(200, { 'Content-Type': asset.type, 'Cache-Control': 'public, max-age=300', 'Cross-Origin-Resource-Policy': 'cross-origin', 'X-Content-Type-Options': 'nosniff', ETag: '"' + asset.hash + '"' }); response.end(asset.body);
    } catch (error) { json(response, error.statusCode || 503, { error: 'Backpack preview unavailable' }); }
    return;
  }

  if (requestUrl.pathname === '/api/competitive' && request.method === 'GET') { json(response, 200, dedicated.status); return; }
  if (requestUrl.pathname === '/api/leaderboards' && request.method === 'GET') {
    const q = requestUrl.searchParams;
    try { json(response, 200, { authority: 'dedicated', rows: await dedicated.standings({ mode: q.get('mode') ?? 'tdm', mapId: q.get('map') ?? 'zombie_theater', partySize: Number(q.get('partySize') ?? 1), limit: Number(q.get('limit') ?? 50) }) }); }
    catch (error) { json(response, /Invalid/.test(error.message) ? 400 : 503, { authority: 'dedicated', error: error.message }); }
    return;
  }
  if (requestUrl.pathname === "/api/instance" && request.method === "GET") {
    json(response, 200, publicConfig(config));
    return;
  }
  if (requestUrl.pathname === '/api/voice-config' && request.method === 'GET') {
    if (!localDevelopmentStatus(request, { bindHost: host }).unlocked && !omerta.fromRequest(request)) { json(response, 401, { error: 'Sign in to enable match voice.' }); return; }
    response.setHeader('Cache-Control', 'no-store');
    json(response, 200, { iceServers: config.voiceIceServers }); return;
  }

  if (['/api/account/signin', '/api/account/onboarding', '/api/account/onboarding/claim', '/api/account/connections', '/api/account/licenses'].includes(requestUrl.pathname)) {
    const path = requestUrl.pathname;
    const account = omerta.fromRequest(request);
    const pending = omerta.pendingFromRequest(request);
    if (request.method !== 'GET') {
      let sameOrigin = false;
      try { const origin = new URL(request.headers.origin); sameOrigin = ['http:', 'https:'].includes(origin.protocol) && origin.host === request.headers.host; } catch {}
      if (!sameOrigin || !/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) { json(response, 403, { error: 'Continue on Cod.City to make account changes.' }); return; }
    }
    try {
      if (path === '/api/account/signin' && request.method === 'POST') {
        const input = await readJson(request), status = await illicitStatus();
        if (!status.providers?.[input.provider]?.signInAvailable) { json(response, 503, { error: 'This provider is unavailable.' }); return; }
        const started = omerta.beginSignIn(input.provider);
        response.setHeader('Set-Cookie', [started.cookie, ...omerta.clearPendingCookies().slice(0, 1)]);
        json(response, 200, { url: started.url }); return;
      }
      if (path === '/api/account/connections') {
        if (!account) { json(response, 401, { error: 'Sign in first.' }); return; }
        if (request.method === 'GET') { json(response, 200, await omerta.connections(account)); return; }
        if (request.method === 'POST') { json(response, 200, await omerta.linkConnection(account, (await readJson(request)).provider)); return; }
      }
      if (path === '/api/account/licenses') {
        if (!account) { json(response, 401, { error: 'Sign in first.' }); return; }
        if (request.method === 'GET') { json(response, 200, await omerta.licenses(account, { includeCatalog: true })); return; }
        if (request.method === 'POST') { json(response, 200, await omerta.connectXboxLicenses(account)); return; }
        if (request.method === 'DELETE') { json(response, 200, await omerta.disconnectXboxLicenses(account)); return; }
      }
      if (path === '/api/account/onboarding/claim' && request.method === 'POST') {
        const claimed = await omerta.claimOnboarding((await readJson(request)).ticket, request);
        response.setHeader('Set-Cookie', omerta.pendingCookies(claimed.session));
        // Only the non-secret profile is returned; the proof stays HttpOnly.
        json(response, 200, { profile: claimed.profile }); return;
      }
      if (path === '/api/account/onboarding') {
        if (request.method === 'DELETE') { response.setHeader('Set-Cookie', omerta.clearPendingCookies()); json(response, 200, { success: true }); return; }
        if (!pending) { json(response, 401, { error: 'Start sign-in on Cod.City.' }); return; }
        if (request.method === 'GET') { json(response, 200, { profile: await omerta.onboardingStatus(pending) }); return; }
        if (request.method === 'POST') {
          const result = await omerta.completeOnboarding(pending, await readJson(request));
          if (result.requiresTwoFactor) { json(response, 200, result); return; }
          response.setHeader('Set-Cookie', [omerta.setCookie(result.account), ...omerta.clearPendingCookies()]);
          json(response, 200, { signedIn: true }); return;
        }
      }
      json(response, 405, { error: 'Method not allowed.' });
    } catch (error) { json(response, error?.statusCode || 502, { error: error?.message || 'Could not complete sign-in. Try again.' }); }
    return;
  }

  if (requestUrl.pathname === '/api/account/redeem' && request.method === 'POST') {
    try {
      const input = await readJson(request), linked = await omerta.redeem(input.ticket);
      response.setHeader('Set-Cookie', omerta.setCookie(linked.account));
      json(response, 200, linked);
    } catch (error) { json(response, error?.statusCode || 502, { error: error?.message || 'Could not connect to Omerta Chat.' }); }
    return;
  }

  if (requestUrl.pathname === '/api/account' && request.method === 'GET') {
    const account = omerta.fromRequest(request);
    if (!account) { json(response, 401, { signedIn: false }); return; }
    try { json(response, 200, { signedIn: true, account, locker: await omerta.locker(account) }); }
    catch (error) { json(response, error?.statusCode || 502, { signedIn: true, account, error: error?.message || 'Omerta locker unavailable.' }); }
    return;
  }

  if (requestUrl.pathname === '/api/account/emotes' && request.method === 'GET') {
    const account = omerta.fromRequest(request);
    if (!account) { json(response, 401, { emotes: [], error: 'Sign in through Omerta Chat to use your emotes.' }); return; }
    try { json(response, 200, { emotes: await omerta.emotes(account) }); }
    catch (error) { json(response, error?.statusCode || 502, { emotes: [], error: 'Your emotes are temporarily unavailable.' }); }
    return;
  }

  if (requestUrl.pathname === '/api/account/pills' && request.method === 'GET') {
    const account = omerta.fromRequest(request);
    if (!account) { json(response, 401, { error: 'Sign in to open your pill collection.' }); return; }
    try { json(response, 200, await omerta.pills(account)); }
    catch (error) { json(response, error?.statusCode || 502, { error: error?.message || 'PiLLS unavailable.' }); }
    return;
  }
  const pillAction = /^\/api\/account\/pills\/(roll|equip|draw|swallow)$/.exec(requestUrl.pathname)?.[1];
  if ((pillAction || ['/api/account/prestige', '/api/account/equip'].includes(requestUrl.pathname)) && request.method === 'POST') {
    // Cookie-authenticated inventory mutations must originate on this site.
    let sameOrigin = false;
    try { const origin = new URL(request.headers.origin); sameOrigin = ['http:', 'https:'].includes(origin.protocol) && origin.host === request.headers.host; } catch {}
    if (!sameOrigin || !/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) { json(response, 403, { error: 'Open your inventory on cod.city to make changes.' }); return; }
    const account = omerta.fromRequest(request);
    if (!account) { json(response, 401, { error: 'Sign in through Omerta Chat first.' }); return; }
    try {
      const input = await readJson(request);
      json(response, 200, pillAction ? await omerta.pills(account, pillAction, input) : requestUrl.pathname.endsWith('/prestige') ? await omerta.prestige(account, input.expected_prestige) : { locker: await omerta.equip(account, input) });
    } catch (error) { json(response, error?.statusCode || 502, { error: error?.message || 'Omerta inventory unavailable.' }); }
    return;
  }

  if (requestUrl.pathname === '/api/account/signout' && request.method === 'POST') {
    response.setHeader('Set-Cookie', omerta.clearCookie());
    json(response, 200, { success: true }); return;
  }

  if (requestUrl.pathname.startsWith('/api/map-thumbnail/')) {
    if (request.method !== 'GET') { json(response,405,{error:'Method not allowed.'}); return; }
    if (!retailAllowed(request) && !hasDeveloperAccess(await authenticatedAccess(request))) { json(response,403,{error:'Map artwork requires authorized asset access.'}); return; }
    try {
      const body = await mapThumbnails.image(decodeURIComponent(requestUrl.pathname.slice('/api/map-thumbnail/'.length)));
      response.writeHead(200,{'Content-Type':'image/png','Cache-Control':'private, max-age=300','Cross-Origin-Resource-Policy':'same-origin'}); response.end(body);
    } catch (error) { json(response,error.statusCode || 404,{error:'Map preview is unavailable.'}); }
    return;
  }
  if (config.hosted && request.method === 'GET' && packRoute(requestUrl.pathname) && omerta.fromRequest(request)) {
    const account = omerta.fromRequest(request);
    const entitlement = await discEntitlements.get(account.linkId);
    const status = discDeliveryOpen(entitlement) ? null : await authenticatedAccess(request);
    if (discDeliveryOpen(entitlement) || hasDeveloperAccess(status)) {
      try {
        // Code-owned verification metadata must track the current decoder,
        // rather than remain frozen inside an older binary asset release.
        if (requestUrl.pathname === '/api/native-t4mp') {
          const manifest=JSON.parse(await readFile(join(root,'build','native-t4mp-status.json'),'utf8'));
          const entries=await Promise.all(['module','wasm'].map(key=>developerPack.entry(manifest.executable[key].route)));
          if(!runtimeReleaseReady(manifest,entries)){json(response,409,{error:'Asylum’s rebuilt runtime is awaiting the protected asset upload. The other games are unaffected.'});return;}
          json(response,200,manifest); return;
        }
        if (requestUrl.pathname === '/build/kino-audio-cues.json') { json(response,200,JSON.parse(await readFile(join(root,'build','kino-audio-cues.json'),'utf8'))); return; }
        const { response: asset, entry } = await developerPack.read(requestUrl.pathname, request.headers.range);
        response.writeHead(asset.status, { 'Content-Type': entry.type, 'Cache-Control': 'private, no-store',
          'Accept-Ranges': 'bytes', 'Cross-Origin-Resource-Policy': 'same-origin',
          ...(asset.headers.get('content-range') ? { 'Content-Range': asset.headers.get('content-range') } : {}) });
        const stream = Readable.fromWeb(asset.body); stream.on('error', () => response.destroy());
        response.on('close', () => stream.destroy()); stream.pipe(response);
      } catch (error) { json(response, error.statusCode || 503, { error: error.message, ...(error.size ? { size: error.size } : {}) }); }
      return;
    }
    json(response, 403, { error: 'Verified discs are required before protected assets are served.' });
    return;
  }
  if (retailRoute(requestUrl.pathname) && !retailAllowed(request)) {
    json(response, 403, { error: 'Retail data is only served to the local developer. Load your own disc in the browser.' });
    return;
  }

  if (requestUrl.pathname === '/api/progression/status') {
    if (request.method !== 'GET') { json(response,405,{error:'Trusted server gameplay required; no client reward mutations'}); return; }
    const account = omerta.fromRequest(request);
    if (account) {
      try {
        const locker = await omerta.locker(account);
        json(response, 200, { schema: 1, previewUnlocked: true, verified: true, accountId: account.linkId,
          progress: { verified: true, account_id: account.linkId, level: locker.progress.level, xp: locker.progress.xp, matches: 0, kills: 0, bestZombieRound: 0 },
          coinBalance: null, economy: 'omerta-inventory', progression: 'verified-server-gameplay' });
      } catch { json(response, 200, { schema: 1, previewUnlocked: true, verified: true, accountId: account.linkId, progress: null, coinBalance: null, economy: 'omerta-inventory', progression: 'temporarily-unavailable' }); }
      return;
    }
    json(response,200,await cosmeticProgression.status(request)); return;
  }

  if (requestUrl.pathname === '/api/access/status') {
    if (request.method !== 'GET') { json(response, 405, { error: 'Method not allowed' }); return; }
    const status = await authenticatedAccess(request);
    json(response, 200, { ...status, localDevelopment: localDevelopmentStatus(request, { bindHost: host }) });
    return;
  }
  if (requestUrl.pathname === '/api/playable-pack/status' && request.method === 'GET') {
    json(response, 200, { configured: bunnyAssets.configured, release: bunnyAssets.release, enforcement: 'verified-entitlement-required' }); return;
  }
  if (requestUrl.pathname === '/api/playable-pack/manifest' && request.method === 'GET') {
    if (!bunnyAssets.configured) { json(response, 503, { error: 'Playable-pack delivery is not configured.' }); return; }
    const status = await authenticatedAccess(request);
    // A product entitlement is not distribution permission for hosted assets.
    // Disc verification is what sets assetDeliveryPermission and automaticHostedAssets.
    const hosted = status.assetDeliveryPermission === 'established' && status.automaticHostedAssets === true;
    if (!hasGameAccess(status) || (!hasDeveloperAccess(status) && !hosted)) {
      json(response, 403, { error: 'Verified title entitlements and asset delivery permission are required before protected playable-pack delivery.' }); return;
    }
    // Production never redirects the browser at Bunny. Loopback developer
    // sessions still 302 so a local COEP page can be tested with Pull Zone headers.
    if (hosted || config.hosted) {
      try { await proxySignedAsset(response, bunnyAssets.manifest(), 'application/json'); }
      catch { if (!response.headersSent) json(response, 502, { error: 'Protected asset delivery failed.' }); }
      return;
    }
    response.writeHead(302, { Location: bunnyAssets.manifest(), 'Cache-Control': 'no-store' }); response.end(); return;
  }
  if (requestUrl.pathname === '/api/discs' || requestUrl.pathname === '/api/discs/bind' || requestUrl.pathname === '/api/discs/unlink') {
    const account = omerta.fromRequest(request);
    if (!account) { json(response, 401, { error: 'Sign in through Omerta Chat first.' }); return; }
    try {
      if (requestUrl.pathname === '/api/discs' && request.method === 'GET') {
        const entitlement = browserDiscEntitlement(await discEntitlements.get(account.linkId));
        json(response, 200, { ...entitlement, required: REQUIRED_DISCS.map(disc => ({ discCode: disc.discCode, titleId: disc.titleId, title: disc.title })) });
        return;
      }
      if (request.method !== 'POST' || !sameSitePost(request)) { json(response, 403, { error: 'Continue on Cod.City to change disc bindings.' }); return; }
      const input = await readJson(request);
      const idem = discIdempotencyKey(request, input);
      if (requestUrl.pathname !== '/api/discs/unlink' && !allowDisc(account.linkId + ':bind-attempt', 20, BIND_WINDOW_MS, idem)) { json(response, 429, { error: 'Disc verification limit reached. Try again later.' }); return; }
      if (requestUrl.pathname === '/api/discs/unlink') {
        if (!/^[0-9a-f]{64}$/.test(input.internalId || '')) { json(response, 400, { error: 'Unknown disc.' }); return; }
        if (!allowDisc(account.linkId + ':unlink', UNLINK_LIMIT, UNLINK_WINDOW_MS, idem)) { json(response, 429, { error: 'Unlink limit reached. Try again tomorrow.' }); return; }
        await omerta.unlinkDisc(account, input.internalId, idem);
        discEntitlements.invalidate(account.linkId);
        json(response, 200, { unlinked: true, internalId: input.internalId });
        return;
      }
      const identity = await deriveDiscIdentity(input);
      const standing = normalizeDiscEntitlement(await omerta.discStatus(account));
      if (standing.standing === 'banned') discEntitlements.invalidate(account.linkId);
      const gate = discBindAllowed(standing);
      if (!gate.ok) { json(response, gate.statusCode, { error: gate.error }); return; }
      if (!allowDisc(account.linkId + ':bind', gate.review ? BIND_REVIEW_LIMIT : BIND_LIMIT, BIND_WINDOW_MS, idem)) { json(response, 429, { error: 'Disc verification limit reached. Try again later.' }); return; }
      await omerta.bindDisc(account, identity, idem);
      discEntitlements.invalidate(account.linkId);
      const entitlement = browserDiscEntitlement(await discEntitlements.get(account.linkId));
      json(response, 200, { bound: true, internalId: identity.internalId, discCode: identity.discCode, titleId: identity.titleId, complete: entitlement.complete === true });
    } catch (error) { json(response, error?.statusCode || 400, { error: error?.message || 'Disc verification failed.' }); }
    return;
  }
  if (requestUrl.pathname === '/api/match/ticket') {
    if (request.method !== 'POST') { json(response, 405, { error: 'Method not allowed' }); return; }
    if (!config.matchServerUrl || config.matchService) { json(response, 404, { error: 'Separate matchmaking is not configured.' }); return; }
    const account = omerta.fromRequest(request);
    if (!account) { json(response, 401, { error: 'Sign in through Omerta Chat first.' }); return; }
    json(response, 200, { ticket: omerta.matchTicket(account), expiresIn: 60 }); return;
  }

  if (requestUrl.pathname === '/api/matches/complete' && request.method === 'POST') {
    const account = omerta.fromRequest(request);
    if (!account) { json(response, 401, { error: 'Sign in through Omerta Chat first.' }); return; }
    try {
      const input = await readJson(request), match = matchmaking.verifiedResult(account, input.match_id, input.result);
      if (!match) { json(response, 409, { error: 'Only a completed authenticated online match can award persistent drops.' }); return; }
      json(response, 200, await omerta.reportMatch(account, match));
    } catch (error) { json(response, error?.statusCode || 502, { error: error?.message || 'Could not record the match.' }); }
    return;
  }
  if (requestUrl.pathname === '/api/customization/catalog' || requestUrl.pathname.startsWith('/api/customization/files/')) {
    if (request.method !== 'GET') { json(response,405,{error:'Method not allowed'}); return; }
    try {
      const catalog = JSON.parse(await readFile(join(root,'.runtime','customization','catalog.json'),'utf8'));
      if (requestUrl.pathname === '/api/customization/catalog') { json(response,200,catalog); return; }
      const id = requestUrl.pathname.slice('/api/customization/files/'.length);
      if (!/^[a-z0-9_-]{1,140}$/i.test(id)) { json(response,404,{error:'Unknown customization asset'}); return; }
      const image = catalog.images.find(i=>i.id === id), weapon = catalog.weapons.find(w=>w.route === requestUrl.pathname), atlas = catalog.weapons.find(w=>w.textureRoute === requestUrl.pathname);
      const player = (catalog.players??[]).find(p=>p.route===requestUrl.pathname);
      const surfaceAtlas = [...catalog.weapons,...(catalog.players??[])].flatMap(w=>w.textures??[]).find(t=>t.route===requestUrl.pathname);
      const paintMask = catalog.weapons.flatMap(w=>w.skinBindings??[]).find(b=>b.maskRoute===requestUrl.pathname);
      const motions = catalog.weapons.flatMap(w => [w.motion, w.handMotion].filter(Boolean));
      const motion = motions.find(m=>m.route === requestUrl.pathname), motionData = motions.find(m=>m.dataRoute === requestUrl.pathname);
      if (!image && !weapon && !player && !atlas && !surfaceAtlas && !paintMask && !motion && !motionData) { json(response,404,{error:'Unknown customization asset'}); return; }
      const body = await readFile(join(root,'.runtime','customization',id+(weapon || player || motion ? '.json' : motionData ? '.bin' : '.png')));
      if (createHash('sha256').update(body).digest('hex') !== (image?.sha256 ?? weapon?.sha256 ?? player?.sha256 ?? atlas?.textureSha256 ?? surfaceAtlas?.sha256 ?? paintMask?.maskSha256 ?? motion?.sha256 ?? motionData?.dataSha256)) throw Error('Stale customization asset');
      response.writeHead(200,{'Content-Type':weapon || player || motion ? 'application/json' : motionData ? 'application/octet-stream' : 'image/png','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'});response.end(body);
    } catch { json(response,404,{error:'Local customization assets unavailable; rebuild the local asset bundle'}); }
    return;
  }
  if (requestUrl.pathname === '/api/channel-art') {
    if (request.method !== 'GET') { json(response, 405, { error: 'Method not allowed' }); return; }
    const available = [];
    for (const [id, path] of channelArtFiles) if (await stat(path).then(info => info.isFile()).catch(() => false)) available.push(id);
    json(response, 200, { available, provenance: '/build/channel-art.json', gameplayReady: false });
    return;
  }
  if (requestUrl.pathname.startsWith('/api/channel-art/')) {
    if (request.method !== 'GET') { json(response, 405, { error: 'Method not allowed' }); return; }
    const path = channelArtFiles.get(requestUrl.pathname.slice('/api/channel-art/'.length));
    if (!path) { json(response, 404, { error: 'Unknown channel artwork' }); return; }
    try {
      const body = await readFile(path);
      response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' }); response.end(body);
    } catch { json(response, 404, { error: 'Local channel artwork not built' }); }
    return;
  }

  if (requestUrl.pathname === "/api/native-kino" && request.method === "GET") {
    try {
      const manifest = JSON.parse(await readFile(join(root, 'build', 'native-database-status.json'), 'utf8'));
      for (const source of manifest.sources) {
        const bytes = await readFile(join(root, source.file));
        if (createHash('sha256').update(bytes).digest('hex') !== source.sha256) throw new Error('Native Kino verification is stale. Run node tools/verify-native-database.mjs.');
      }
      json(response, 200, manifest);
    }
    catch (error) { json(response, error?.code === 'ENOENT' ? 404 : 500, { error: 'Native Kino component manifest unavailable' }); }
    return;
  }

  // Multiplayer native DB manifest (build/native-mp-status.json), refused when
  // any hashed source has drifted since tools/verify-native-mp.mjs ran.
  if (requestUrl.pathname === "/api/native-mp" && request.method === "GET") {
    try {
      const manifest = JSON.parse(await readFile(join(root, 'build', 'native-mp-status.json'), 'utf8'));
      for (const [file, sha256] of Object.entries(manifest.sources ?? {})) {
        const bytes = await readFile(join(root, file));
        if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Native multiplayer verification is stale. Run node tools/verify-native-mp.mjs.');
      }
      json(response, 200, manifest);
    }
    catch (error) { json(response, error?.code === 'ENOENT' ? 404 : 500, { error: 'Native multiplayer manifest unavailable' }); }
    return;
  }

  // World at War native DB manifest (build/native-t4-status.json), refused
  // when any hashed source drifted since tools/verify-native-t4.mjs ran.
  if (requestUrl.pathname === "/api/native-t4" && request.method === "GET") {
    try {
      const manifest = JSON.parse(await readFile(join(root, 'build', 'native-t4-status.json'), 'utf8'));
      for (const [file, sha256] of Object.entries(manifest.sources ?? {})) {
        const bytes = await readFile(join(root, file));
        if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Native World at War verification is stale. Run node tools/verify-native-t4.mjs.');
      }
      json(response, 200, manifest);
    }
    catch (error) { json(response, error?.code === 'ENOENT' ? 404 : 500, { error: 'Native World at War manifest unavailable' }); }
    return;
  }

  // World at War multiplayer native DB manifest (build/native-t4mp-status.json), refused
  // when any hashed source drifted since tools/verify-native-t4mp.mjs ran.
  if (requestUrl.pathname === "/api/native-t4mp" && request.method === "GET") {
    try {
      const manifest = JSON.parse(await readFile(join(root, 'build', 'native-t4mp-status.json'), 'utf8'));
      for (const [file, sha256] of Object.entries(manifest.sources ?? {})) {
        const bytes = await readFile(join(root, file));
        if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Native World at War multiplayer verification is stale. Run node tools/verify-native-t4mp.mjs.');
      }
      json(response, 200, manifest);
    }
    catch (error) { json(response, error?.code === 'ENOENT' ? 404 : 500, { error: 'Native World at War multiplayer manifest unavailable' }); }
    return;
  }

  if (requestUrl.pathname === "/api/runtime" && request.method === "GET") {
    try {
      const unified = await unifiedConfiguration();
      const modes = Object.fromEntries(["multiplayer", "zombies", "survival", "coop"].map((id) => [id, {
        ready: unified.unifiedBuildReady === true,
        integrated: unified.unifiedBuildReady === true,
      }]));
      json(response, 200, {
        schemaVersion: unified.schemaVersion,
        adapter: "UNIFIED HOST CORE",
        nativeReady: unified.unifiedBuildReady === true,
        hostReady: unified.hostExtracted === true,
        contentIndexReady: unified.contentIndexReady === true,
        browserReady: unified.browserRuntimeReady === true,
        stage: unified.stage,
        mapPackages: unified.mapPackages,
        playerLimits: unified.playerLimits,
        armory: unified.armory,
        nativePatch: unified.nativePatch,
        modes,
      });
    } catch {
      json(response, 200, { adapter: "Not configured", nativeReady: false, browserReady: false, modes: {} });
    }
    return;
  }

  if (requestUrl.pathname === "/api/slice" && request.method === "GET") {
    try {
      json(response, 200, await sliceConfiguration());
    } catch (error) {
      json(response, error?.code === "ENOENT" ? 404 : 500, { error: error?.message || "Slice manifest unavailable" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/slice/trace" && request.method === "GET") {
    try {
      json(response, 200, await subsetTrace());
    } catch (error) {
      json(response, error?.code === "ENOENT" ? 404 : 500, { error: error?.message || "Subset trace unavailable" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/playable-slices" && request.method === "GET") {
    try {
      json(response, 200, await playableSlices());
    } catch (error) {
      json(response, error?.code === "ENOENT" ? 404 : 500, { error: error?.message || "Playable slice manifest unavailable" });
    }
    return;
  }

  if (requestUrl.pathname.startsWith("/api/slice/files/") && request.method === "GET") {
    try {
      await sendSliceFile(request, response, requestUrl.pathname.slice("/api/slice/files/".length));
    } catch (error) {
      json(response, error?.code === "ENOENT" ? 404 : 500, { error: error?.message || "Slice file unavailable" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/launch" && request.method === "POST") {
    try {
      const input = await readJson(request);
      if (!new Set(["multiplayer", "zombies", "survival", "coop"]).has(input.mode)) {
        json(response, 400, { error: "Unknown mode" });
        return;
      }
      // Never accept a browser-supplied ownership flag.
      if (!hasGameAccess(await authenticatedAccess(request))) {
        json(response, 403, { error: 'Verified title entitlements required', requiredTitles: ['cod3', 'cod4', 'waw', 'black-ops', 'mw3'] });
        return;
      }
      const unified = await unifiedConfiguration();
      if (!unified.unifiedBuildReady) {
        json(response, 409, { error: "The single unified build is not assembled yet. Separate retail executables will not be launched as a substitute." });
        return;
      }
      json(response, 501, { error: "Unified runtime launch packaging is not implemented" });
    } catch (error) {
      json(response, 500, { error: error?.message || "Runtime launch failed" });
    }
    return;
  }

  const path = safePath(request.url ?? "/");
  if (!path) {
    response.writeHead(403).end("Forbidden");
    return;
  }

  try {
    const info = await stat(path);
    const finalPath = info.isDirectory() ? join(path, "index.html") : path;
    let body = await readFile(finalPath);
    // The shell's footer links follow this instance's ILLICIT_SITE_URL and OMERTA_URL.
    if (finalPath === join(root, 'web', 'index.html')) body = body.toString('utf8').replaceAll('https://illicit.page/', config.illicitSiteUrl + '/').replaceAll('https://omerta.chat/', config.omertaUrl + '/');
    response.writeHead(200, {
      "Content-Type": mime[extname(finalPath)] ?? "application/octet-stream",
      ...(finalPath === join(root, 'web', 'local-assets-worker.mjs') ? { 'Service-Worker-Allowed': '/' } : {}),
      "Cache-Control": "no-store",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    });
    response.end(body);
  } catch (error) {
    response.writeHead(error?.code === "ENOENT" ? 404 : 500, {
      "Content-Type": "text/plain; charset=utf-8",
    });
    response.end(error?.code === "ENOENT" ? "Not found" : "Server error");
  }
});

server.on('upgrade', (request, socket) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (url.pathname !== '/api/matchmaking' || !sameOriginUpgrade(request)) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
  const local = !config.matchService && localDevelopmentStatus(request, { bindHost: host }).unlocked;
  let account = config.matchService ? null : omerta.fromRequest(request), authTimer = null;
  const conn = acceptWebSocket(request, socket, { maxMessageBytes: 4096, maxMessagesPerSecond: 240,
    onMessage: (message, c) => {
      if (config.matchService && !account) { if (message.type !== 'authenticate' || !(account = omerta.openMatchTicket(message.ticket))) { c.close(4401); return; } clearTimeout(authTimer); authTimer = null; matchmaking.connect(c, { local: false, account }); return; }
      if (!dedicated.message(c, message, account)) matchmaking.message(c, message);
    },
    onClose: c => { clearTimeout(authTimer); dedicated.disconnect(c); matchmaking.disconnect(c); } });
  if (!conn) return;
  if (config.matchService) { authTimer = setTimeout(() => conn.close(4401), 5000); return; }
  // Online play needs a verified Illicit identity; until the trusted session
  // exchange exists, non-loopback clients are told to sign in and closed.
  if (!local && !account) { conn.send({ type: 'state', phase: 'idle', playlist: null, players: [], need: 0, max: 0, elapsed: 0, countdown: null, map: null, note: 'Launch from Omerta Chat to play online.', test: false, signInRequired: true }); conn.close(4401); return; }
  matchmaking.connect(conn, { local, account });
});

let stopping = false;
async function shutdown() {
  if (stopping) return; stopping = true;
  server.close();
  // Give the dedicated journal time to flush and release its single-writer
  // lock before a deployment restart. Forced termination still fails closed.
  try { await dedicated.close(); process.exit(0); }
  catch { console.error('Dedicated shutdown failed; inspect the private standings volume before restarting.'); process.exit(1); }
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

server.listen(port, host, () => {
  const displayHost = host === "0.0.0.0" ? "localhost" : host;
  console.log(`cod.city server: http://${displayHost}:${server.address().port}/`);
  if (omerta.configured && !config.matchService) {
    const beat = () => omerta.heartbeat({ state: 'online', players_online: matchmaking.stats.clients, version: '0.7.0' }).catch(error => console.warn('Omerta heartbeat failed:', error.message));
    beat(); setInterval(beat, 60000).unref();
  }
});
