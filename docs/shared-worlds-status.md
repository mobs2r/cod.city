# Shared worlds and armory pass

## Implemented in this pass

- One 54-map directory: 16 Reflex, 8 present WaW zones, 14 BO1, 16 MW3. No CoD 3 multiplayer entries or source-game menu silos. Availability is separate: undecoded maps are disabled, not made playable by their names.
- Zombies Asylum removed from the active rotation. Its multiplayer identity and legacy source remain intact.
- A solo-host Nuketown Zombies **remix preview**, using only the already-protected BO1 Nuketown world/collision/compiled paths and Kino systems/assets. It is not a BO2 map export. Includes waves, boarded windows, purchasable zone doors, a power switch, wall buys, four perk machines, Pack-a-Punch, a Mystery Box and optional PiLLS. Openings are path-node stand-ins tuned in `NUKETOWN_LAYOUT`. `gameplayReady` stays false. It does not advertise online/co-op support.
- Existing map artwork is reused (including Nuketown for the remix). The Zombies channel no longer relies on an unrelated external BO3 image.
- Runtime rig binding uses the actual exported catalogue instead of stale generated flags: 68 model/motion matches versus 50 old flags in the prepared Kino metadata. This includes utility/bottle/upgrade variants, not 68 distinct firearms.
- Twenty distinct base hitscan firearms share the playable catalogue, including MP40 and Commando in classes. Native multiplayer damage/ammo tuning takes precedence over Zombies tuning where available.
- Mixed Mystery Boxes deduplicate base guns, remove the old source/mode-only filtering and scarcity caps, preserve upgrade links, and never charge for a completely unavailable roll. Missing rigs or unimplemented distinct combat mechanics are not treated as working guns.

## Evidence and limits

`tools/check-nuketown-zombies.mjs` runs an isolated browser against an existing private pack, with no account/economy writes. It checks native world startup, waves, original Juggernog bottle completion/health, and equipping/firing/displaying the M14. Tests also cover the actual 316-node Nuketown graph, connected spawn/station separation, player attacks and round progression. Solid perk machines are fitted to native level floor off path vertices; their blocked links must preserve connectivity from every enemy spawn to the player. Existing private file access and licensing gates are unchanged; no new retail assets were uploaded or committed.

The WaW extraction has `mp_suburban` (Seelow), not an `mp_airfield.ff` world zone. See `build/airfield-check.md`: leftover Airfield loose cells/entities do not supply its missing world/material/collision tables. Do not invent Airfield readiness from a web search summary.

## Still required — not implemented by directory entries

Additional read-only native probe: Cracked, Crisis, Grid, Hanoi, Havana, Radiation, Villa and WMD load their full worlds and collision through the existing runtime. They are **not published** by this pass. Jungle stops at the strict GX check: `7 (+0 degenerate)` decoded triangles versus `8` in the descriptor. Keep that check intact; diagnose its command/descriptor rather than hiding malformed geometry. Publishing successful candidates still needs complete spawn/body verification, release metadata and protected asset uploads (approval requested).

1. Decode and verify the remaining nine BO1 worlds, and package their runtime dependencies. Only five BO1 multiplayer worlds are currently verified by `native-mp-status.json`.
2. Complete the WaW multiplayer adapter/verification across its eight present worlds, retaining Asylum as multiplayer only.
3. Bring up Reflex's native world/collision/material pipeline for its sixteen maps. The supplied archive exists, but there is no extracted Reflex host/runtime mounted in the current prepared set.
4. Finish the MW3 native world/runtime pipeline and wire all sixteen worlds for Survival, instead of presenting BO1 stand-ins as native MW3 maps.
5. Export actual weapon definitions, meshes, materials, animations and distinct combat for the full supplied cross-game weapon list, including campaign-only/mounted equipment adapted intentionally. Current source-name candidates are not gameplay proof. No source/rank restriction should be reintroduced once a weapon is actually supported. Thunder Gun/crossbow and other special mechanics must not silently turn into generic bullets to bypass a filter.
6. Restore Predator Missile as a real host/server-owned killstreak: qualifying kills, bounded steering, correct perspective/input transitions, swept collision, line-of-sight splash, teammate rules, cancellation/death/exit cleanup and replicated results. It is **not enabled** by this pass.
7. Walk the Nuketown remix in game and tune `NUKETOWN_LAYOUT` (street width, yard depth, door costs, wall-buy zones). Boards, doors, the power switch, wall buys and the yellow-yard Pack-a-Punch are in. The BO2 bus, mannequins and randomized bunker are still absent, and `gameplayReady` stays false until that pass. Keep the custom identity explicit.
