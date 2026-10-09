# Zombie AI handoff (main thread -> AI thread)

The main thread stopped zombie AI work on 2026-10-06. Everything below is
available to the AI thread; the main thread keeps owning the game-side files
(adapter, renderer, actor service, collision, session) and the hook contract
`web/game/ai-hooks.mjs`. AI code goes in `web/game/ai/` (Kino: `zombies-ai.mjs`
exporting `createAI(world)`), tests in `tests/ai-*`, tools in `tools/ai-*`,
build outputs in `build/ai-*`.

## What exists

| Piece | Files | State |
| --- | --- | --- |
| Hook contract | `web/game/ai-hooks.mjs`, `tests/kino-ai-hooks.test.mjs` | `loadAIModule('zombies')` -> `web/game/ai/zombies-ai.mjs`; missing module = no zombies |
| Actor service (render + hit test) | `web/game/kino-actors.mjs` | original character XModels GPU-skinned; pose feed; original XBoneInfo hit boxes + part classes; verified in browser (body + head render, hits resolve) |
| Actor skeletons | `tools/build-kino-actors.mjs` -> `build/kino-actors.json` | body, 4 heads, 9 gib bodies, quad body/head, wolf: bone names (all named for the zombie), parents, bind (baseMat), hit boxes, part classes |
| Character decode | `web/runtime/native-xmodel.mjs` (`readNativeCharacterModel`, LOD0, VCD index widths), `session.loadCharacter(name)` | body `c_ger_honorguard_body1_zt` 43 bones / 1474 tris; heads `c_ger_zombie_head1..4` 11 bones |
| Wii skinning port | `web/runtime/wii-skinning.mjs` | exact port of 0x80CDE6F4; traced influences give exact GPU LBS (<= 3 bones, shared input positions) |
| Animations | `web/runtime/wii-animation.mjs` (`readWiiDeltaPart`), `tools/pack-inline-animation.mjs`, `web/runtime/native-animation.mjs` | 137 `ai_zombie_*` clips: all 76 streamed (highanim.pak) bind in the retail binder with delta parts; all 61 inline clips repack from DB-resolved XAnimParts and bind + sample |
| Root motion | delta trans/quat2 decode | walk_v1 155.6 u / 124 f @30 (37.6 u/s), run_v2 242 u / 67 f (108 u/s), sprint_v1 303 u / 64 f (142 u/s) |
| Notifies | clip metadata | e.g. `fire` at 0.19 in walk_attack_v1 (melee hit), `start_ragdoll` in death_v1 |
| Navigation | `web/runtime/native-paths.mjs`, `tools/build-kino-paths.mjs` -> `build/kino-paths.json` | original GameWorldSp graph: 1527 nodes, 15,226 links, 55 negotiation links (28 `zombie_mantle_over_40` windows, jump downs, quad wall crawls), MapEnts keys per node |
| Spawners / zones | MapEnts (`world.entities`) | 28 `actor_zombie_ger_zombie` (`<zone>_spawners`, risers via script_string), 21 quads, 1 dog; 23 `info_volume` zones; door/power zone flags via `world.on('zone_flag')` |
| Barriers | `web/game/kino-barriers.mjs` | `world.barriers.tear(window, count)` runs original remove_chunk; rebuild is game-side |
| Player | adapter | `world.player.damage()` (Juggernog 160), regen 2.5 s (borrowed), solo Quick Revive self revive, `player_downed` event |
| Scripts | `.runtime/kino-dependencies/scripts/` | `_zombiemode_spawner.gsc`, `_zombiemode.gsc`, `_zombiemode_score.gsc`, `animscripts/zombie_*.gsc`, `_laststand.gsc`, `_zombiemode_zone_manager.gsc`, `_zombiemode_ai_quad.gsc` |

## Sampling poses for the actor service

`createNativeAnimationBinder(runtime, dol, rel)` (animation subset WASM) binds
a stream payload and `sampleModel(model, bytes, boneNames, t)` returns
model-space bone poses (quat, trans, matrixScale) - exactly the actor
`setPose` format. For a DB model, assemble `bytes` from DB memory: the 252-byte
header plus the parent-distance (+12), quat (+16, 8 bytes/child) and
translation (+20, 16 bytes/child) arrays; pass offsets in `model.boneOffsets`.
`tools/build-m1911-motion.mjs` is the reference build-time sampler.

## What I'd do next

1. Build a zombie motion pack (build-time, like the M1911 one) for the body
   skeleton: locomotion, attacks, deaths, board tears, window mantle,
   traversals, risers; check that the unanimated pose equals the baseMat bind.
2. zombie_spawn / find_flesh: zone spawner -> nearest window -> tear boards
   (`world.barriers.tear`) -> mantle (negotiation link anim) -> A* to the
   player on the node graph, root-motion speed from the clips.
3. Melee on the `fire` notify through `world.player.damage`; damage and points
   per `_zombiemode_score.gsc` via `damageActor` (hit locations provided).
4. Rounds and scaling per `_zombiemode.gsc`; emit `round_start`/`round_end`.
5. Quads (`_zombiemode_ai_quad.gsc`) and risers.
