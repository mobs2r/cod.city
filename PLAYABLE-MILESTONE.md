# October playable-slice target

Requested target: October 31, 2026, America/Regina. This is a delivery target,
not a verified forecast or a guarantee. Work does not run unattended between
active sessions. The earlier 15–20% estimate was subjective, not a measured
completion score or an effort estimate.

## Scope and non-negotiable boundaries

Brand update: cod.city retains the channel-style menu but removes Wii/Wiicomp
product branding. The expanded full-product scope includes all supplied maps,
the mixed armory and co-op campaigns for all five donors. That scope is distinct
from the three-map October slice: no new delivery guarantee is inferred for
complete campaigns or the entire map catalogue.

cod.city is one browser game using locally supplied original Wii
assets and source-based, reference-tested gameplay. The user superseded the
earlier recomp-only constraint and requested an existing CoD decompilation as
the base. KisakBlack is the selected mechanics base; browser-native adaptations
are now permitted. No emulator, streamed native runtime, procedural filler, or
asset viewer qualifies as this milestone.

Borrowed values (user decision): gameplay values may be borrowed from the PC
releases when the Wii binary doesn't yield them. Two things are fixed: every
asset is a Wii asset, and every mode is fully playable with Wiimote + Nunchuk.
Each borrowed value is recorded with its source (PC title, dvar or table, and
where it is used) in the "Borrowed values" table below. A value recovered from
the Wii binary always replaces a borrowed one.

| Value | Source | Used by |
| --- | --- | --- |
| `player_meleeRange` 64, `player_meleeWidth` 10, `player_meleeHeight` 10 | PC Black Ops defaults (KisakBlack `bg_misc.cpp` dvar registration); Wii registration not recovered yet | Knife melee trace (`web/game/kino-weapon.mjs` `meleeTrace`) |
| Multiplayer player health 100 | PC Black Ops multiplayer `maxhealth` (gametype scripts); the Wii gametype scripts are not decoded yet | `web/game/mp-net-match.mjs` `MP_MAX_HEALTH` |
| Survival player health 100, full regeneration 2.5 s after the last hit | PC approximation of the IW player regen; Wii `player_regen` values not recovered | `web/game/mp-adapter.mjs` `SURVIVAL_PLAYER`, Kino `stepHealth` |
| Bounce/friction of thrown offhands; monkey timer starts after landing | PC approximations. Fuse length, preparation, launch speed, radius and damage now come from the Wii WeaponDefs. Frags cook for 3.5 s after their 0.6 s preparation; the monkey fuse is 8 s | `web/game/kino-throwables.mjs` `THROWABLES` |
| Perk machine prone bonus: +100 once per machine per game, within 64 units (48 vertical) of the machine origin | PC/console zombies behaviour; it is absent from the Wii `_zombiemode_perks.gsc`. The 100 points match the PC behaviour; the 64-unit distance is our approximation | `web/game/kino-perks.mjs` `PRONE_BONUS_POINTS` / `PRONE_BONUS_RADIUS` |

Everything else comes from the Wii binaries or Wii zone data, for example the perk multipliers from main.dol 0x80D11F78, `g_useholdtime` 250 ms, and every weapon's damage, melee, type, class and `rifleBullet` from the retail weapon field table.

The requested targets remain Kino Zombies, Nuketown Multiplayer, and MW3
Underground Survival. Kino/M1911 is first in dependency order; prioritizing it
does not silently remove the other two from the requested deliverable.
Eight-player modes and cross-title weapons remain product goals. Any proposal
to defer requested functionality or reduce the deadline scope needs an explicit
user decision; a smaller internal checkpoint is not the finished slice.

## Acceptance evidence

- Launch from the existing channel menu into actual first-person gameplay in
  the local browser. All game execution stays in the browser; no failed asset
  fetches, native stream, or emulator fallback.
- Render the original map, textures, player/viewmodels and their actual
  animations, with native collision and a valid original player spawn.
- Drive the reconstructed gameplay frame loop with mouse/keyboard and supported
  browser gamepads. Verify movement, aim, firing, reload, melee, damage,
  death/restart, and source-based sprint-to-prone diving validated against the donor.
  Identify donor limitations and deliberate modifications; do not assume a
  generic engine controller reproduces the original physics.
- Kino: verify original Zombies spawning/AI, scoring, round transitions,
  doors/power/perks, wall weapons and mystery box. Track the requested Easter
  egg separately and test it before claiming it complete.
- Nuketown: verify an original multiplayer match and two browser clients
  exchanging live player state, firing/damage and respawn. A bot scene or local
  model viewer is not evidence of multiplayer networking.
- Underground: verify original Survival enemy waves, progression, buy terminals,
  death and restart on the actual map.
- Record an interactive browser run for each mode, not only Node component
  tests. Proposed performance target: 60 FPS, with a sustained 30 FPS minimum
  on an agreed reference machine/browser. Reference hardware and acceptable
  frame-time/stall limits are still to be agreed, so performance acceptance is
  not yet finalized. Startup milliseconds are not gameplay FPS.
- Keep gameplayReady false until the applicable mode has end-to-end evidence.
  Passing translated constructors, component tests or asset counts does not
  satisfy any gameplay acceptance gate.

## Target checkpoints, not promises

| Date | Required checkpoint | If not demonstrated |
| --- | --- | --- |
| October 10 | Converted Kino content, valid player spawn and repeatable source-based gameplay frame | Reassess the October 31 feasibility immediately; document the blocker. |
| October 17 | Visible Kino movement/combat/round loop with actual models and input | Do not describe an inspection scene as playable; discuss deadline/scope. |
| October 24 | Mode integration, network verification and performance profiling | Identify unmet gates individually; request scope decisions where necessary. |
| October 31 | All agreed slice acceptance checks pass in-browser | Report the delivered subset and failures honestly; do not relabel partial work as 100%. |

These dates sequence the critical path; they are not evidence that reverse
engineering can be completed in those intervals. The highest uncertainty is
complete map/animation/collision conversion and controller/weapon integration,
followed by Zombies behavior and multiplayer/Survival integration. The former
full Wii startup dependency is no longer the exclusive route to gameplay.

## Stage 1.1 checkpoint, October 6

A local-only **Kino walk-and-shoot preview** launches from the Zombies channel:
original map geometry/textures, the original `initial_spawn_points` spawn,
KisakBlack Pmove driving original PM_Accelerate/PM_ClipVelocity and
CM_BoxTrace collision, the original M1911 rig/clips with fire, reload and
native hit traces, and a 500-point/ammo HUD. It is labelled as a preview and is
**not** the October 10 or 17 checkpoint: no zombies, AI, rounds, doors, power,
perks, wall weapons, box, damage, death/restart, dive-to-prone, audio, lightmaps
or measured FPS. `gameplayReady` stays false. Details: `BROWSER-RUNTIME.md`.

Kino systems progress (same preview, still `gameplayReady: false`): original
weapon stats and two slots (milestone 1), the 13 wall buys and ammo refills
(milestone 2), and the Mystery Box, power switch and Pack-a-Punch from the
original scripts and models (milestone 3), and rebuildable window boards with every brush model placed at its entity (milestone 4), and solid buyable doors at their original costs (milestone 5), and the four Kino perks with their Wii effects (milestone 6). Still missing for a checkpoint:
zombies/AI, rounds, damage, death/restart,
audio, static world props and measured FPS.

## October 14 weapon coverage pass

All ten original Wii Kino firearm wall buys and their upgraded rigs now decode,
including M14's weighted strap. The original Bowie trigger upgrades melee damage
without consuming a gun slot. Claymores are a one-time purchase, replenish to two
each new survivor round, and place with 4 / pad D-pad down / Wii 1 + down. Their
proximity blast, ownership and ammo are handled by the dedicated server as well
as the local preview. The Commando and its upgrade now have native weighted rigs.

Thunder Gun and explosive Crossbow geometry/animation are available as previews
but explicitly excluded from Zombies rolls until their distinct combat is wired.
Bowie still uses the generic melee presentation; its native mesh is unresolved.
Selected glove colors/styles are retained, but third-person-to-first-person glove
retargeting still has visible deformation and is not visual-parity complete.

Validation: native database verification, original wall-buy/upgrade coverage,
server purchase/equipment tests, and browser Zombies/two-player multiplayer smoke
checks. Private assets must be rebuilt with the updated armory, hand-motion,
Kino map and weapon builders before packaging; no retail assets belong in Git.

## Asset source plan: bring your own disc

Hosted builds never ship or serve retail data (the server already refuses
retail paths to non-loopback clients). All asset loading goes through one
interface, so the local developer path and a player's own disc are the same
code from the loaders' point of view:

- `assetSource.read(title, path)` → bytes, plus `has(title, path)` and
  `titles()`. Loaders (zones, `.pak` streams, REL/DOL, FST) only see this.
- `devSource`: today's loopback `/api/retail` routes. Local development only.
- `diskSource`: `loadDiscFiles(fileList)` takes RVZ/ISO/WBFS images or
  extracted folders picked by the player (the SD-card icon next to the iLL icon
  in the menu). It reads them in the browser and uploads nothing. It returns a
  status for each title it recognises (game ID, which modes are complete) and
  caches the files it reads in OPFS, falling back to IndexedDB.
  `discStatus()` reports what is loaded, for the menu.
- Access policy: offline modes (Zombies, Survival, Campaign, DiRECTOR
  solo) open without signing in once a disc for that title is loaded. Online
  multiplayer and networked DiRECTOR need an Illicit sign-in. The policy and
  its tests change in the same step as `diskSource`. Hosted builds keep the
  all-five-title grant, and `/api/launch` is unchanged.

## Multiplayer loader (in progress)

The multiplayer maps load through their own REL (`wii_t5mp_revf_rel.rel`),
whose structures differ from the Zombies REL. The work is separate from Kino:

- `tools/match-rel-addresses.mjs` maps every Zombies-REL address the loader
  uses to the multiplayer REL. It matches masked instruction windows, then
  string-literal anchors and call-graph checks, and output fails the build on
  any disagreement (`build/mp-rel-address-map.json`).
- `web/runtime/native-database-core.mjs` is a profile-driven copy of the DB
  lifecycle; `build/native-mp-profile.json` is the generated multiplayer profile.
- Own subset: `.runtime/database-mp-subset-wasm`, `build/database-mp-subset-growth.json`,
  status `build/native-mp-status.json` (`tools/verify-native-mp.mjs`, run on
  every rebuild by `tools/build-mp-database.mjs`). The Kino loader and
  `build/native-database-status.json` are untouched.
- Order: Nuketown, then Firing Range, Summit, Array, Launch; then other titles
  (MW Reflex is IW3 and MW3 is IW5, so they need new decoding).

## Multiplayer bots (gameplay queue a)

`web/game/mp-bot-match.mjs` runs the AI thread's `web/game/ai/mp-bots.mjs` in a real
match on the verified MP maps: Team Deathmatch, Free-for-All, Domination, Search & Destroy
and Headquarters. The host (or the solo player) is the authority; other lobby members draw
its 10 Hz snapshot and send their shots on bots to it. Bodies are the map zone's own
multiplayer bodies (allies and axis wear different ones) with the original `pb_*` clips.
Humans capture, plant and defuse by standing in the original MapEnts triggers.
Verified on Nuketown in a local browser run (`tools/scenario-mp-bots.mjs`): bots fight and
score, the HUD clock and score follow the bot authority, S&D plants, defuses and resets
rounds, Domination captures and ticks.

Borrowed or chosen values (beyond those marked in `mp-bots.mjs` / `mp-objectives.mjs`):

- Bullet damage on bots uses the weapon's original `loc*` hit-location multipliers (same as
  player-vs-player). Mechanics reference: github.com/PaulCombal/mw2-recompiled.
- Human respawn: 3 s (unchanged), never inside an S&D round, and not while the human's team
  holds the HQ (BO1 Headquarters rule, APPROXIMATED as in `mp-objectives.mjs`).
- Lobby option defaults: bots on, lobby of 6, Regular. Objective modes always run the bot
  authority (it owns the objective rules), filling no slots when bots are off.
- Snapshot relay 10 Hz; the view eases toward it, so a 9–16 ms GC pause only lengthens one step.

## Verified starting point, October 3

Original six-zone loading, native collision and weapon/animation components,
server allocation, script workspace/VM initialization, and server animation
callback binding have component evidence. Native level/script startup is still
in dependency discovery. No valid player spawn, rendered gameplay frame,
completed match/round, controller feel or sustained gameplay FPS has been
verified. All three mode readiness flags remain false.

Current diagnostics: `.runtime/database-subset-wasm/player-probe.json`,
`build/native-database-status.json`, and `build/playable-slices.json`.
Implementation context and reproduction commands: `BROWSER-RUNTIME.md`.

Kino asset progress: the complete 6,040-surface GfxWorld geometry now resolves
with original material/image links and all 70 registered `.sgm` chunks.
The browser worker has a hash-verified `loadWorld()` path. This is an asset
integration checkpoint, not the accepted playable slice: static props,
shader translation, viewmodel/actor rendering and gameplay remain unfinished.
No gameplay completion percentage or FPS measurement is inferred from these
surface/texture counts.
