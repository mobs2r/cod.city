# mp_airfield through the T4 chain without a .ff zone

Answer: **no**. The map cannot be loaded as a playable or renderable world from
the World at War Wii disc. The first failing step is the GfxWorld/clipMap
lookup, because no zone defines `maps/mp/mp_airfield.d3dbsp`.

Checked on 2026-10-07 against `.runtime/host/RVYE52/DATA/files`.

| Step | Result |
| --- | --- |
| Zone `mp_airfield.ff` / `_load.ff` | **Absent.** The disc's WaW MP zones are asylum, castle, courtyard, dome, hangar, makin, shrine and suburban only. |
| Loose files `files/mp_airfield/` | Present: 69 `.sgm` world cells, 23 `.xgm` model streams and `mp_airfield.mapEnts` (138029 bytes). |
| MapEnts text | **Loads.** `parseEntityString` gives 1307 entities, including mp_dm_spawn 47, mp_tdm_spawn 59, and 9 allies plus 9 axis start spawns. |
| `.sgm` cells | **Relocate.** Stream version 1 (0x43210001), `relocateNativeGXStream(…, { versions: [1] })` succeeds on `admn_s10_0038.sgm`. A cell is geometry only, though: it is bound through the GfxWorld surface and material tables. |
| GfxWorld (asset 17) / clipMap (asset 12) | **Missing (failing step).** I inflated all 60+ WaW `.ff` zones. `mp_airfield` appears only as a name string in `code_post_gfx_mp.ff`, `common_mp.ff`, `mp_hangar_temp.ff` and `ui_mp.ff` (map lists and UI). None contains `maps/mp/mp_airfield.d3dbsp`. |
| Materials and images | Missing for the same reason: the map's materials, images and the world's surface table live in the level zone. |

Without the zone there is no surface/material table to place the cells, no
collision (CM_LoadMap needs the clipMap) and no textures. The mapEnts alone
gives spawn points only. The `.sgm`/`.xgm` files appear to be leftovers of a
map cut from the Wii release. No PC data is used to fill the gap (Wii assets only).
