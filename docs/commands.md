# Console commands

The match console (`~`) reuses the client cvar store. A line can hold several
commands separated by semicolons. `help` lists everything. `help <name>`
prints one command or cvar and its gate.

Gates:

- **everyone** — local console, safe in a public match.
- **host or admin** — refused for a normal player while a public match is on.
  A solo or host session may use them. Movement tuning never changes a
  dedicated server, because that server does not accept these as network fields.
- **cheat** — needs `sv_cheats 1` or an admin. `sv_cheats 1` itself is refused
  in a public match unless you are an admin. Cheat values stored in the browser
  are forced off when the gate is closed.

`exec` runs a named `alias`. The browser has no cfg folder.

## Scripting (everyone)

| Command | What it does |
| --- | --- |
| `bind <key> <action>` | Bind a keyboard code (`KeyG`, `KeyC`) to a player action. |
| `unbind <action>` | Clear that action's key. |
| `alias <name> <commands>` | Name a script. |
| `exec <alias>` | Run an alias. |
| `echo <text>` | Print text. |
| `toggle <cvar> [a b …]` | Flip a bool, or cycle the listed values. |
| `incrementvar <cvar> <min> <max> <delta>` | Add delta and wrap inside the range. |
| `find <text>` | Search cvar and command names and help. |
| `cvarlist` | List cvars and values. |
| `help [name]` | List commands, or one command or cvar. |
| `differences` | Cvars that are not at their default. |
| `clear` | Clear the console. |
| `+action` / `-action` | Hold or release an action (`+forward`, `+fire`). |

## Display (everyone)

`cl_showpos`, `cl_showfps`, `net_graph` (0–3), `fps_max` (0 uncapped, otherwise 30–300).

## View and HUD (everyone)

`fov`, `sensitivity`, `cl_invert_mouse`, `cl_drawhud`, `cl_drawnames`, `cl_showscores`,
`viewmodel_fov`, `viewmodel_offset_x`, `viewmodel_offset_y`, `viewmodel_offset_z`,
`cl_righthand`, `r_drawviewmodel`, `cl_crosshair`, `cl_crosshairsize`, `cl_crosshairgap`,
`cl_crosshairthickness`, `cl_crosshairalpha`, `cl_crosshairdot`, `cl_crosshairstyle`,
`cl_crosshaircolor_r`, `cl_crosshaircolor_g`, `cl_crosshaircolor_b`,
`cl_draw_only_deathnotices`, `cl_hud_color`, `cl_playercolor` / `cl_color`.

`cl_playercolor` (alias `cl_color`) is the player colour: `#rrggbb` or three 0–1 channels, the same shape as GMod's `cl_playercolor`. Empty clears it. The match sends it on join and when it changes.

The crosshair cvars restyle the bars only when they leave the defaults, so the
stock crosshair stays put.

## Connection (everyone)

`status`, `ping`, `retry`, `disconnect`. `retry` and `disconnect` tell you to
leave from the pause menu. They do not drop a public match from the console.

## Player (local only)

`kill` and `explode` down the local player in a solo or host session. On a
dedicated server the client is told the server did not grant it.

## Cheat (`sv_cheats 1` or admin)

`thirdperson`, `firstperson`, `noclip`, `god`, `buddha`, `notarget`,
`give <weapon>`, `impulse 101`, `sv_infinite_ammo`, `mat_fullbright`,
`mat_wireframe`, `host_timescale`, `sv_showimpacts`,
`sv_grenade_trajectory`, `sv_grenade_trajectory_time`,
`sv_grenade_trajectory_thickness`, `sv_grenade_trajectory_dash`,
`cl_grenadepreview`, `cl_draw_clipbrushes`, `r_drawclipbrushes` (0 off, 1 solid tint, 2 wire).

`noclip`, `god`, `buddha`, `host_timescale`, and the movement cvars apply on the
local simulation only. A networked client keeps the server's movement.

`ent_fire <target>` and `ent_text` list or note a named map trigger. There is
no script VM, so `ent_fire` does not run map scripts.

## Host or admin

`sv_cheats`, `sv_gravity`, `sv_accelerate`, `sv_airaccelerate`, `sv_friction`,
`sv_stepsize`, `mp_roundtime`, `mp_freezetime`, `mp_restartgame`, `mp_warmup_end`,
`mp_buy_anywhere`, `bot_difficulty`, `bot_quota`, `bot_add`, `bot_kick`, `bot_stop`.

`mp_freezetime` and `mp_buy_anywhere` are stored. This ruleset has no buy phase.
`mp_warmup_end` reports that no warmup is running. `bot_*` talks to the host's
bot roster when that roster is running. `bot_quota` is stored for the lobby size
the host already chose; `bot_add` / `bot_kick` / `bot_stop` change the live roster.

Existing admin lines stay as they were: `players`, `kick`, `ban`, `end`, `announce`,
`servers`, `connect`.

## Grenade throw

Primary fire is the full overhand throw, secondary is the underhand lob, and
both together is the medium throw. A plain throw key, with neither mouse button
held, is overhand. The throw adds the player's velocity. The lethal key follows
the `throwLethal` action, so a later change of that key (C for grenade, G for
drop) still uses these speeds.
