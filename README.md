# cod.city

DiRECTOR now has a local two-client RTS/FPS campaign: overhead deployment,
ten escalating rounds, powered sector defenses, purchasable perks and opt-in
wall PA. It remains locked by default. See [DiRECTOR.md](DiRECTOR.md) for controls,
asset preparation, host configuration and the current implementation boundaries.

## Local development location

The active Windows checkout for this instance is `D:/cod-city-repo`. Prepared
game data is kept in `D:/cod-city/.runtime` (linked into the checkout); the older
C:/OneDrive workspace is a recovery copy. Keep new work and build output on D:.
Run `./Start-Local.ps1`, or `node server.mjs --port 4173` from this checkout.
The live code deploys from this repository's `main` branch. Do not run the old
disc-extraction launchers just to open a preview. Other hosts can choose their
own working directory.

The name is now **cod.city**. The dark/green home screen has animated, labelled
channels, saved draggable slots, a hand cursor, optional CRT scanlines, and a
seven-segment clock with seconds and the date. The top header/status copy is
gone. Source-format/provenance references remain in technical tooling.

Game channels require a server-verified, unexpired all-five-title access grant
(`cod3`, `cod4`, `waw`, `black-ops`, `mw3`). Locked channels open iLL sign-in,
not an asset browser or constructor test. CUSTOMiZE is free. All tile titles
use lowercase `i`: MULTiPLAYER / ZOMBiES / SURViVAL / CAMPAiGN / CUSTOMiZE.
The iLL button opens only three retro-styled sign-in badges while unverified;
after verification it can open the local level/XP and five custom classes.
Classes are included in Multiplayer/Campaign setup snapshots and excluded from
Zombies/Survival. Campaign mission rules must still decide applicability.
The cloud button has been removed. iLL uses Illicit's public provider configuration at
`https://illicit.up.railway.app/api/auth/config`. As checked on 2026-10-03,
Steam identity sign-in is enabled and Xbox/Microsoft is not configured. The
Steam badge opens the existing Illicit Steam flow in a separate tab, not a new OAuth
implementation. The local preview does not share the resulting session.
`/api/access/status` sanitizes/caches public availability without forwarding
cookies or exposing credentials. Identity availability does not grant content
entitlement: `accountVerified` and `automaticHostedAssets` remain false.
Xbox and PSN icons remain disabled unless their exact, allowlisted Illicit
handoffs are enabled by public configuration. The fuller retro sign-in buttons
have been restored. Windows and the blue PSN globe now use original transparent
PNG downloads, without editing (`tools/fetch-signin-logos.mjs`, sources/hashes
in `web/assets/signin/downloads.json`). Their source sites do not establish
production brand-asset approval. Steam retains the user's silver tile in an SVG
mask; no matching transparent silver download was verified. The Windows logo
represents the contemporary Xbox/Microsoft handoff, not a resurrected GFWL login.
`/api/launch` denies client-supplied ownership flags and grants with HTTP 403.
Xbox licenses can now be checked server-side through the linked Omerta account;
identity sign-in alone still grants nothing. Settings has a separate Xbox consent
and a searchable Microsoft Store CoD catalog, including per-SKU DLC results.
The catalog covers public US/CA console and Microsoft PC listings, not every
delisted or regional SKU. Unknown publisher visibility stays unconfirmed, never
"unowned". DLC/currency cannot replace any of the five required legacy games;
Steam/PSN entitlement verification remains incomplete. Local native asset/debug
routes are development tools, not a secured hosted-content service.
The mirrored settings button and corporation links share the green system bar.
The footer uses the official [Mayflash W010 peripheral link](https://www.mayflash.com/product/W010.html)
in place of Atlantis. This is an ordinary product link, not a negotiated partner code.
Disc-header inspection remains developer tooling, not a player access check.

Steam OpenID identifies an account; verifying specific AppID ownership requires
the appropriate secure publisher integration ([Steam documentation](https://partner.steamgames.com/doc/features/auth)).
Xbox entitlement queries likewise require approved service credentials and
eligible product IDs ([Microsoft documentation](https://learn.microsoft.com/en-us/xbox/gdk/docs/store/commerce/service-to-service/microsoft-store-apis/xstore-v9-query-for-products?view=gdk-2604)).
Neither owning another edition nor an active Game Pass subscription establishes
a blanket Wii-era legacy licence. Serving original assets needs a confirmed
rights basis separate from an account check ([Activision terms](https://www.activision.com/legal/software-terms-of-use)).
Cod.City uses a signed server-side Illicit session bridge; public asset delivery
still requires separate distribution permission. A hosted version must use secure Illicit session
middleware, an approved return origin and a dedicated minimal account response;
do not trust callback query IDs, expose raw session tokens, proxy arbitrary
`/api/me` profile fields, or copy private cookies into local storage. Embedding
at illicit.page is not the same as sharing the authenticated API origin.
Future entitlement integration must validate title, edition, grant type, expiry and revocation
server-side, protect credentials and keep delivery disabled until rights are
established. No ROM upload is initiated by the cloud menu.

The Zombies channel uses the BO3 The Giant map-selection scenery hosted by
[CoD Wiki](https://callofduty.fandom.com/es/wiki/The_Giant), loaded with CORS and
no referrer. It is menu artwork only; it does
not replace the Kino playable-slice target or promise The Giant is playable.
The current Wii archive/extracted map inventory contains no The Giant or Der
Riese package. The Giant is a BOIII remake, not a map obtainable by relabelling
Kino or its menu artwork; an authentic port requires its missing source assets.
Other channel artwork uses local loading/UI textures: Nuketown, Underground,
and the Vorkuta campaign thumbnail. The Kino comic screen and supplied Zombies
reference are retained in local extraction but are no longer used by the menu.
`node tools/channel-art.mjs [reference.png]` builds `.runtime/channel-art/` and
`build/channel-art.json` with source/pixel/output hashes. The exact-route local
API never accepts a file path; if extraction is absent the menu keeps its vector
fallback. The artwork does not prove a rendered or playable map. Source PNGs
remain in the ignored local extraction tree and must not be published as part of
a hosting bundle without establishing the delivery rights basis.

Every dialog now has its own green CRT scanlines/noise layer because body CRT
overlays cannot paint over a browser's modal top layer. The global CRT toggle
and reduced-motion preference also apply to dialogs. CUSTOMiZE saves cosmetic
selections and a 32-layer emblem locally. The larger editor supports direct
dragging, wheel scaling, Shift-drag rotation, arrow nudging, color/tint, opacity,
stretching, flipping, hiding, ordering, duplication, removal, undo/redo and
bounded JSON import/export. Its layer/canvas/playercard workflow is inspired by
[505e06b2's BOII editor](https://505e06b2.github.io/Black-Ops-2-Emblem-Editor/);
no BOII art or scripts are embedded. Actual Wii art comes from local source files.
`node tools/build-customization-assets.mjs` creates a fixed, hashed local bundle:
49 Black Ops/MW3 Wii playercard backgrounds, 20 MW3 emblem/rank images, and the
original M1911 (3,059 triangles, 10 bones, authored texture and rigid skeleton).
The browser fetches these prebuilt assets; no player-side ROM mount is required.
The M1911 now also has 22 original single-wield motion clips: fire/last-shot,
reload/empty-reload, ADS, sprint, draw/holster and dive-to-prone. The bundle builder
samples the translated retail Wii evaluator at authored frame boundaries, then
stores 442 model-space poses (141,440 bytes) for lightweight browser playback.
`web/game/viewmodel-motion.mjs` drives them independently of menus or emulator
memory; `web/game/weapon-rig.mjs` applies the original rigid skeleton and skinning.
The Weapons preview exposes those animations to check the actual moving rig.
Retail variant timings are retained (8-round clip, 1,630/1,800 ms reload and
100 ms ADS), along with original sound/rumble notify names. Notifies do not yet
play sound. Rendering uses quaternion/translation interpolation between baked
poses, not live native evaluation. Firing cadence, damage, authoritative weapon
state and actual dive movement are still missing; animation never grants a shot
or changes ammo. This is animated weapon integration, **not playable Zombies**.
`node tools/build-customization-assets.mjs` also builds this motion pack when
the local animation subset is present; `node tools/build-m1911-motion.mjs` can
rebuild just the small motion resource. The mannequin
stand-in has been removed. The shared armory builder,
`node tools/build-unified-armory.mjs`, now exports 49 further original variants
from the loaded Kino dependencies: 30 further rig models, exact per-surface diffuse
atlases and 39 baked pose payloads. Together with M1911 this is 50 source variants /
31 rigs / 925 linked original clips / 40 pose payloads, presented as 21 unified
weapon/equipment choices. The original Ray Gun and its upgraded donor model,
MP40, Ballistic Knife/Bowie variant and Claymore are now included. Multi-rigid GX
surfaces are partitioned by their original matrix/bone directory; no replacement
geometry is made. Ray Gun's CI8 reticle uses its original TLUT palette. MP40's
zero-frame static idle stores one exact pose evaluated by the retail endpoint
routine, with zero authored duration rather than a fabricated animation cycle.
All entries pass the browser rig/motion validators. Other source entries have
specific unresolved pointer/geometry/stream reasons in `catalog.armory.pending`.
Resolved original hide tags suppress their linked attachments; unresolved tags
are retained without guesses. Framing ignores hidden surfaces. Original weighted
hands/player bodies, Thunder Gun/M14/Commando weighted geometry, layered shaders,
other game weapon formats, and the playable combat loop remain pending.
The card/cosmetic builder preserves the expanded armory on rebuild. Playercards,
emblems and finishes are flat shared libraries, never split by donor title.

The bundle now has at least 113 original UI/camo images. The base customization
builder preserves the merged library and automatically runs the shared camo
stage when the extracted donor files are available. The stage can also be run
separately with `node tools/expand-shared-camos.mjs` to merge
five genuine Reflex weapon patterns, 13 distinct MW3 menu swatches and WaW gold
artwork with the existing BO solids and authentic Pack-a-Punch texture. This is
34 distinct finish artworks plus Original, in one shared list. Ten BO pattern
records contain identical art and are not advertised as ten different patterns.
All decoded guns accept every available finish: original semantic-14 masks are
preferred, with a full diffuse-surface cosmetic overlay where masks are missing.
Glass/reticle sprites stay unpainted. Increased chroma and a bounded diffuse-detail
blend keep patterns visible without replacing gun geometry or the base atlas.
This cosmetic bridge and the MW3 menu-swatch application are not claims of retail
material-shader parity. Diffuse/mask samplers use each
surface's exported repeat/clamp/filter bits, corroborated against the
[T5 sampler definitions](https://github.com/Laupetin/OpenAssetTools/blob/main/src/Common/Game/T5/T5_Assets.h);
negative and tiled UVs are no longer flattened against the atlas edge.
WaW-specific Pack-a-Punch art
is not verified in current extraction: its shared option remains unavailable,
and the BO finish is not relabelled as WaW. Missing artwork is hidden from the
selector rather than offered as a broken finish. Additional donor weapon formats
still require decoding; universal finishes apply to the currently decoded armory.
The armory UI groups upgrade, left/right-hand and launcher variants internally
and offers one choice per gun. It no longer shows resource statistics or manual
animation buttons. Selecting a weapon plays one source-sized magazine and one
reload, then holds the idle pose and stops its animation frame loop. Changing a
camo does not replay the magazine. This is visual playback, not combat or a claim
that preview clip duration is the retail firing cadence.

`web/game/fps-controller.mjs` supplies PC mouse/standard gamepad view angles,
fixed-step movement commands, crouch/prone/sprint/dive requests and smooth ADS
camera state. `launchMatch` wires it to an adapter's actual movement/collision
backend; it refuses free-flight substitution. Full world rendering, native
movement integration, actors and combat are still required before Zombies launches.
CoD3/CoD4/WaW playercard assets are not imported. This local bundle/API is not an
authorized production asset delivery service. Per-weapon skin
selections and cosmetic/emblem snapshots carry into all four match configs;
they never replace Zombies/Survival's progression-based starting weapons. Saved cosmetics
do not grant XP, game access or source-asset delivery rights.

Cosmetic previews remain open. `web/cosmetic-unlocks.mjs` defines editable cod.city
release defaults: solids/calling cards after one match, patterns after 25 kills,
Pack-a-Punch at Zombies round 10, emblems at level 5. These are not retail unlock
milestones. `GET /api/progression/status` defaults to unverified gameplay and a
null/unknown coin balance; client XP, wallet or ownership flags are never grants.
`runtime/cosmetic-progression.mjs` accepts trusted server identity/gameplay readers
and includes an optional read-only Omerta adapter for the existing private balance
endpoint. Server API keys must stay server-side. The local preview has no shared
Illicit session/match authority yet, so live earned unlocks and coin rewards or
spending are not connected. No ledger mutations, synthetic rewards, or affiliate
monetization have been added.

Multiplayer has exactly TDM, FFA, Domination, CTF, Search N’ Destroy and Infected.
`web/game/session.mjs` implements their renderer-independent scoring/objective
rules, including melee-only infected conversion. These are cod.city rules, not
verified retail rule parity. Zombie model/voice selectors still need actual
asset binding; no noises/models or matches are playing in the menu.
`web/game/match-runtime.mjs` joins match configuration, FPS input and match rules
at one adapter boundary. **The graphics/combat adapter is not implemented.**
Play stays disabled until actual world/material/viewmodel/actor/collision/combat
capabilities and map gameplay readiness all pass. A constructor cannot unlock it.

The agreed full scope is faithful browser Zombies, one mixed weapon catalogue,
all maps in the supplied games, and co-op campaigns for all five donors. These
are implementation targets, not completed features. The generated scope record
is `build/product-scope.json`; `node tools/build-product-scope.mjs` rebuilds it
from the local content index. Full mission inventory and mission-aware co-op
adaptation remain unfinished. Additional-release maps require their own content.

cod.city is a local-first effort to rebuild the complete Wii-era CoD
library as **one game**. It is not a launcher collection and will not expose a
menu for choosing the original source titles.

The intended finished experience has:

- One boot flow, profile, progression system, lobby, and settings surface.
- An eight-player target for Zombies, Survival, and co-op Campaign.
- One shared armory across Multiplayer, Zombies, Survival, and co-op.
- Every compatible map available to every mode that can generate the required
  spawns, navigation, and encounter metadata.
- Mystery Box, Survival terminals, multiplayer loadouts, and world pickups all
  backed by the same normalized weapon database.
- Wonder weapons—including the Ray Gun and Thunder Gun—available in Multiplayer
  and Survival as deliberately over-the-top sandbox options.

No retail game code or assets are distributed by this project. Import and
analysis operate locally on user-supplied dumps.

## Run your own instance

A fork runs standalone with no Illicit API. Set `ILLICIT_API_URL` only for Illicit mode. Every deployment-specific value is an environment variable read by `runtime/config.mjs`. `.env.example` lists them, and [docs/self-hosting.md](docs/self-hosting.md) covers providers, the local database, and admin setup.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `ILLICIT_API_URL` | no | unset (standalone) | Illicit API origin. Unset means this host does not call Illicit |
| `CODCITY_SESSION_SECRET` | hosted standalone | unset | Session cookie secret, at least 24 characters. Illicit mode does not need it |
| `CODCITY_API_SECRET` | hosted Illicit, unless an operator key is set | unset | Legacy Omerta key. See docs/illicit-operator-keys.md |
| `CODCITY_DATABASE_URL` | no | sqlite file in standalone | Bans, groups, and audit. Unset in Illicit mode boots; admin writes return 503 |
| `ILLICIT_API_KEY` | no | unset | Server-only key for read-only coin balances |
| `ILLICIT_SITE_URL` | no | unset | Footer link |
| `OMERTA_URL` | no | unset | Footer link to community chat |
| `INSTANCE_NAME` | no | `cod.city` | Instance name (`GET /api/instance`) |
| `PORT` | set by Railway | `4173` locally | Listening port; setting it switches to hosted mode |
| `HOST` | no | `0.0.0.0` hosted, `127.0.0.1` locally | Bind address |
| `PUBLIC_HOSTS` | no | `RAILWAY_PUBLIC_DOMAIN` | Hostnames allowed to open the matchmaking WebSocket |
| `COD_CITY_DEV_UNLOCK` | no | on for loopback | `0` turns off the local developer unlock |

A hosted standalone process refuses to start without `CODCITY_SESSION_SECRET`. A hosted Illicit process refuses to start without `CODCITY_API_SECRET` or both operator-key variables. It boots with no database URL; admin writes then return 503. Local standalone starts with neither secret. `GET /api/instance` returns the public settings only; keys never reach the browser. `GET /api/health` includes `adminStore`.

```bash
cp .env.example .env
node --env-file=.env server.mjs
```

### Railway

1. Fork this repository and create a Railway project from it. `railway.json`
   already sets `npm start` and the `/api/health` health check.
2. For standalone, set `CODCITY_SESSION_SECRET`. For Illicit mode, set
   `ILLICIT_API_URL` and either `CODCITY_API_SECRET` or the operator key.
   Set `CODCITY_DATABASE_URL` when bans and groups should persist.
   Add `ILLICIT_API_KEY`, `OMERTA_URL`, `ILLICIT_SITE_URL`, and `INSTANCE_NAME`
   only when this instance uses them. Railway provides `PORT` and
   `RAILWAY_PUBLIC_DOMAIN` itself.
3. For a custom domain, list it (and the Railway domain) in `PUBLIC_HOSTS`.
4. `.railwayignore` keeps tools, tests and every local disc extraction out of
   the deployment; hosted instances never serve retail data.

## Bring your own disc

The repository holds code only. Disc images, fastfiles, decoded textures,
audio, models and the built `.runtime/` catalogue are never committed; each
admin rebuilds them from discs they own. Put the disc archives next to the
project (or point `tools/scan-library.ps1` at them), then:

```bash
pwsh tools/scan-library.ps1
pwsh tools/prepare-runtime.ps1
pwsh tools/index-content.ps1
node tools/decode-wii-assets.mjs
node tools/build-customization-assets.mjs
node tools/build-emblem-decals.mjs
node tools/build-unified-armory.mjs
node tools/build-kino-map.mjs
node tools/build-kino-paths.mjs
node tools/build-kino-actors.mjs
node tools/build-kino-weapons.mjs
node tools/build-mp-actors.mjs
node tools/build-mp-weapons.mjs
node tools/build-mp-player-motion.mjs
node tools/build-kino-subset-wasm.mjs database
node tools/build-playable-slices.mjs
node tools/channel-art.mjs
```

`build-customization-assets` writes the playercard, camo and emblem images to
`.runtime/customization/`; `build-emblem-decals` adds the emblem decal library
from the discs listed in its `DECAL_SOURCES`. New discs are added there by
source id once a decrypted dump of them exists. Later sections of this README
cover the native database, animation and campaign builders.

## Targets

Goals only; the browser is the one being built today.

- Chromium (desktop and mobile browsers)
- Dolphin
- Wii homebrew
- Wii U homebrew

## Selected gameplay base: existing Black Ops reconstruction

The user has approved replacing the unfinished full Wii-runtime route with
original Wii assets and a browser-native gameplay reconstruction, using an
existing CoD decompilation as the base. The selected mechanics base is
[KisakBlack](https://github.com/SwagSoftware/KisakBlack), pinned at
`306bb14a8e052a6244bd1df4e4df7d8504c04ef4`. Its complete Windows/DirectX client
is not browser-compatible as-is and has not been built or run here.

`web/game/cod-mechanics.mjs` now adapts its acceleration and collision-plane
clipping. Fresh differential tests compare 517 acceleration cases and 256
clipping cases with the local original Wii translation. This is component
validation within a 0.002-unit tolerance, not bit-exact full-controller parity.
Upstream license and source provenance are retained in `web/vendor/kisakblack/`.
Full Pmove, diving, weapons, maps and Zombies still need integration. None of
these checks enables Play or proves a playable frame/FPS.

```powershell
node --test tests/cod-mechanics.test.mjs
```

The original Wii translation remains valuable as a behavior/extraction oracle.
The historical native bring-up below is retained for that purpose, not as a
requirement to finish the entire Wii engine before building gameplay.

## Current browser build: actual asset decoding, not gameplay

The target remains Kino Zombies + M1911, Nuketown Multiplayer, and MW3
Underground Survival. The prior procedural arenas did not satisfy this project
and are no longer launched from the channels. A translated constructor followed
by a separate handmade game is not a CoD decomp/recomp gameplay slice.

The earlier developer asset inspection is retained in code, but is no longer
reachable through player channel buttons. It fetches original user-supplied fastfiles, verifies compressed and decompressed
hashes, and decodes Wii GX images inside the browser. Local extraction currently
finds 372 inline images in common Zombies, 309 in Kino, and 254 in Nuketown.
The M1911 texture atlas, theater materials, Nuketown sign and sky are actual
retail texture data, not painted replacements. Higher streamed mip levels are
not decoded yet.

The Wii M1911 model header, skeletal arrays and five viewmodel surface records
are parsed. A `common_zombie.pak` stream now decodes into 3,059 triangles with
original normals and UVs, matching all five fastfile surface triangle counts.
The browser renders the model and atlas in an authored-pose inspection;
native idle/reload/fire animation is not connected. PAK binding now uses the
original Wii filename hash plus size, surface order and all triangle counts. Wii
GfxWorld headers and complete 64-byte surface tables locate 6,040 Kino and
2,283 Nuketown records, preserving original material handles and bounds. The
PAK decoder also reads 17,696 Kino and 575 Nuketown GX stream records with real
positions, normals and UVs. These are not complete maps: Kino's stream-local
IDs repeat across cells, cell remapping is unresolved, and 1,472 Kino / 1,708
Nuketown records have inline geometry still to decode. Retail material binding,
props and rendering remain pending. Original Kino collision now executes in
the component worker, but is not connected to player movement or world drawing.

The new `web/game/fps-input.mjs` has relative mouse look, normalized WASD motion,
separate controller sticks, radial deadzones, action edges, bindings and focus
reset. Standard-mapped Xbox 360/PS3 drivers use the browser gamepad layout;
nonstandard PS3 adapters require an explicit calibration profile. Input tests
are not in-game or hardware-controller validation. This module still needs
integration with native movement, collision, weapon/viewmodel animation and ADS.

An isolated gameplay WASM subset now executes the retail Wii acceleration and
velocity/plane-clipping routines. The adapter only marshals PPC ABI inputs and
outputs; no JS replacement movement formula is used. Their controlled tests
pass, but full Pmove, live weapon logic and a playable browser
slice are not connected. The earlier native-only milestone has been superseded
by the source-based reconstruction route above. Build/test the original oracle with `node tools/build-kino-subset-wasm.mjs movement`
and `node --test tests/native-movement.test.mjs`.

Translated constructors remain separate diagnostics: 748/748/672 dispatches
for Zombies/Multiplayer/Special Ops. The manifest now sets `gameplayReady: false`
and lists world, viewmodel, collision and game-loop readiness independently.

## Current concrete progress

The current menu exposes browser asset decoding and separate constructor tests.
It never boots a retail disc through an emulator or streams a native process.
The current research build:

- Verifies all five RVZ headers and both update packages.
- Uses Black Ops Wii as the initial single host because Multiplayer, Zombies,
  Combat Training AI, the Mystery Box, and wonder-weapon behavior already
  coexist in that runtime.
- Has extracted and verified the host file tree with Dolphin 2606a.
- Has indexed 54 multiplayer map packages, one Zombies map package, and 16
  Survival map packages across the supplied discs.
- Decompresses the relevant Wii fastfiles and has located 515 raw cross-title
  weapon candidates.
- Has positively located the Ray Gun, Thunder Gun, and Wunderwaffe DG-2 assets.
- Records a cross-mode armory policy for multiplayer loadouts, Mystery Box rolls,
  and Survival buy terminals.
- Records an eight-player co-op target while keeping runtime validation honest;
  no mode is marked ready until its spawn, HUD, revive, script, and network paths
  have been exercised with all eight player slots.
- Parses the three host Nintendo REL modules, locks their SHA-256 identities, and
  currently maps 86 native engine anchors with 37 direct relocation references.
- Locates player-limit, weapon-registration, revive, and mode-routing anchors for
  the first native milestones: eight-player co-op and a Multiplayer Ray Gun.
- Parses all 179 host Wii T5 big-endian, eight-block fastfile directories. The
  core Multiplayer registry contains 1,433 real weapon directory entries and
  common Zombies contains 60. Asset-body decoding is the next boundary.
- Extracts the host's contiguous 76-entry numbered Zombies weapon registry from
  `zombie_theater.ff`. The evidence places the Ray Gun at slots 56/57 and the
  Thunder Gun at slots 58/59 (base/upgraded); decoded asset-struct linkage is
  still required before those values become patch addresses.
- Decodes 2,187 of 2,290 serialized Wii `WeaponVariantDef` headers across all
  179 host fastfiles (95.5% coverage), including the base and upgraded Ray Gun
  and Thunder Gun. Clip sizes, reload/ADS timings, flags, pointers, and body
  hashes now come from native big-endian records rather than text probes.

The complete cross-title game is not yet assembled. The modes share one menu
and content pipeline; no authentic playable mode is available yet. Campaign,
network multiplayer, eight-player sessions, and the full map/armory library
remain later milestones.

The first focused recompilation slice is now **Kino der Toten + M1911**. A
REL-aware translator processes both the original `main.dol` and the complete
Zombies module. The Zombies pass decoded 1,328,430 PowerPC instructions with no
unknown opcodes, applied 115,904 relocations, and emitted 325 local C chunks.
Its original prolog chunk at `0x80ADD778` compiles to WebAssembly, and the
browser loader now streams, hashes, decompresses, and parses the real
`zombie_theater.ff` asset directory (566 assets, including 170 XModels and 143
animations). It also loads the DOL and REL into Wii-addressed WebAssembly memory.
The complete Zombies code set also links as a 73 MB local diagnostic WASM. Its
first compilation was too slow for product use, confirming that the playable
build must be a smaller Kino reachability set rather than a monolithic REL dump.

The first reached-code subset is now working in the browser. It combines 17
translated regions from the original main DOL and Zombies REL in a 3.58 MB WASM,
instantiates in tens of milliseconds, applies all 115,904 REL relocations, and
runs the original Zombies constructor to a clean return after 748 translated
dispatches in the constructor diagnostic. Real DOL startup
values for `r2`/`r13`, physical MEM1 aliases, Broadway control-register HLE, cache
operations, and an observable idle-MMIO boundary are included. This proves a
fast cross-module constructor execution, not gameplay or GX draw submission.
The original main-DOL entry also completes a 26,272-dispatch diagnostic pass;
because IOS/MMIO reads are still exposed as idle, that is not called a game boot.

Cross-module dispatch and verified retail-payload loading are real; GX
rendering, audio, complete Wii OS/file services, the script VM, and the live
game loop remain. See `build/playable-slices.json`, `build/kino-slice.json`, and
[BROWSER-RUNTIME.md](BROWSER-RUNTIME.md).

### Original Kino database and collision worker

The native database subset loads all six Kino dependency zones through the
original outer loader `DB_LoadXZone` and the original Wii zlib decompressor,
using 69 exact local DVD byte reads (10,940 directory entries, not 10,940 unique usable gameplay
assets). String interning, asset lookup, file metadata and the M1911's original
70-fixup model callback execute in the same guest address space. The browser
worker hash-verifies the DOL, REL, FST, factory module, WASM, compressed zones,
and the exact ranged M1911 stream before using them. Native compressed/output
totals match the independent verification; browser-side host decompression is
not substituted for the original inflater on this path.

Original `CM_LoadMap` and `CM_BoxTrace` now use Kino's real collision data: 463
submodels, tested point/player-sized floor hits, empty space and solid geometry.
The isolated worker check is at `/web/runtime/native-kino-check.html`; it is
development verification, not another playable/viewer mode. It passed in the
in-app browser. Startup timing is not game FPS.

The native loader now assigns zone owners 1 through 6 itself. The original BG
registry accepts all 77 non-`none` Kino weapon variants, including wall weapons,
upgraded versions, the Ray Gun and Thunder Gun. The separate asset-body-only
diagnostic still correctly fails the native default-asset check; no predicate
or weapon index is patched. Startup zone flags currently use an explicit probe
value of 2, not a recovered complete retail startup plan. Original player/Pmove
initialization, world rendering, DObj hands attachment, firing/reload/damage and
the Zombies VM/server must still be connected before Play can launch a game.

```powershell
node tools/build-kino-subset-wasm.mjs database
node tools/verify-native-database.mjs
node tools/build-playable-slices.mjs
node --test tests/*.test.mjs
```

## Run the current build

The home screen uses twelve channel slots. Drag any of the four mode channels
onto an empty slot to move it; positions are saved in this browser. Keyboard:
focus a channel, press Space, move with the arrow keys, then press Enter on an
empty slot. Escape cancels the move. The bottom bar links to Illicit Corporation,
Platform, Company, Omerta, and Atlantis.

Player-facing menus/profile/settings execute locally in the browser. Retained
asset/constructor tools are developer diagnostics, not the Play route.
Desktop emulation and video streaming are not used. See
[BROWSER-RUNTIME.md](BROWSER-RUNTIME.md) for the remaining runtime boundaries.

```powershell
.\Start-Codtendo.ps1
```

Use full verification when refreshing the runtime images:

```powershell
.\Start-Codtendo.ps1 -Verify
```

Automated tests:

```powershell
node --test .\tests\*.test.mjs
```

To export the current decoded textures and model/header evidence locally:

```powershell
node tools/decode-wii-assets.mjs
```

Outputs stay in ignored `.runtime/decoded-assets/`; do not distribute retail
assets. The retained developer inspection decodes the fastfiles directly and does
not depend on these exported PNGs.

### Kino weapons and native animation work

```powershell
node tools/build-kino-dependencies.mjs
node tools/build-kino-subset-wasm.mjs animation
node tools/verify-native-animation.mjs
node --test tests/wii-animation.test.mjs tests/kino-dependencies.test.mjs
```

The dependency build extracts original scripts into ignored
`.runtime/kino-dependencies/` and binds animation streams by the retail Wii
filename hash, not by guessed sizes. Current evidence: 53 weapon names included
by Kino's script, headers for all 53, 415 script records, 213 inline model
skeletons, and 41 exactly bound M1911 animations. These are asset/dependency
counts, not rendered weapons, verified wall placements or playable modes.
The static script graph reaches 173 files with no missing paths; this does not
prove that the script compiler/VM executes them. Unresolved aliases, malformed
unused source and unsupported animation streams are retained as diagnostics.

The 1.51 MB animation subset now executes the retail stream binder, 8/16-bit
pose samplers and single-model skeleton hierarchy in WASM. Wii XAnimParts has
12 bone-count fields, including two Wii-specific compressed rotation classes.
Verification executes 698 bound clips (690 byte-frame and eight short-frame
clips), including all 41 M1911 clips. The native bind-pose calculation exactly
matches all 10 original M1911 transforms; its original reload moves the magazine.
`build/native-animation-status.json` records executable/asset hashes and the
verified scope. Isolated Node timing is not browser/game FPS or visual approval.
These routines are not yet connected to the preview's draw loop. Multi-model
hands attachment, blending, skinning, the full weapon state machine and the
script VM still need integration. Meteor, radio, projector and
teleporter scripts are extracted, **not yet running**. No replacement gameplay
is enabled. Kino's payload manifest now includes its map/common temporary
scripts and `highanim.pak`, which were missing from that manifest.

## Generated research artifacts

- `build/library.json` — source archive provenance.
- `build/content-index.json` — map/package inventory across all discs.
- `build/shared-armory.json` — fastfile probes and raw weapon candidates.
- `build/unified.json` — single-runtime readiness state and armory policy.
- `build/host-runtime-map.json` — REL sections, hashes, engine anchors, and direct
  relocations for the native host modules.
- `build/native-patch-plan.json` — hash-locked milestones and validation gates;
  it never contains retail code.
- `build/t5-zone-layout.json` — typed Wii T5 asset directories and weapon entry
  locations from the locally extracted host fastfiles.
- `build/host-weapon-registry.json` — the numbered host Zombies weapon registry,
  exact string offsets, wonder-weapon slots, and compressed/decompressed hashes.
- `build/host-weapon-structs.json` — decoded 228-byte Wii weapon headers with
  per-file coverage, offsets, handling fields, flags, and body hashes.
- `build/kino-slice.json` — hash-locked Kino/M1911 recompilation and browser
  asset-stream manifest.
- `build/kino-reachability.json` — 512-byte partition analysis for the Kino
  constructor/direct-call closure used to design the smaller lazy-AOT payload.
- `build/kino-execution-trace.json` — first native translated-code trace and the
  Wii-only instruction that established the browser HLE boundary.
- `build/kino-subset-growth.json` and `build/kino-subset-trace.json` — reached
  cross-module regions and verified browser constructor execution report.
- `build/playable-slices.json` — hash-locked Kino, Nuketown, and Underground
  browser slices, retail payloads, executable provenance, and execution traces.
- `build/native-animation-status.json` — hash-bound native pose/hierarchy checks,
  with isolated component timings; does not mark gameplay ready.
- `build/native-database-status.json` — hash-bound original six-zone DB,
  original decompression/ownership, 77-variant BG registry, M1911 stream and collision checks;
  does not mark gameplay ready.
- `build/nuketown-subset-growth.json` / `build/nuketown-subset-trace.json` and
  the matching Underground files — Multiplayer and Special Ops reached-code
  sets and clean constructor traces.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the host-runtime plan.

### Engine controls

Sprint with Shift; press Ctrl or C while sprinting to dolphin dive. Jump toward
a reachable ledge with Space to mantle. Full standing-hull traces check the lift,
landing and each movement slice; moving obstructions cancel the traversal.
Weapons lower during mantling, recover after dives and settle on landing.
These traversal/presentation layers are adaptations, not retail animation parity.

Standard gamepads retain the CoD layout. On Wii Remote + Nunchuk, 1 toggles sprint
while moving forward, hold C while sprinting to dive, tap C to jump/mantle, and
2 recalibrates MotionPlus. WebHID automatically probes MotionPlus, uses Nunchuk
passthrough and requires stationary calibration before accepting gyro rates.
IR is the absolute aim reference; gyro bridges brief IR loss. Stale reports
release actions. Hardware validation is still required on physical Remote,
Remote Plus and DolphinBar configurations; browser/OS device access varies.
Protocol reference: [WiiBrew MotionPlus](https://www.wiibrew.org/wiki/Wii_MotionPlus).

Y/U chat and the Steam backpack contract are documented in
[MATCHMAKING.md](MATCHMAKING.md#in-match-text-chat).

### Cosmetic career and first-person hands

Barracks / Stats → Inventory & Prestige reads owned inventory from the linked
Omerta account. All supported class weapons and customization are available at
rank one. Verified match XP awards one owned cosmetic for each new level; at
rank 40, prestige resets the displayed rank and grants one Rare-or-better weapon
skin or player model. Inventory and weapon access survive the reset. Local
preview XP never grants persistent items. The Omerta backend must include the
`20261014210124_codcity_cosmetic_prestige.sql` migration and matching API routes.

Legacy icon stages run CoD3 → CoD4 → WaW → MW2 → Black Ops → MW3 → Black Ops II
→ Ghosts, exhausting each game's prestige slots before advancing. Original
artwork comes only from mounted assets; unavailable insignia are labelled, not
silently replaced with another game's icons. Later eras remain unimplemented.

After building the private armory, run `node tools/build-viewhands-motion.mjs`
then `node tools/build-local-pack.mjs` to include decoded first-person arm tracks.
Supported weapons animate the selected soldier's sleeves and glove donor with
the same glove-color shader as the player model. Third-person finger geometry
uses a fixed grip on the animated wrist; this is not full retail finger parity.
Weapons without exported hand tracks retain the older weapon-only viewmodel.
Never upload this generated asset pack to Git or redistribute game assets.

`node tools/check-locker-browser.mjs` tests inventory interaction with synthetic
fixtures, not live rewards. `node tools/check-dedicated-browser.mjs` checks native
combat presentation with mounted private assets, including differing glove
styles/colors; its matches are explicitly unranked and award nothing.
