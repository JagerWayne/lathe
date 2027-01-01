# Lathe Sim audited against the CNC editor specification

Version 0.51. No code was changed. "Small / medium / large" is the size of the fix.

## Status (releases 0.52 to 0.57)

The tables below describe the app **before** these releases.

| Release | Done |
| --- | --- |
| 0.52 | I/K with R is an alarm, signed overcut and leftover score, chamfer neighbour check, frame time at maximum speed |
| 0.53 | G40/G41/G42, front or rear toolpost, chuck warning on load, G54 to G59, clearance and retract settings, bar size rounding, ISO insert fields and back-angle warnings, side view zoom, pan and snapping, timeline slider |
| 0.54 | G71/G72 Type II pockets, 0.002 mm arc tolerance, negative R limit |
| 0.55 | Smooth curve sections |
| 0.56 | Nose compensation in designer programs |
| 0.57 | Designer model in radius units |

Still open: shoulder crashes are only found while running (the load warning covers the chuck), and the simulator cuts the programmed path, so it does not show nose radius error. Nothing has been tried on a real lathe.

## The specification's own acceptance tests (section 10)

| Test | Result |
| --- | --- |
| Arc I is a radius in diameter mode | **Pass.** The app is always in diameter mode (Fanuc style); it has no G7 word. |
| R0.8 convex and concave arc compensation | **Fail.** No nose radius compensation. |
| 45° chamfer compensation | **Fail.** Same cause. |
| G71 Type I reversal is rejected | **Pass.** Alarm 064, not PS0329. |
| G71 Type II pocket is accepted | **Fail.** Alarm 065: the first block must move X only. |
| G42 on the contact move is flagged | **Fail.** G41 and G42 are rejected everywhere (alarm 010). |
| Chuck collision marks the toolpath invalid | **Partly.** The run stops, but loading the program raises no warning. |
| Zoom anchored at the cursor | **Fail.** The 2D views do not zoom. |

## Mismatches

### G-code (sections 2 and 4.3)

| Finding | Effect | Fix |
| --- | --- | --- |
| A block with both I/K and R is accepted; I/K is silently ignored (`js/gcode/interpreter.js:659`). | A typing mistake cuts a different arc with no warning. | Small |
| Arc radius tolerance is 0.02 mm, not 0.002 mm (`config/gcode.json`). | Slightly wrong arcs are accepted. | Small, see note 1 |
| Negative R has no 359.999° upper limit. | Very minor. | Small |
| G71 and G72 Type II (pockets) are not supported. | Pockets cannot be roughed with one cycle. | Large |
| No front / rear toolpost setting. | G02/G03 follow the standard definition for one mounting only. | Medium |

Pass: G18 at startup, Z and X directions, X diameter, I radius, K, mixed blocks such as `G01 U0.002 Z-2.5`, G96 with tool offset, G20/G21, arcs with neither I/K nor R rejected.

### Tools and compensation (sections 5 and 6)

| Finding | Effect | Fix |
| --- | --- | --- |
| No G41 / G42, and tip codes are stored but not used. | Programs with compensation do not run. | Large |
| Tools have a nose radius and tip number only: no ISO shape, nose angle, clearance or front/back angle. | A real insert cannot be described. | Medium |
| No check of the profile slope against the tool's back angle. | A shoulder the holder cannot reach shows up only as a crash in the run. | Medium |
| The part designer's program has no compensation, and the simulator cuts with a sharp insert. | On a real lathe, chamfers and curves can be off by up to the nose radius. The simulator does not show it. | Large (with G41/G42) |

### Stock, collisions, simulation (sections 3 and 8)

| Finding | Effect | Fix |
| --- | --- | --- |
| A chuck crash is found only while running, not at load. | No warning before Start. | Medium |
| The score loses the sign of the error. | Overcut and leftover look the same. | Small |
| Rapids are checked against stock every 0.3 mm. | A very thin feature could be skipped. | Medium |
| At maximum speed a frame takes about 12 ms, up to 18 ms. | Some stutter on the screen. | Small |
| Only G54 can be set from the screen. | G55 to G59 raise alarm 029. | Small |
| No user settings for safe Z, clearance or retract radius; no stock rounding to bar sizes. | Fixed values are used. | Medium |
| No timeline scrubbing (only run-to-line). | Cannot drag back through a cut. | Medium |

Pass: chuck keep-out is a hard collision, the full tool shape is swept while cutting, results do not depend on playback speed.

### Editor (sections 4 and 7)

| Finding | Effect | Fix |
| --- | --- | --- |
| The design is stored in diameters; the simulator stores radii in cm. | A risk of unit mistakes, no bug found. | Large to change |
| Chamfer and fillet size is checked against their own part, not the neighbour. | Rare odd shapes. | Small |
| No view matrix, zoom, pan or vertex snapping in the 2D side view. | Fine corners are hard to edit there. | Medium |
| No B-spline segments. | None for turning as it is used now. | Medium |

Most of section 7 assumes a 2D drawing canvas. The app's designer is a list of cards with a 3D view, as asked for earlier, so much of that section does not apply.

## Where the specification needs care

1. **Arc tolerance:** 0.002 mm and 0.0002 in are not the same size (0.0002 in is about 0.005 mm). Programs round to 0.001 mm, so 0.002 mm is tight and could reject programs that run today.
2. **Tip codes:** the specification calls 5 and 7 reserved. In the Fanuc chart as I remember it, 5 to 8 are all real positions on the axes. Check your control's manual before this is built.
3. **Alarm numbers:** PS0329 was not verified. "A G71 profile alarm" is a safer requirement.
4. **Chamfer numbers:** 0.469 mm and 0.937 mm are correct.

## Suggested order

1. Small fixes: I/K with R, signed overcut and leftover score, neighbour check for chamfers, frame time at maximum speed.
2. Warn about chuck and shoulder crashes when a program is loaded.
3. G41 / G42 with tip codes, then tool angles and the back-angle check.
4. G71 / G72 Type II.
5. Skip unless wanted: a 2D CAD canvas, B-splines, changing the internal units.

## How this was checked

Four parallel reviews of the code with small probe programs. The main findings (I/K with R, tolerance, G42, Type II) were confirmed again with one more probe. Some items were judged from reading the code only: ID and undercut cutting, and parts of the editor.
