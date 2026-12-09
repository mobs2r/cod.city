# cod.city — single-game architecture

## Non-negotiable product rule

The display name is **cod.city**. Remove Wii/Wiicomp branding from the player
interface, but retain the rounded, draggable channel-menu style and hand cursor.
Wii filenames, decoder names and source provenance remain technical identifiers.

Primary gameplay focus is a faithful browser adaptation of the source Zombies
content, using KisakBlack mechanics validated against the Wii donor. The full
product includes a mixed compatible weapon catalogue, all maps from the five
supplied games, and co-op campaigns for every donor. This is a source-based
port/reconstruction, not a claim that all original executable code is recompiled.

`web/product.mjs` defines the current name/policies. `build/product-scope.json`
tracks indexed maps and five campaign targets without promoting discovery to
playability. Regenerate it with `node tools/build-product-scope.mjs`.
Campaign adaptation must establish mission-specific script ownership, triggers,
checkpoints, cinematics, failure/restart behavior and network replication.
Eight-player co-op is a target, not an existing feature inferred from a menu.

## Player shell and match boundary

The icon-only four-channel board opens unified game menus. There are no asset
inspection or translated-constructor imports in `web/app.mjs`. The iLL profile
persists five classes in `cod.city.profile.v1`; MP/Campaign setup copies the
equipped class, while Zombies/Survival receive no custom class. Mission scripts
must still opt into campaign loadouts when compatible.

The cloud entry replaces the player-facing SD button. `/api/access/status`
fetches sanitized public provider availability from the existing Illicit API.
An enabled Steam provider can hand off to the real Illicit sign-in route; an
unconfigured Xbox provider stays disabled. The local preview does not share
Illicit cookies or import callback IDs as proof of a session. Hosted delivery
and cod.city account verification remain false. This endpoint is status, not authentication. Steam
identity, Xbox subscription access and permission to distribute source content
are separate concerns. Approved publisher/service integrations, per-title
entitlement validation and a confirmed delivery rights basis are prerequisites;
neither editable local storage nor owning a different edition can grant access.
Existing local disc-header inspection remains developer tooling, without uploads
or storing file bytes/paths; recognized source IDs are not proof of ownership.

`game/session.mjs` contains the six requested MP playlists and deterministic
match state/scoring/objectives. Infected conversion strips firearms/grenades
and selects a source-Zombie presentation policy without assuming an asset ID.
These new mode rules still require a rendering/combat/network adapter and retail
behavior validation. They are not advertised as a playable recomp.

`game/match-runtime.mjs` connects configuration, relative FPS input, runtime
step/render hooks and MP rules. The production adapter is absent. The launch
gate requires the authentic rendered world, materials, animated viewmodels,
original actors, collision, combat, playlist support and gameplay-ready map;
networked/cooperative cases add their own gates. Diagnostics and the discarded
procedural game are not accepted adapters. No profile XP is awarded by menus.

cod.city is one game. Original disc identity is provenance metadata used by the
importer; it is not a game-selection mechanism. A mode button may not dispatch a
different unmodified retail executable as its finished behavior.

The browser runtime must use original map topology, prop placements, materials,
weapon view/world models, skeletal animation and collision from imported Wii
data. Texture decoding or a successful constructor does not meet this gate.
Procedural stand-ins are not acceptable mode launches. Generated meshes are
valid only as a rendering representation of decoded retail geometry, not an
approximation of a map made from boxes.

The input boundary is a PC-style FPS interface: unbounded relative mouse yaw,
bounded pitch, keyboard movement and independent gamepad move/look sticks.
Input changes must feed the host's movement and weapon logic, with a separately
rendered viewmodel/ADS animation. They must not turn mouse movement into a Wii
analog stick or replace weapon behavior with guessed generic FPS rules.

First person is the default view. Third person is an over-the-shoulder render
camera with a wall trace and a shoulder swap. It is off unless the server or
private host sets `sv_thirdperson 1`, and it stays off in ranked and public
matchmaking. The rendered camera is not the aim: shots, hearing and replication
use the player's eye. A client camera claim cannot add entities to a snapshot.

Wii-specific quirks are part of the desired behavior. Record each one with a
source routine/data reference and a repeatable test before changing it. The
current constructor, texture and input tests do not establish movement,
weapon handling, hit detection, wave logic or other in-game behavioral fidelity.
Low-end performance is a measured runtime target, not something inferred from
small Wii textures or from successful WebAssembly compilation.

The user revised the earlier **recompiled Wii gameplay only** constraint:
original Wii assets with a browser-native, faithful gameplay reconstruction are
now acceptable, and an existing CoD decompilation must be used as the base.
Generic guessed FPS movement/combat and procedural substitute maps remain
unacceptable. The native Wii work is retained as a reference/test oracle, not
a requirement to finish the entire Wii engine before gameplay development.

## Selected mechanics base: KisakBlack

KisakBlack is a source-level PC Black Ops multiplayer reimplementation. The
local checkout is pinned to `306bb14a8e052a6244bd1df4e4df7d8504c04ef4`.
Its Windows/DirectX/Steam client is not a browser port and is not launched here.
Use its recovered movement, weapon and animation-state code as the mechanics
base behind browser rendering/input and the original Wii asset importer.
PC-to-Wii differences require donor validation, not assumed compatibility.

The first implemented adaptation is `web/game/cod-mechanics.mjs`:
`PM_Accelerate` and `PM_ClipVelocity`, with pinned provenance and the upstream
GPL-3.0 license in `web/vendor/kisakblack/`. Differential tests compare them
against local Wii routines at `0x80816A64` and `0x80815938`. This is not a full
controller, map renderer, weapon system or playable slice. No mode is enabled
by these component tests.

Next source areas are `src/bgame/bg_dtp.cpp` and `bg_weapons.cpp`, including
dive-to-prone and its weapon-state transitions. They are identified, not ported.
Kino Zombies scripts/AI/waves and MW3 Survival still need their own integration;
a multiplayer reconstruction alone does not supply those modes.

Other inspected candidates do not provide a shortcut to a complete browser
client: CoD2rev_Server reconstructs a dedicated server; OpenT5 states its game
logic is untouched and its WASM target is nonfunctional; OpenBO2 describes
itself as nonworking and contains unimplemented movement functions.
Sources: https://github.com/SwagSoftware/KisakBlack,
https://github.com/voron00/CoD2rev_Server,
https://github.com/paleauraaaa/OpenT5,
https://github.com/builtbyxeno/OpenBO2.

```text
Five user-owned disc sources
             |
             v
 per-format readers and provenance
             |
             v
 normalized maps / weapons / scripts / media
             |
             v
      ONE HOST RUNTIME
             |
     +-------+--------+---------+
     |       |        |         |
     v       v        v         v
    MP    Zombies  Survival   Co-op
             |
             v
       ONE SHARED ARMORY
```

## Content and behavioral reference: Black Ops Wii

The Black Ops donor is the strongest content starting point because it already places
Multiplayer, Zombies, Combat Training AI, Mystery Box logic, and wonder weapons
inside one game. Its data and observable behavior remain the reference for
the reconstructed browser host; it is not a separate retail executable launch.

MW3 Survival is treated as a rules-and-content donor. Its wave schedules, enemy
sets, economy, support systems, and buy terminals must be reimplemented against
the host APIs. It must not remain a separate executable behind a menu button.

Earlier maps and weapons are imported into the same normalized asset database.
CoD 3 is especially different—it uses loose `.cod` bundles and per-mission DOLs
rather than the later fastfile layout—so it needs a dedicated reader before its
assets can enter the shared database.

## Shared armory contract

Every normalized weapon record should eventually provide:

```text
identity       stable Codtendo id, display name, source provenance
presentation   view/world models, materials, animations, sounds, effects
handling       damage, range, rate, recoil, spread, movement, penetration
ammo           magazine, reserve, reload stages, ammo class
attachments    compatible attachment graph and conflicts
mode hooks     MP loadout, Mystery Box, wall buy, Survival terminal, AI use
upgrades       Pack-a-Punch or other alternate configurations
compatibility  missing assets, conversion notes, validation status
```

Mode availability is a data flag, not a separate copy of the gun. The default
project policy is deliberately permissive: compatible imported guns enter every
mode, and wonder weapons are allowed in Multiplayer and Survival.

## Eight-player co-op contract

Zombies, Survival, and Campaign target one to eight players. This is a runtime
contract rather than a menu-only number. Each mode remains unverified until all
of these systems operate across eight player entities:

- lobby and join-in-progress slot allocation;
- player spawn points, spectator transitions, downed state, and revives;
- HUD ownership, score/economy replication, inventory, and weapon pickups;
- encounter scaling, AI target selection, navigation, and spawn budgeting;
- checkpoints, mission triggers, cinematics, and failure conditions;
- packet sizing, snapshot/entity limits, and host migration behavior.

Campaign scripts that assume one protagonist or fixed co-op pairs need explicit
adapters. Extra clients must never silently alias an existing player's script
state.

## Evidence currently extracted

- Five disc containers indexed.
- 54 multiplayer map packages located.
- One Zombies map package located in the Wii source set.
- 16 Survival map packages located.
- Six key multiplayer/Zombies/Survival fastfiles decompressed for armory probes.
- 515 raw weapon/localization candidates located pending binary asset parsing.
- Ray Gun, Thunder Gun, and Wunderwaffe DG-2 identifiers and related assets
  located in the host Zombies data.
- Three host Nintendo REL modules parsed into 81 sections with their import and
  relocation streams validated.
- 86 native anchors mapped: 35 player-limit, 10 weapon-registry, 14 co-op-state,
  and 27 mode-routing occurrences, including 37 direct relocation references.
- All 179 Wii T5 big-endian, eight-block host fastfile directories parse cleanly;
  30 contain weapon assets. The core Multiplayer registry contains 1,433 weapon
  directory entries and common Zombies contains 60.
- The host Zombies theater zone exposes a contiguous 76-entry numbered weapon
  registry. Ray Gun base/upgraded occupy slots 56/57 and Thunder Gun
  base/upgraded occupy 58/59. These are registry facts, not yet executable patch
  addresses; linking them to decoded `WeaponVariantDef` bodies is still active.
- The 228-byte, big-endian Wii `WeaponVariantDef` header layout now decodes
  2,187 of 2,290 host weapon directory entries (95.5%). The four base/upgraded
  Ray Gun and Thunder Gun records are linked to exact bodies, handling values,
  and hashes. Nested `WeaponDef` traversal remains the next schema boundary.
- A 3.58 MB lazy-AOT browser module now combines 17 reached main-DOL and
  Zombies-REL regions. It restores the original DOL ABI globals, applies all
  115,904 REL relocations, crosses between both executables, and returns cleanly
  from the original Zombies constructor after 748 translated dispatches. This
  validates the browser execution architecture, not playable rendering.

The candidate count is intentionally raw: equipment, variants, attachments, and
localization-only entries still need to be classified before it becomes a final
"number of guns" claim.

## Implementation order

1. **Provenance and extraction — complete:** verify user dumps and index files.
2. **Host extraction — complete:** extract the Black Ops Wii host tree.
3. **Fastfile probes — active:** decompress source zones, parse typed asset
   directories, and extract the host's numbered Zombies weapon registry.
4. **Native hook mapping — active:** resolve the mapped strings and data-table
   entries back to their PowerPC registration functions.
5. **Binary schemas — active:** Wii `WeaponVariantDef` headers are decoded;
   nested `WeaponDef` graphs and donor-engine schemas remain.
6. **Normalized armory:** emit stable weapon records and a conversion report.
7. **First real injection:** add one foreign conventional weapon to the host and
   validate it in Multiplayer and Zombies.
8. **Cross-mode wonder weapon:** expose the Ray Gun in a host multiplayer loadout.
9. **Survival system:** port wave/economy/terminal rules into the same host.
10. **Map conversion:** generate mode metadata and validate one foreign map.
11. **Browser recompilation runtime — active:** translate the host DOL and mode
    RELs ahead of time, load relocated Wii memory in WebAssembly, and replace
    Wii OS/GX/audio/input boundaries with browser-native services. Dolphin is a
    behavior reference only, not the shipping runtime.
12. **Unified packaging:** build the one-game browser package locally from the
    user's sources, beginning with Kino + M1911 and then Nuketown multiplayer.

## Kino dependency and animation boundary

The Wii asset enum has an extra camo-set table at index 27: RawFile is 37 and
PackIndex is 39. The enum is now regression-tested against the retail REL's
relocated name table. Using the PC enum misidentified the gameplay scripts.

`web/runtime/wii-animation.mjs` reconstructs Wii's 108-byte XAnimParts header
and `.ahi` PAK binding. The retail filename hash at `0x808DDB58` starts at 5381,
multiplies by 65599 and adds each lowercase ASCII byte. Stream bone order is a
permutation of zone bone indices, not a direct script-string ID list. Stream
array binding is executed by translated function `0x80AB45E8` via
`web/runtime/native-animation.mjs`; its JS code only marshals memory and
validates inputs/results. Pose evaluation now also executes retail samplers
`0x80AB6D3C` (byte frame indices), `0x80AB8308` (short indices) and `0x80AB59CC`
(endpoint). The Wii header's bone-count table spans 12 bytes at offsets 28..39,
not the PC layout. Unblended accumulator rotations are deliberately not
normalized in JavaScript.

Single-model hierarchy execution uses retail bind-local initialization
`0x80AAB534`, root processing `0x80AAA6E0` and child processing `0x80AAACF8`.
Static tags omitted by a clip retain native bind rotations. Child translations
add the original model offsets, and parent composition runs in translated code.
After this pass, pose offset +28 is the rotation matrix factor
`2 / quaternion norm squared`, not a translation weight. All 10 M1911 bind
transforms reproduce the original baseMat exactly in the local verification.
The API returns standalone weapon poses; hands attachment, inverse-bind drawing
and native weapon logic remain separate, unconnected work.

The isolated harness runs the DOL's paired-single startup at `0x800AA890` and
sets GQR2..5 to the values established by REL `0x80A318C0..0x80A318EC`.
It does not turn off illegal-instruction/alignment checks to make samples pass.
`tools/verify-native-animation.mjs` exercises 698 non-delta stream-bound clips
and records hash-bound evidence. Node component timing is not a browser/game
performance benchmark. None of this starts playable gameplay.
Delta/root-motion streams and unresolved aliases fail closed.

`tools/build-kino-dependencies.mjs` preserves exact retail GSC/CSC source
locally and emits a diagnostic graph/weapon roster. Script default prices are
not effective wall prices: retail `mp/zombiemode.csv` may override them, and
collector eligibility does not identify a placed wall-buy entity. Hero-model
references are inventoried, but alias resolution and skinned rendering remain
pending. No generic browser gameplay is substituted for these systems.

## Distribution boundary

Only source code, schemas, hashes, manifests, importers, and patches belong in a
distributable repository. Extracted executables, fastfiles, maps, textures,
models, sounds, and other retail assets remain local and ignored by version
control.
