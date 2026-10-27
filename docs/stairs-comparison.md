# Stair movement compared with two Godot Source ports

Compared at cod.city `131ecba` (sv_stepsize 18, step up and down, flat landings clear downward speed, eye easing on steps).

References, read for behaviour only:

- [atlrvrse/GodotSourceEngineMovement](https://github.com/atlrvrse/GodotSourceEngineMovement) has no licence file. The movement script also says it was taken from Valve's Source SDK, which is not MIT or CC0. Nothing was copied.
- [lunaticreisen/godotsourcemovement](https://github.com/lunaticreisen/godotsourcemovement) is MIT. The stair ideas below were reimplemented in `web/game/kino-pmove.mjs`. No GDScript was copied.

Units are not the same. Ours are CoD/Source hammer units. Lunatic's step values are metres. Atlrvrse's `ply_stepsize` is declared as 16 and never read.

| | cod.city | atlrvrse | lunatic |
| --- | --- | --- | --- |
| Step height | `sv_stepsize` 18. Prone climb is capped at 10. Crouch uses 18. | `ply_stepsize` 16, unused. Floor snap is one unit along the floor normal. | `MAX_STEP_HEIGHT` 0.3. Crouch uses 0.6. |
| Step-up order | Slide forward, then from the start: up, forward, down. Keep the move that went farther in the horizontal plane. | No step-up trace. `move_and_slide_with_snap` only. | Before the slide: lift by twice the step, move the expected horizontal distance, trace down, then an ahead ray. |
| Step-down | While grounded, trace down by `sv_stepsize`. One extra tick after leaving the floor if vertical speed is not upward. | Snap of length 1 while on the floor. Snap cleared in the air and on jump. | If the previous frame was on the floor, vertical speed is not upward, and a ray below is walkable, snap down by about one step. |
| Slope vs stairs | Walkable at normal Z ≥ 0.7 (about 45.6°). A stair landing has to pass that. Steeper faces are not steps. | Floor max slope 45°. No separate stair test. | Same 45° check for stand and crouch. A steep ahead ray refuses the step. |
| Velocity on a step | Flat tread clears vertical speed, including an upward pop from the riser. Horizontal speed stays with the step. Ramps still use ProjectVelocity. | Godot slide result. Jump clears the snap so the body can leave the floor. | Position is moved. Vertical speed is left alone, so a step can bounce. |
| Airborne | No stair while falling. A jump can still catch a lip inside the jump height (CoD jump-step). | Snap is zero in the air. | Step-up only if on the floor or the previous tick already snapped. |
| Crouch | Same step height, shorter hull. Prone climb stays at 10. | Crouch only lerps the camera. | Crouch step is twice as tall. The ray offsets shift while crouched. |
| Ledges | Taller than `sv_stepsize` is a fall. A down-trace that hits a riser is retried from above the face. Unwalkable hits are not glued. | A drop taller than the 1-unit snap becomes a fall. | Tiny rises under 0.01 are ignored. Too-steep or too-high results are refused. |
| Camera | The view eases only the stair delta, clamped to 20 units, and catches up faster above 250 units/s. Ramps track the feet. Eye-height changes still ease on their own. | Crouch height lerps while grounded. No stair smoothing. | Head offset is saved across the snap, clamped, and moved back toward zero with speed. |

What we did not take: lunatic's taller crouch step (that would let a crouch climb past `sv_stepsize`), atlrvrse's 1-unit snap, and any stair while truly airborne beyond the existing jump-step. Slides that are still on the ground use the same step as walking. No movement cvar was renamed, and no new cvar was added. `sv_stepsize` is still the only step-height control.
