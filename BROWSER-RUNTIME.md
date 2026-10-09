# Browser runtime investigation

Checked 2026-10-03. Intended game execution must remain entirely in the browser. The
first three interactive targets are Kino Zombies, Nuketown Multiplayer, and
Underground Survival.

## Current state

### Selected runtime: source-based browser reconstruction

The user has superseded the earlier native-only acceptance boundary and asked
for an existing CoD decompilation as the base. KisakBlack is selected as the
Black Ops mechanics base at `306bb14a8e052a6244bd1df4e4df7d8504c04ef4`.
Its Windows/DirectX multiplayer client is not a drop-in browser runtime.
The first browser-native adaptation, `web/game/cod-mechanics.mjs`, implements
its `PM_Accelerate` and `PM_ClipVelocity`; `tests/cod-mechanics.test.mjs`
compares them with original Wii translated routines. Provenance/license are
retained in `web/vendor/kisakblack/`. PC/Wii full-engine parity is not assumed.
No complete player controller, dive, weapon loop or Zombies mode is connected.

The normal menu remains non-playable. This transition does not restore the
scrapped procedural arena, enable Play, or claim successful in-browser FPS.
The current cod.city shell opens mode-specific game setup rather than decoder
or constructor tools. Local profiles/classes, disc-header recognition, six MP
playlist rules and the FPS-input/match-adapter boundary are implemented and
tested separately. The adapter that renders original maps/actors and runs
combat is still absent; Infected rules do not imply rendered zombie models,
audio or working online matches.
Native investigation below is retained as historical/component evidence and
as a test/asset-extraction reference, not the exclusive production runtime.

### Stage 1.1: Kino walk-and-shoot preview (2026-10-06)

`web/game/kino-adapter.mjs` is the first registered match adapter. On a local
dev unlock (see below) the Zombies lobby shows **Play preview** and launches:

- Original `loadWorld()` geometry: all 6,040 surfaces / 204,060 triangles in
  474 per-material WebGL batches with original color-map images, UVs, vertex
  colors and sampler bits (`kino-renderer.mjs`). Lighting is approximate
  (worldspawn sun/ambient, no lightmaps or Wii TEV shaders). Shadow-caster,
  HDR-portal and extracam tool materials are hidden; decals/glass use
  approximate blending. Static XModel props, sky and actors are not drawn.
- Original spawn: MapEnts (type 16) keeps `numEntityChars=290648` beside a NULL
  `entityString`; the text is the unique exact-size `zombie_theater.pak` entry
  (hash-locked in the manifest). `initial_spawn_points[0]` (-101 -1256 108,
  yaw 61.4) is dropped to the floor with CM_BoxTrace, as `placeSpawnpoint` does.
- Movement: `kino-pmove.mjs` ports KisakBlack's walking Pmove (ground trace,
  friction, walk/air move, step-slide, jump, stance clearance) with original
  `PM_Accelerate`/`PM_ClipVelocity` (movement subset WASM) and original
  `CM_BoxTrace` on Kino's clipMap, at a 60 Hz fixed step. A native trace costs
  ~0.3–0.7 ms of dispatch, so 120 Hz was too expensive. No dive-to-prone,
  ladders, mantle, water or sprint stamina yet; non-stopspeed dvars are
  KisakBlack defaults, not Wii-recovered.
- M1911: original rig and motion clips (`first_raise`, fire/lastshot, reload/
  reload_empty, ADS, sprint) on a fixed viewmodel offset (hands/tag_view not
  decoded). Clip size 8 and reload 1630/1800 ms are retail; fire cadence is
  gated by the original fire clip (retail `iFireTime` not recovered). Hits are
  original CM_BoxTrace shots (`MASK_SHOT`) with impact marks. Reserve ammo is
  not recovered and is shown as "—"; reloads are not stock-limited.
- HUD: 500 points read from the original `mp/zombiemode.csv` string table
  (`zombie_score_start_1p`, MEDIUM column used by `difficulty_init`), clip count.

The CM_BoxTrace path reached three REL regions missing from the database subset
(0x80815608, 0x8090BA14, 0x8091A6D8). They were added to
`build/database-subset-growth.json`; the rebuilt subset (63 regions) passes a
26,000-trace random sweep over the playable area and was re-verified.

Honest status: `combatLoop` and `originalActorsRendered` stay false, no
zombies/rounds/doors/perks/box exist, and `gameplayReady` remains false. The
preview path in `launchAvailability` may only defer those two gates plus
`verifiedPlayableMap`, only for an adapter declaring a `previewStage`, only
when the caller passes `preview` (the app does so solely under the local dev
unlock). World, materials, viewmodel, collision, runtime and movement gates are
never waived. Loading runs the native DB on the main thread (synchronous
movement needs synchronous traces) and pauses the tab for several seconds.
FPS was not measured: the verification browser pane was hidden, which stops
`requestAnimationFrame`, so frames were driven by a test-console timer shim.

Local dev unlock: `/api/access/status` adds `localDevelopment.unlocked` only
when the server is bound to loopback, has no injected `PORT`, the peer is
loopback, the Host header is loopback and any Origin is loopback
(`COD_CITY_DEV_UNLOCK=0` disables it). The page must also be on a loopback
hostname. It opens channels only; `hasGameAccess` and `/api/launch` (403) are
unchanged, so hosted builds keep the all-five-title grant.

`FPSInput.attach(..., { unlockedFallback: true })` keeps embedded browsers that
reject pointer lock (WrongDocumentError in webviews) playable with a visible
cursor; Escape or blur releases it.

```powershell
node tools/verify-native-database.mjs
node --test tests/kino-pmove.test.mjs tests/kino-stage.test.mjs tests/kino-native-walk.test.mjs
```

### Kino systems, milestone 1: original weapon stats (2026-10-06)

The Zombies REL still contains the WeaponFullDef field table (846 rows of
name/offset/type; located by its own `fireTime` reference). Offsets below 228
address the Wii WeaponVariantDef, the rest WeaponDef at offset-228.
`tools/build-kino-weapons.mjs` reads every registered Kino weapon (77) through
it into `build/kino-weapons.json`: clip, start/max ammo (`ammoCountClipRelative`
counts are clip multiples: M1911 8 + 32 start / 80 max, AK74u 20/160, Ray Gun
20/160), damage/minDamage and falloff ranges, fireTime/lastFireTime/
rechamberTime, fire type (auto, single, burst-N), pellet count, reload
(full or per-shell with reloadAmmoAdd), raise/drop/first-raise, sprint-out,
ADS times, move-speed scales. `kino-weapon.mjs` drives fire cadence, bursts,
pellet spread, falloff damage, clip/stock, per-shell reloads and a two-slot
inventory (switch = original drop then raise) from those numbers; weapon
moveSpeedScale/adsMoveSpeedScale feed Pmove as in PM_CmdScale_Walk. 50 weapons
have original viewmodel rigs; M14, Commando, Thunder Gun and Crossbow still
lack decoded weighted geometry and are not equippable. Melee/knife and
location damage multipliers need zombies and are pending. A loopback-only
"unlimited points" test toggle appears in the Zombies lobby under the dev
unlock. Parked for later: zombie skin-program port (`wii-skinning.mjs`,
original routine 0x80CDE6F4), native character model reader (`native-xmodel.mjs`).

### Kino systems, milestone 2: wall weapons (2026-10-06)

`tools/build-kino-map.mjs` writes `build/kino-map.json` from original sources:
`add_zombie_weapon` costs in `_zombiemode_weapons.gsc`, Kino's `include_weapon`
list/limits in `zombie_theater.gsc`, `mp/zombiemode.csv` overrides (none for
Kino weapons) and the 12 `trigger_use` wall buys (`zombie_weapon_upgrade`) from
MapEnts. `kino-buyables.mjs` follows `weapon_spawn_think`/`weapon_give`/
`ammo_give`: buy replaces the held gun when both slots are full, GiveStartAmmo;
ammo only while stock < start ammo, 4500 when the upgrade is held; frags and
claymores are offhand counts (throwing/placing is not implemented yet). The
M14 buy is shown but disabled until its weighted geometry is decoded. Wall
weapon world models (shown after first purchase) are not drawn yet.

World UV fix: zone GX array descriptors carry 7 at byte 8 for every Kino world
array; it is not the texcoord fraction. The authoritative shift is the display's
CP register list (VAT_A/B/C TEXnSHFT, display+12), which ranges 5..18 across
Kino. `readNativeGXGeometry` now uses it, so every world texture is drawn at
its original scale (e.g. chalk decals now span exactly 0..1).

### Kino systems, milestone 3: Mystery Box, power, Pack-a-Punch (2026-10-06)

Prop XModels now decode from the resolved DB and render at their MapEnts
origins/angles. `tools/probe-kino-props.mjs` checks 43 models (box, lid, bear
pile, teddy, Pack-a-Punch off/on, power handle, the four perk machines off/on
and the world models of every box/upgrade weapon); every decoded LOD0 equals
the bounds in its own header. `verify-native-database.mjs` records them as
`props` with hash-locked `.xgm` ranges; `session.loadProp(name)` binds each
stream once through the original callback 0x80C1DBB0.

Decoder findings: `numSurfs` counts every LOD (lodInfo at +40, 28 bytes:
dist, u16 numsurfs, u16 surfIndex) and streams carry only the LOD surfaces;
multi-bone rigid surfaces keep their command list in the display batch at +8
with a leading PNMTXIDX byte per vertex (VCD_LO bit 0, index/3 = vertList
entry); strips may encode zero-area source triangles exactly like stitches,
so the original count may exceed drawn triangles by up to the degenerate total.
WeaponDef +780 is the `worldModel` XModel* array (field-table row worldModel,
FullDef 3148). Wii placeholder images keep the authored size at +60 but 1x1
resident GX dims at +4.

`kino-box.mjs` follows the Wii `_zombiemode_weapons.gsc` box: random start
excluding the foyer, 950, four display weapons and the 40-cycle schedule
(.05/.1/.2/.3 s), +40 float over 3 s, the 12 s grab window with the sink back,
weight 1 per eligible weapon (Kino passes no weighting funcs), owned/upgrade
filtering, `add_limited_weapon` counts including the Pack-a-Punch slot, the
teddy chance by chest_accessed/chest_moves, fly away, refund, rubble and the
next chest. Grabbing follows `treasure_chest_give_weapon`. Box results whose
first-person rig is not decoded yet (Commando, LAW, Thundergun, crossbow) stay
in the pool and are labelled instead of grabbed. The cymbal monkey is an
offhand count (throwing is not implemented).

`kino-pap.mjs`: the power switch rolls -90 over 0.3 s and the Wii script turns
on Pack-a-Punch with the perks (no teleporter link is required in this
revision). Pack-a-Punch costs 5000, takes the held weapon, occupies the player
for the knuckle crack's original 2.8 s first raise, slides the gun in, returns
the upgraded weapon after 4.35 s and loses it after 15 s. Upgraded stats and
rigs are the original `_upgraded_zm` entries. Perk effects are milestone 6.
Doors are not buyable yet, so off-start areas are reached in this preview with
the loopback debug teleport. World static models (e.g. the power panel) are
still not drawn.

Input: a key or click released between two samples now still registers one
press (`FPSInput` taps), so quick taps on slow frames are not lost.

### Kino systems, milestone 4: barriers (2026-10-06)

Brush models: GfxWorld +464/+468 is the GfxBrushModel table (463 entries =
collision submodels; 56 bytes: 24 writable, local bounds, u32 surfaceCount
at +48, u32 startSurfIndex at +52). Model 0 owns the 5,099 static world
surfaces; the other 941 surfaces belong to submodels and are authored in
entity-local space. The renderer previously drew those at the map origin;
it now skips them in the static world and draws every surfaced
`script_brushmodel` (303: boards, doors, debris, screens, exploder chunks) at
its MapEnts origin/angles, with the start-time hides from the Kino scripts
(screen images, linked teleporter cable, extra-camera screen).

`kino-barriers.mjs` follows `_zombiemode_blockers.gsc`: 22 windows, six board
chunks each, all starting repaired; a 36x64 trigger_radius at the ground below
`trigger_location` while any board is destroyed; holding use rebuilds a random
destroyed board (`replace_chunk` wiggle/move path, 1.1 s), waits 1 s and pays
the window cost (10) while the per-round reward stays under
min(50 * round, 500) (strict <, so round 1 pays four boards). A started board
always finishes and pays; touching/holding is checked before the next one.
Boards are torn only by the loopback test hook (`tearBoards`) using the
original `remove_chunk` launch (100-200 units away from the goal node,
200-300 units/s ballistic, pitch spin), since there are no zombies yet.
`g_useholdtime` is treated as 0 (its Wii default is not recovered). The
zombie-only window clip, Speed Cola's faster rebuild, sounds and FX are not
reproduced yet.

### Kino systems, milestone 5: doors (2026-10-06)

Brush entities are solid now. 0x80A1CBE8, right after CM_BoxTrace, is the
original CM_TransformedBoxTrace (results, start, end, mins, maxs, model,
brushmask, origin in r3-r10; the axis is the 9th, stack argument at caller
SP+8; the caller prepares the 56-byte result exactly as CM_BoxTrace does).
`native-collision.mjs` exposes it as `traceModel`. `kino-entity-collision.mjs`
runs the world CM_BoxTrace, then traces every solid script_brushmodel whose
bounds overlap the sweep and combines them as SV_ClipMoveToEntities; brush
contents are filtered by the original masks (MASK_PLAYERSOLID for movement,
MASK_SHOT for bullets), so window clips stop the player and shots hit doors.

`kino-doors.mjs` follows `_zombiemode_blockers.gsc` door_init / door_think /
door_buy / door_activate / door_solid_thread: Kino has 9 door groups (12
zombie_door triggers) at their MapEnts costs (foyer 750, VIP and alley 1000,
backstage/dressing/dining/alley fence 1250); triggers sharing a target open
together; clips go NotSolid; leaves RotateTo their script_angles over 1 s and
turn Solid again once no player touches them; the trigger's script_flag zone
tokens are set (consumed once zombies/zones exist); the two electric
theater-to-foyer triggers open at power_on. The stage curtain clip goes
NotSolid at power_on as in `zombie_theater_movie_screen.gsc` (the animated
curtain XModel itself is not drawn yet). Kino has no `zombie_debris`
entities. Door triggers use the use-radius + look rule of trigger_use with the
IW default radius of 128 (the Wii `player_useRadius` value is not recovered).

### Kino systems, milestone 6: power and perks (2026-10-06)

Retail Wii dvar defaults recovered from the REL by constant tracking (names
live in a string pool; the registration code adds offsets to a pool base):
`perk_weapReloadMultiplier` 0.5, `perk_weapRateMultiplier` 0.75,
`perk_weapSwitchMultiplier` 0.5 (Dvar_RegisterFloat at 0x80814D90..DDC,
constants at 0x80D11F78), and `g_useholdtime` 250 ms (Dvar_RegisterInt at
0x8096C7DC). Barrier rebuilds now require use held longer than 250 ms
(`use_button_held`).

`kino-perks.mjs` follows `_zombiemode_perks.gsc`: Juggernog 2500, Speed Cola
3000, Double Tap 2000, Quick Revive 1500 or 500 in solo. Machines light when
the power switch's notifies arrive; solo Quick Revive is lit from the start.
Buying runs `perk_give_bottle_begin/end`: the held gun drops, the bottle
occupies the hands for its original 2.8 s raise, the gun is raised again, then
SetPerk. Effects: Juggernog sets max health to the Wii
`zombie_perk_juggernaut_health` of 160; Speed Cola scales every reload time by
0.5 (verified live: M1911 empty reload 1800 ms -> ~900 ms) and switches
barrier boards to the fast `replace_chunk` path; Double Tap scales fire time
by 0.75; solo Quick Revive grants one life per purchase, hides its trigger
while a life is held and the machine rises away (and its clip is removed)
after the third. `playerDowned()` implements `perk_think` (all perks and the
max-health bonus are lost; a held solo life is spent) for the zombie
milestone. The HUD shows the original `specialty_*_zombies` shader images
(asset type 6) left to right as `perk_hud_create` does. The perk machine
models (off/on) are original props. Jingles, stings, blur and FX are not
reproduced; nothing can damage or down the player yet.

### Resolved Kino world asset path

`web/runtime/native-world.mjs` now reads the original resolved `GfxWorld`
from the six-zone database: surface table at world +764, 64-byte surfaces,
material pointers at surface +20, GX arrays/display at +56/+60. It resolves
all 6,040 world surfaces (1,472 inline and 4,568 streamed), 204,060 triangles,
474 material records and 153 image records. UV sets, vertex colors, sampler
states and all six cubemap faces are preserved, with no filename-based guess
about which image belongs to a material.

The original streaming callback at `0x80BB0E24` indexes the world directly
by stream record ID. The 70 registered world chunks are `.sgm` files, recovered
from world +72/+76 and resolved with the original PAK lookup. The earlier
all-PAK GX scan also included unrelated `.xgm` model streams: its apparent
conflicting IDs were not evidence that the map needed an invented cell remap.
That broad scanner remains diagnostic only; it is not the game import path.

Reproduce the local source verification:

```powershell
node tools/probe-world-render.mjs
node tools/verify-native-database.mjs
node --test tests/native-world.test.mjs tests/native-kino-session.test.mjs
```

The signed-by-hash manifest includes the exact 70 ranges. The browser session's
`loadWorld()` verifies each range against the native lookup and hash, then
returns a renderer-ready typed-array snapshot through the worker. No arbitrary
guest addresses or execution PCs are exposed to the page. Initialization alone
does not load or render the world. World-surface geometry completeness does
**not** include static XModel props, animated actors, translated Wii shaders,
weapon combat, a player spawn or a Zombies round loop. `gameplayReady` and
`shaderTranslationReady` remain false. The check page is developer-only and
is not linked from the game channels.

The menu now uses the same map-art tap-in preview for all four channels,
readable labels (including `CAMPAiGN`), Back/Start and adjacent-channel arrows.
Start opens game setup, not an inspector; Play remains gated by real gameplay.
Artwork is deliberately placeholder-level; no generated art is required.

### Prior runtime investigation: static recompilation

The product route is an ahead-of-time PowerPC-to-C-to-WebAssembly runtime with
browser-native rendering/input boundaries. The three targets are Kino + M1911,
Nuketown and MW3 Underground. None is an authentic playable slice yet.

### Gameplay component bring-up

The first native gameplay component is now compiled separately:

```powershell
node tools/build-kino-subset-wasm.mjs movement
node --test tests/native-movement.test.mjs
```

This 300,748-byte WASM executes retail Zombies acceleration (`0x80816A64`)
and velocity/plane clipping (`0x80815938`) from the existing generated PPC
translation. `web/runtime/native-movement.mjs` only marshals registers and
player/PML data. Tests cover acceleration, no overshoot, existing overspeed,
the minimum-speed parameter, the distinct flag-8 branch, sideways velocity,
zero time and the retail plane-clipping epsilon. The dvar is supplied by that
isolated test; original BG registration now confirms `stopspeed` defaults to 100
in the player-startup probe below. The flag meaning remains unconfirmed. Pmove's
66-ms command slicing is visible at `0x80820C50`, not yet executed here.

This is not native Pmove integration or gameplay readiness. The user's earlier
native-only milestone has since been superseded as described above.

Each slice hash-verifies its local retail DOL, mode REL, and primary map
fastfile in the browser, applies every REL relocation, and runs the translated
mode constructor to a clean return in a standalone diagnostic:

| Slice | Translated dispatches | REL relocations | WASM size |
| --- | ---: | ---: | ---: |
| Kino / Zombies | 748 | 115,904 | 3,580,076 bytes |
| Nuketown / Multiplayer | 748 | 114,516 | 3,796,989 bytes |
| Underground / Survival | 672 | 110,384 | 3,145,585 bytes |

The prior interactive layer was procedural gameplay, not the retail engine.
It has been removed from the normal launch route. Real `GfxWorld` rendering,
`clipMap_t` collision, streamed viewmodel geometry, animations, scripts, audio,
and the live engine loop still need to be connected. Kino's original collision
component now runs in the persistent worker described below; full Pmove remains
unconnected.

The browser now decodes actual Wii GX textures from hash-verified fastfiles:
309 in Kino, 254 in Nuketown and 372 in common Zombies. Wii-specific layouts
are reconstructed from retail REL loaders, not assumed from PC T5 structs:
GfxImage is 84 bytes, XModel 252, XSurface 84 and GfxWorld 1064. The M1911's
skeletal/surface records are parsed; its PAK0 stream resolves 70 pointer fixups
and decodes five GX surfaces into 3,059 triangles with retail normals and UVs.
Every surface matches its fastfile triangle count. The model inspection renders
authored model-space vertices; native animation/inverse-bind skinning remains
pending in the inspection draw loop. Stream binding now uses the exact original
filename hash and checks size, surface order and every triangle count.
GfxWorld headers and complete 64-byte GfxSurface tables contain 6040/2283
records for Kino/Nuketown, including bounds and unresolved material handles.
The PAK decoder reads 17,696/575 GX stream records with original world
positions and UVs, validating command bounds, indices and triangle counts.
Kino stream-local IDs repeat across cells and must not be mistaken for global
material-table IDs. Cell remapping and 1472/1708 inline surface records remain
unresolved, along with materials and props. No complete map import
or rendering is claimed. The local inspection is labelled NOT GAMEPLAY.

### Persistent original Kino component session

`native-kino-client.mjs` starts a module worker; `native-kino-session.mjs` loads
the verified original DB and CM in one persistent WASM instance, not separate
disposable RAM snapshots. Emscripten supports web workers as well as Node/web.
The module is hash-checked before importing its verified bytes, and WASM bytes
are supplied explicitly. Fastfile padding is excluded using exact zlib lengths.
The M1911's original PAK lookup supplies the byte range; a strict HTTP 206 and
payload hash are required before its original geometry callback runs.

Six dependency zones now run through original `DB_LoadXZone` (`0x808DC700`),
original DVD sync/async validation and callback wrappers, and the original Wii
inflater. The host file boundary copies only exact locally mounted file bytes;
it rejects unmatched FST lengths, invalid destinations and synthetic EOF padding.
69 native reads load 10,940 directory entries. Native compressed/output totals
match an independent host oracle, whose output is never used by this path.
Original Kino CM initialization reports 463 submodels. Floor,
clear-space, zero-length, point/body and solid-geometry checks run through
`CM_BoxTrace` at `0x80A1CB5C`, not a JavaScript collider. Tests check the original
false `doublesided_raycasts` registration, unchanged physical low RAM and no
collision MMIO. Persistent model streams start after the full original
253,694-byte file-service heap, preventing the earlier overlapping allocation.

`/web/runtime/native-kino-check.html` is an internal worker check, not a playable
channel. It has passed in the in-app Chromium browser; it keeps a session alive
until Stop releases the worker. No frame loop/FPS benchmark is claimed.
`build/native-database-status.json` retains Node verification hashes and scope;
browser checks are separate evidence.

The original loader allocates real zone ownership 1..6; `DB_IsXAssetDefault`
(`0x808DB178`) now correctly accepts real assets, and the original BG registry
registers all 77 non-`none` Kino variants. This includes the M1911, wall weapons,
Ray Gun, Thunder Gun and upgraded versions. Neither its predicate nor its index
tables are patched. The old body-only diagnostic still correctly rejects
unowned assets. Current zone flags=2 are a probe input, not a recovered retail
startup flag plan. Player state, dvars, physics/trace handlers, native firing and
the VM/server remain necessary for gameplay.
The map entity text is also not yet resident; a nonzero length beside a NULL
pointer is not valid spawn data.

### Isolated original player-startup probe

`node tools/build-kino-subset-wasm.mjs player` and
`node tools/probe-native-player.mjs` build/run a separate development subset.
It executes all 158 entries from the original static-constructor table at
`0x80D115E8`, without invoking the trailing full engine/IOS boot. The original
physics heap initializer uses a dedicated disjoint RAM region. After constructors
allocate new asset pools, original `DB_Init` must rebuild their free lists; stale
early lists otherwise trigger the real 175-techset limit. No capacity is patched.
The corrected probe loads all six zones. `native-player-startup.mjs` now executes
original BG dvar registration (`0x8080FAEC`, including `stopspeed=100`), the server
movement-object constructor (`0x8094E210`), and movement-tree initialization
(`0x8080EE88`, original allocator `0x8096D734`, eleven entries).

The constructor binds vtable `0x80D74740` and trace callback `0x80815340`, but
calling Pmove on a blank diagnostic player was unsafe: missing animation state
caused condition writes through NULL into physical low RAM. That attempt has
been removed. The probe now runs the original level initializer `0x8096E108`
before attempting any player frame. PC=0 with an unbalanced native stack, engine
errors, and non-RAM bus accesses all fail closed.

Additional verified startup steps:

- Static-constructor entry 39 (`0x80970780`) allocates original server animation
  state, animation-script data, entities and four constructed client objects.
  Its paired allocation sizes are 24,624, 148,224, 761,600 and 152,064 bytes.
- Original server dvar registration completes at `0x8096BFBC`, `0x8096CAD0`
  and `0x8096CA90`.
- `0x80A328E4` registers the original platform allocator callbacks. Original
  boot setup `0x80ADD534` supplies the 1,709,184-byte work buffer used by script
  compilation; no replacement callback or guessed larger capacity is inserted.
- The exact server-instance calls in Com_Init (`0x80A288F0..80A288FC`) allocate
  the 707,680-byte script-variable pool (`0x80B62FC8`) and initialize the original
  VM stack/public state/root object (`0x80B6BF58`). Constructors alone create
  pointer tables and do not initialize this running VM.
- G_InitGame itself binds the ten original server animation callbacks and links
  its real animation-script allocation. This does **not** establish that the
  animation scripts have finished loading or that a player has spawned.

The player probe repartitions the same reserved `0x90000000..0x93000000` 48 MiB
into 6/42 MiB native arenas. The component worker retains its default 8/40 MiB
layout. Original hunk allocation and capacity checks remain active; attempted
16/32 and 10/38 splits failed those checks and were not accepted as successes.
Native script loading remains under investigation. Proper spawn/player state,
frame execution and rendering are still necessary before gameplay can launch.

`node --test tests/native-player-startup.test.mjs` executes fresh original code
and full-zone startup, checks the allocation/VM/binding milestones, and tests
fail-closed interruption and arena validation. None of these checks establishes
a valid spawn, native movement frame, or playable FPS. This larger development
subset is not downloaded by the verified browser component worker.

### Required movement feel: dive-to-prone

Dolphin diving is a requested core mechanic, not optional polish. Preserve the
original Black Ops gameplay and animation path where supported by the Wii donor.
The locally loaded Zombies REL contains `divetoprone` at `0x80D77208`; a string
or animation identifier alone does not prove a working dive mechanic.
Acceptance requires sprint-to-prone input, the native airborne/landing collision,
weapon interruption/recovery, and mouse/keyboard plus gamepad bindings. It remains
unverified and must not be implemented as separate browser movement physics.

CMPR decoding uses Nintendo tiled subblocks, 3/8 interpolation and transparent
average RGB rather than PC DXT1 behavior. Format semantics were cross-checked
against [Dolphin's texture decoder](https://github.com/dolphin-emu/dolphin/blob/master/Source/Core/VideoCommon/TextureDecoder_Generic.cpp)
and [blend helper](https://github.com/dolphin-emu/dolphin/blob/master/Source/Core/VideoCommon/TextureDecoder_Util.h).
No Dolphin execution is involved in this asset path.

On 2026-10-03 a REL-aware translation pass completed against the local SC7E52
inputs:

- `main.dol`: 76 generated C chunks;
- `wii_t5zombie_revf_rel.rel`: module 3 at fixed base `0x80800000`, 325 C
  chunks, 1,328,430 decoded instructions, zero unknown instructions, and
  115,904 applied relocations;
- original Zombies prolog: `0x80ADD778`;
- the prolog-containing translated chunk compiles into a 239,790-byte
  WebAssembly object with valid `\0asm` magic;
- a browser memory loader maps MEM1/MEM2, loads all ten DOL sections, loads the
  six non-empty Zombies REL sections, clears BSS, and reproduces all 115,904
  relocations in browser-compatible JavaScript;
- the local HTTP runtime exposes only hash-locked slice files with byte-range
  support; it does not expose arbitrary filesystem paths;
- the browser loader verifies the real `zombie_theater.ff` and its decompressed
  bytes, then parses its 566-entry directory. The earlier decompression failure
  was addressed by supplying the exact compressed-stream length and excluding
  trailing fastfile padding. Browser Kino and Nuketown asset decoding now pass.

The complete 325-chunk Zombies code set now links into a valid 73,091,992-byte
diagnostic WebAssembly module. A first Node/V8 instantiation was stopped after
ten minutes of sustained compilation, so that monolith is retained as a
coverage artifact—not treated as a viable download/startup architecture. The
production build therefore uses small reached-code subsets for fast startup.
The constructor is shut down after its diagnostic; no retail frame loop runs.
A fully translated retail loop still requires browser-native GX submission, audio, OS scheduling,
file/DVD reads, and script/engine boundaries. `build/playable-slices.json` is the
machine-readable status and provenance record.

The lazy-AOT prototype now links only 17 observed main-DOL/Zombies-REL regions
into a 3.58 MB browser module. In the in-app Chromium preview it instantiated,
loaded the original executable images, applied all 115,904 relocations, and ran
the original Zombies constructor to a clean return after 748 dispatches in
168.4 ms. A Node run observed the same 748-dispatch return in about 0.21 seconds.
The exact timing is a diagnostic snapshot, not an FPS claim.

Starting the same subset at the original main-DOL entry `0x80006310` also now
runs without an illegal-instruction exception and returns after 26,272 dispatches.
That path still sees idle MMIO/IOS devices and therefore is a startup diagnostic,
not a successful game boot. It establishes that the next blocker is concrete
browser HLE for IOS/file/DVD services rather than another PowerPC decode gap.

That execution required real main-DOL ABI state (`r2 = 0x802459C0`,
`r13 = 0x80244680`), the Wii physical MEM1 alias, browser-safe handling of
Broadway performance/HID/cache-control operations, and an observable temporary
MMIO policy that reports devices idle while retaining writes for diagnostics.
The channels now expose asset inspection (Black Ops) or a separate constructor
test (MW3), with gameplay readiness false. GX, IOS/file services, script startup,
audio, native retail frame scheduling and viewmodel rendering remain incomplete.

A 512-byte fine-partition pass produces 10,379 Zombies chunks. The 158 original
REL constructors seed 154 chunks; conservative direct-branch closure reaches
5,424 chunks (52.26%). That is still too broad for eager startup and it omits
indirect-call evidence, so it is an architecture input—not a completion
percentage. `build/kino-reachability.json` records the exact closure and main-DOL
targets for the lazy-AOT work.

Reproduce the local data manifest and tests with:

```powershell
node tools/build-kino-slice.mjs
node --test .\tests\*.test.mjs
```

The complete diagnostic module can be rebuilt with
`node tools/build-kino-wasm.mjs`; it is intentionally local-only and is not the
eventual browser payload.

Generated translated code and retail assets stay below ignored `.runtime/`
paths and must not be distributed.

### Compatibility reference only: wasm-dolphin

#### Local boot experiment and revised acceptance boundary

The original SC7E52 RVZ was loaded locally in the embedded browser on 2026-10-03.
The baseline WASM core rendered the original Wii safety screen, Activision
sequence and intro video. This is now observed browser execution, not merely
binary validation. It is NOT a playable unified build.

Software-renderer snapshots showed roughly 8 unique visual FPS and 23–29%
emulated speed during parts of the moving intro; the user also reported poor
menu/cutscene performance. The hardware `?video=wgpu&metrics=1` test rendered
the safety screen at near full emulated speed, but a later diagnostic snapshot
fell to about 10% speed. These are different scenes/instants, not a controlled
A/B benchmark. Do not advertise sustained frame rates from either test.
The user stopped the laggy test. No gameplay or Wii input was verified.

Work-in-progress controller code maps the browser pad transport to Dolphin's
emulated Wii Remote plus Classic Controller. Its C++ changes are in the local
wasm-dolphin checkout. `web/runtime/input.mjs` implements keyboard/mouse mapping
with neutralization on focus loss; its three unit tests pass. This does not
prove in-game controls. The custom core is NOT compiled or installed. The local
Emscripten/CMake/Ninja tools are installed under `.runtime/toolchain`; the
software-only configuration experiment was interrupted during feature probes.
`tools/configure-browser-core.mjs` records the experimental build route, not a
completed or optimized runtime. Hardware shader translation is explicitly
disabled in that experimental variant; it is an input bring-up build only.

The product remains ONE mixed-content game. An unmodified Black Ops boot is
only a compatibility baseline, never the finished prototype. The next product
slice should be a direct-to-mode host build with one actual imported map and a
small verified cross-title armory. Intro/campaign removal and selective asset
loading are candidates for loading/memory reductions; they do not by themselves
remove PowerPC execution or GX rendering costs. Profile those costs before
claiming a drastic performance improvement. Menu launch readiness stays false.

Research on 2026-10-03 found a materially stronger Dolphin browser port:
https://github.com/dougchansan/wasm-dolphin

Downloaded into `.research/wasm-dolphin` at revision
`7e38409ace3dda709c178312ff63fd92a3653cc7`. This supersedes the earlier
`aiden1000oo/dolphin-web` candidate, not the requirement for actual CoD testing.

Locally verified:

- A 15,175,335-byte prebuilt Dolphin WASM core is present and passes Node's
  `WebAssembly.validate`. This is binary validation, not browser execution.
- `node tools/verify-dolphin-provenance.mjs` passes in that checkout; it reports
  upstream Dolphin `e22551eae1c84a7e4d0b6a5c519ef4ed4ef69df1`, 66 patches,
  and core SHA-256 `d7395b3a94080f5b7d08a0522f59096007419d117b7b0eb868246429adee6f5c`.
- The checked artifact imports shared WASM memory with initial and maximum size
  1,610,612,736 bytes (1.5 GiB). Cross-origin isolation is required.
- The host exposes GameCube-style input fields; upstream explicitly states Wii
  Remote input is not implemented. No CoD compatibility was established.

Upstream reports Wii disc boot on the software-renderer path, with experimental
hardware WebGPU rendering. Treat those as upstream reports, not our measurements.
The browser uses Dolphin's original disc/CPU/platform implementation rather than
the placeholder JS shooter. RVZ support is documented by upstream.

Recommended implementation sequence:

1. Run the unmodified, pinned browser host locally and test the SC7E52 disc.
   Record exact core hash, browser/GPU, boot logs, real rendered frames and speed.
   Start with the software path to separate rendering errors from boot errors.
2. Bridge browser input to emulated Wii Remote/Nunchuk (and Classic Controller
   where supported), rebuild the core, and verify actual menu/gameplay input.
3. Verify one original Zombies map and offline Multiplayer training, including
   audio, aiming, firing, damage, reload, pause and restart.
4. Embed the verified runtime into the existing mode shell. Only then begin
   cross-title asset adapters and unified armory patches in one host game.

This is an emulation-first route, not a completed static recompilation. It can
provide an authentic executable baseline while the recompilation experiment
continues separately. Neither running multiple discs nor loading them together
would automatically combine their weapons/maps. No external game upload or
native streaming is needed for the proposed browser route. Retain GPL notices
and corresponding source for any distributed combined Dolphin build.

The procedural arenas were rejected as outside the project's direction and
are no longer a channel launch target. Constructor/hash checks must not be
used as evidence that a procedural replacement is authentic recomp gameplay.

## Earlier WiiRecomp translation experiment (2026-10-03)

WiiRecomp at revision `d6e2bfc1816c661ad90b04083f240b1bbbe3ccec` was run on the
locally extracted SC7E52 `main.dol`. It discovered 8,013 candidate functions and
emitted C into local-only `.runtime/recomp/` output. Its initial emission statuses
were 7,808 COMPLETE and 205 PARTIAL, with zero HLE mappings. COMPLETE means the
translator emitted a body; it does not establish correct semantics, successful
compilation, boot, or gameplay. Function discovery is heuristic.

Reproduce with an available Python interpreter:

```powershell
git clone https://github.com/Eggscantfly/WiiRecomp.git .research/WiiRecomp
git -C .research/WiiRecomp checkout d6e2bfc1816c661ad90b04083f240b1bbbe3ccec
node tools/recompile-host.mjs <python-executable>
```

The runner preserves extracted inputs, validates DOL section ranges, hashes the
source, separates caches by binary hash, records partial addresses, and writes
`build/recompilation.json`. Generated translated game code stays in the ignored
local runtime directory; do not publish it with the source project.

That older translator still cannot consume these Nintendo REL modules because
its `.rel` path expects a different RSO layout. It has been superseded for the
Kino slice by the REL-capable pipeline described above. A Wii platform runtime
is still required for OS/file services, GX graphics, audio, scheduling, and
input; translated code alone does not provide those services.

Upstream source: https://github.com/Eggscantfly/WiiRecomp (GPL-2.0-or-later).
Recompilation is machine-code translation, not recovery of the original source.

## Earlier runtime investigation (historical, before static runtime bring-up)

The preview contains the mode menu and local asset analysis reports. It has no
PowerPC execution engine, Wii operating-system services, GX renderer, CoD script
VM, world simulation, or multiplayer transport. Weapon header parsing is an
import/research step and does not run the game. Its scanning coverage percentage
must not be interpreted as a percentage of the playable game completed.

## Runtime candidate checked

Gecko has native Wii support and a WebAssembly frontend:
https://github.com/ioncodes/gecko

The inspected web entry point is:
https://github.com/ioncodes/gecko/blob/master/crates/web/src/lib.rs

Its exported `start_emulator(rom_data, filename, dsp_irom)` initializes
`GameCube::with_ipl` or `GameCube::with_image`. It initializes
`HostInput::gc_connected()` and only forwards GameCube pad input. The published
page at https://gecko.layle.dev/ accepts an IPL/DOL and optional DSP IROM. The
inspected web path does not mount the Wii RVZ disc, initialize Wii IOS/NAND, or
forward Wiimote/Nunchuk input. Native Wii support in the repository does not
establish Wii CoD compatibility for this web frontend.

The inspected Dolphin Web fork retains the desktop build instructions; this
investigation did not find a tested browser Wii CoD artifact there:
https://github.com/aiden1000oo/dolphin-web

These observations are about the versions inspected, not a claim that browser
Wii emulation is impossible. Neither candidate was integrated or marked ready.

## Next executable milestone

Recover original player initialization and Pmove with the now working native
zone ownership, BG weapon registry and Kino collision. Complete the retail
startup flag plan and additional file services. Connect world/material rendering, native animation/DObj,
weapon state, the script VM/server, input and audio. Launch readiness changes only
after Kino demonstrates movement, mouse aim, M1911 fire/reload/damage, one full
round transition, restart, and stable frame pacing in the browser.
Dive-to-prone is also required for the intended core movement milestone; its
readiness remains separate from constructor or animation-tree success.

No executable patch, eight-player runtime, unified asset injection, or playable
browser match is claimed by the current menu.

## Possible later donors

GameCube: CoD: Finest Hour and CoD 2: Big Red One.
Wii U: CoD: Black Ops II and CoD: Ghosts.
They are research candidates, not supported import formats. They do not change
the current priority or resolve the runtime requirement. Container extraction
and engine/asset compatibility are separate tasks.
