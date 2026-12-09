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
`cl_draw_only_deathnotices`, `cl_hud_color`, `cl_playercolor` / `cl_color`, `cl_skintone`, `cl_head`.

`cl_skintone` tints bare skin (a hex colour, a preset name, or a 24-bit integer). Empty or `default` restores the texture. `0` is black. `cl_head` selects a loaded head model id. `outfit` restores the operative.

`cl_playercolor` (alias `cl_color`) is the player colour: `#rrggbb` or three 0–1 channels, the same shape as GMod's `cl_playercolor`. Empty clears it. The match sends it on join and when it changes.

## Crosshair (everyone)

The stock bars stay the default. Style `0` is that static cross. Style `3`
(dynamic) and `cl_crosshair_recoil` only nudge the drawing while you fire.
`cl_crosshairgap_useweaponvalue` adds a fixed cosmetic gap per weapon class.
None of those change where shots land, and hip fire stays accurate. Aiming
down sights is still only a marginal accuracy change. The crosshair never
stands in for spread or bloom.

`cl_crosshair` shows or hides it. `cl_crosshairstyle` is `0` static default,
`1` static, `2` classic, `3` dynamic (cosmetic), `4` built-in image.
`cl_crosshairsize` (0–20, default 5), `cl_crosshairgap` (−10–20, default 1),
`cl_crosshairthickness` (0.5–6, default 1), `cl_crosshairdot`,
`cl_crosshair_t`, `cl_crosshair_drawoutline`, `cl_crosshair_outlinethickness`,
`cl_crosshaircolor` (`0` red, `1` green, `2` yellow, `3` blue, `4` cyan,
`5` custom), `cl_crosshaircolor_r`, `cl_crosshaircolor_g`, `cl_crosshaircolor_b`,
`cl_crosshairalpha` (0–1), `cl_crosshairusealpha`,
`cl_crosshairgap_useweaponvalue`, `cl_crosshair_recoil`,
`cl_crosshair_sniper_width`, `cl_crosshair_friendly_warning`,
`cl_crosshair_hideads` (default 1), `cl_crosshair_split` plus
`cl_crosshair_length_top`, `cl_crosshair_length_bottom`, `cl_crosshair_length_left`,
`cl_crosshair_length_right`, `cl_crosshair_offset_top`, `cl_crosshair_offset_bottom`,
`cl_crosshair_offset_left`, `cl_crosshair_offset_right`,
`cl_crosshair_dotsize`, `cl_crosshair_dotshape` (`0` square, `1` circle,
`2` diamond, `3` plus), `cl_crosshair_circle`, `cl_crosshair_circleradius`,
`cl_crosshair_circlethickness`, `cl_crosshair_rotation`, `cl_crosshair_shape`,
`cl_crosshair_hit` and `cl_crosshair_kill` (`0` off, `1` flash, `2` expand),
`cl_crosshair_hit_r`, `cl_crosshair_hit_g`, `cl_crosshair_hit_b`,
`cl_crosshair_rainbow`, `cl_crosshair_pulse`.

Per-weapon profiles for rifle, SMG, sniper, shotgun and pistol live in the
same local settings as the cvars. There is no crosshair table. The Character
editor's Crosshair tab previews the look on a light or dark field.

Share codes start with `CX1-` and use the letters `A–Z` and the digits `2–7`.
A code is at most 164 characters. The server accepts one only when the length
and charset match and the code parses and re-encodes to the same text.
Anything else is ignored. The code is sent on join and again only when it
changes, on `{ "type": "player_info", "crosshair": "CX1-…" }`. Both the
dedicated server and the peer lobby keep it beside the colour field `pc`:
player info carries `crosshair` and `pc`, and match snapshots carry both
once each is set. A movement snapshot includes `crosshair` only on the
frame where it changes, the same way `pc` repeats are stripped. Bots have
neither field.

`crosshair_export` prints your code. `crosshair_import <code>` applies a
`CX1-` code, or a pasted list of `cl_crosshair…` commands (a command list
clears weapon profiles). `crosshair_copy <name|#id>` copies another player's
code. `crosshair_undo` restores the crosshair from before the last import or
copy. On the scoreboard, every other human row has Copy crosshair. It
previews their crosshair, applies it after confirmation, keeps yours for
undo, and can copy the code. Click, d-pad / A / B, and the Wii pointer all
reach it.

Presets in the editor: Default (the current bars), Classic CS, Dot,
Cross + dot, Circle, Tight green, Cyan gap, T-shape. The Kenney shapes stay
on the built-in image grid.

## Connection (everyone)

`status`, `ping`, `retry`, `disconnect`. `retry` and `disconnect` tell you to
leave from the pause menu. They do not drop a public match from the console.

## Player (local only)

`kill` and `explode` down the local player in a solo or host session. On a
dedicated server the client is told the server did not grant it.

## Camera

`F5` (`view_toggle`) switches between first person and an over-the-shoulder
third-person camera. `F6` (`shoulder_swap`) swaps shoulders. Aiming traces from
the camera to the crosshair, then the shot leaves the eyes, so the gun cannot
fire from a spot the body is not standing in. The camera pulls in against
walls. The full player body and its animations show while the camera has room.

Whether third person is allowed is a server setting for the server, the
playlist, or the match. It defaults to allowed on modes the server enables,
and any of those layers can force first person. A client that asks for third
person anyway is ignored and flagged. The server never reads a client camera
position, and it does not send enemies the player's eyes cannot see.
## View

`thirdperson` and `firstperson` move only the render camera. The server has to
allow it (`state.thirdPersonAllowed`, from `sv_thirdperson 1` on a private or
custom server). Ranked and public matchmaking force the camera back to the
eyes, and the menu hides the switch. `shoulder` swaps which shoulder the
camera sits on. Shots still leave the player's eye, not the camera.

## Cheat (`sv_cheats 1` or admin)

`noclip`, `god`, `buddha`, `notarget`,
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

`sv_cheats`, `sv_thirdperson`, `sv_gravity`, `sv_accelerate`, `sv_airaccelerate`, `sv_friction`,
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
