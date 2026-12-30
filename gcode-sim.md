# Lathe G-code simulator: plan

Status: plan only. Nothing in this file is built.
Researched on 30 December 2026.

Marks used in this file:

- **[S]** = seen in an online source (sometimes only in a search summary).
- **[C]** = unconfirmed. It comes from general knowledge. Check it in a Fanuc manual before you build it.

---

## 1. Goal

Run real lathe programs inside this app, on a phone, with the same machine, tools, material and collision checks that manual turning uses.

A user must be able to:

1. Write or load a program.
2. Set the stock, the tools and the work zero.
3. Check the program without cutting.
4. Run it with real operator controls.
5. See the finished part, measure it and export it.
6. Understand every error in plain language.

Not part of the first release: live tooling, C axis, Y axis, sub spindle, bar feeder, probing, CAM.

---

## 2. What existing simulators do

| Product | Type | Strong points | Weak points |
|---|---|---|---|
| CIMCO Edit | Windows, paid | Backplot runs both directions, jumps to next tool, pass or move, measures distances [S] | Windows only, machine simulation costs extra [S] |
| Vericut | Industrial, paid | Trusted material removal, logs gouges and collisions [S] | Hard setup for beginners [S] |
| Fanuc CNC Guide | Paid | Behaves like the real control [S] | Price on request, PC only [S] |
| Haas control graphics | On the machine | Dry check without axis motion, single block inside it [S] | Needs the machine |
| Swansoft SSCNC | Windows | Many real control panels [S] | Weak documents [S] |
| CNC Simulator Pro | Windows, paid | Mill and lathe, learning centre [S] | User reports of wrong taper and false limit errors (2015) [S] |
| LinuxCNC AXIS | Free, Linux | Step, pause, run from line, block delete, overrides [S] | Its own cycle syntax; preview shows the path only [C] |
| CAMotics | Free | Good scrubbing | **No lathe simulation** [S] |
| NC Viewer | Web, free | Fast editor with 3D path [S] | Path only, no lathe stock [C] |
| EngineersHQ lathe sim | Web, free | Timeline scrub, live readout, stock setup [S] | Skips G71-G76, no nose radius, no offsets [S] |
| MechSimulator | Web, free | Lessons, G70/G71/G76, CSS with clamp [S] | No nose radius, no subprograms, M00/M01 do not stop [S] |
| CNC Lathe Simulator (iOS) | App | File manager, tool editor, block by block [S] | Small rating count, asks for keyboard and macros [S] |
| CNC Simulator (Android) | App | Very popular [S] | Crash reports, hard to start, ads [S] |
| ismael-figueiredo/cnc-simulator | Open source | 4 control dialects, nose radius, control-style alarms [S] | **GPL-3.0: study it, do not copy its code** |

### Common failures that we must avoid

1. A cycle is skipped or simplified without a clear message.
2. Nose radius is ignored, so chamfers and tapers look correct but are wrong.
3. Block delete, M00 or M01 do nothing.
4. An unsupported code is drawn wrong instead of rejected.
5. Errors have no line number and no explanation.
6. The app crashes or is hard to use on a phone.

### Our advantages

This app already has 3D material removal, collision checks, spindle load, stall, chatter, materials, a tool library, a cut-part export and movable widgets. No surveyed web product combines these with a G-code interpreter.

---

## 3. Controls dialect

**Decision: Fanuc lathe, G-code system A, as the only dialect in release 1.**

Reasons: it is the most common teaching dialect, and it uses X/Z with U/W.

Later, add each other dialect as a data file in `config/gcode/`:

| Function | Fanuc A | Fanuc B | Fanuc C | Haas | LinuxCNC |
|---|---|---|---|---|---|
| Single thread pass | G32 | G33 | G33 | G32 | G33 |
| Turning cycle | G90 | G77 | G20 | G90 | none |
| Threading cycle | G92 | G78 | G21 | G92 | G76 only |
| Facing cycle | G94 | G79 | G24 | G94 | none |
| Speed clamp | G50 S | G92 S | G92 S | G50 S | G96 D |
| Feed per minute / per revolution | G98 / G99 | G94 / G95 | G94 / G95 | G98 / G99 | G94 / G95 |
| Absolute / incremental | X Z / U W | G90 / G91 | G90 / G91 | X Z / U W | G90 / G91 |
| Inch / millimetre | G20 / G21 | G20 / G21 | G70 / G71 | G20 / G21 | G20 / G21 |

GRBL lacks most lathe cycles [S]. LinuxCNC G70-G72 and G76 use their own words, so they need their own expander [S].

---

## 4. Program format

- `%` starts and ends a file. `O1234` is the program number.
- `N10` is an optional block number. `;` ends a block in Fanuc listings. A new line also ends a block.
- `( comment )` is a comment.
- `/` at the start of a line is block delete. The line is skipped while the switch is on.
- X is a **diameter**. U is an incremental diameter. Z and W are lengths.
- X with W (or U with Z) in one block is allowed.
- F is mm per revolution (G99) or mm per minute (G98). In thread cycles, F is the lead.
- Decimal point: on some controls `X100` means 0.100 mm [C]. Add a setting. Default: `X100` = 100 mm, with a warning.
- One M code per block by default. Warn on 2 or more.
- Two codes of the same modal group in one block: alarm.

---

## 5. G codes

Release numbers: **R1** = first release, **R2** = second, **R3** = third.

### 5.1 Motion

| Code | Syntax | Behaviour | Release |
|---|---|---|---|
| G00 | `G00 X(U) Z(W)` | Rapid. Draw as a dashed line. Alarm if the tool touches stock. | R1 |
| G01 | `G01 X Z F` | Straight cut. Both axes move together. | R1 |
| G02 / G03 | `G02 X Z R F` or `I K` | Arc clockwise / counter-clockwise in the XZ plane. I is a **radius** value, K is in Z. | R1 |
| G04 | `G04 X1.0` / `U1.0` / `P1000` | Dwell in seconds or milliseconds. | R1 |
| `,C` `,R` | after G01 | Automatic chamfer or corner radius. | R2 |
| G32 | `G32 X Z F` | One threading pass locked to the spindle. Feed override and feed hold do nothing during the pass. | R2 |

Arc rules:

- R positive: arc of 180 degrees or less. R negative: more than 180 degrees [C].
- If start radius and end radius differ by more than the tolerance, raise alarm 020.
- The app has a rear tool post view and a front tool post machine. **Define the arc direction with a test part before release**, and show it in the help page.

### 5.2 Setup and modes

| Code | Behaviour | Release |
|---|---|---|
| G18 | XZ plane. Always on. G17/G19: alarm. | R1 |
| G20 / G21 | Inch / millimetre. Must come before the first move. | R1 |
| G28 `U0 W0` | Return to machine zero through the given point. Warn on `G28 X0 Z0`: it moves through work zero. | R1 |
| G30 | Second reference point. | R3 |
| G40 / G41 / G42 | Nose radius compensation off / left / right. See 5.5. | R2 |
| G50 `S` | Maximum spindle speed for G96. | R1 |
| G50 `X Z` | Set the work coordinate (old style). | R2 |
| G52 / G53 | Local shift / move in machine coordinates for one block. | R2 |
| G54 - G59 | Work offsets. | R1 |
| G96 `S` | Constant surface speed in m/min. `rpm = 1000 x S / (pi x D)`, limited by G50 S and the gear. | R1 |
| G97 `S` | Fixed rpm. | R1 |
| G98 / G99 | Feed per minute / per revolution. | R1 |

### 5.3 Single cycles (Fanuc A, modal)

The cycle runs again for each new X or Z line. Another motion code cancels it.

| Code | Syntax | Path | Release |
|---|---|---|---|
| G90 | `G90 X(U) Z(W) R F` | Rapid in X, feed in Z, feed out in X, rapid back. R = taper. | R1 |
| G94 | `G94 X(U) Z(W) R F` | Rapid in Z, feed in X, feed out in Z, rapid back. | R1 |
| G92 | `G92 X(U) Z(W) R F` | Threading pass with pull-out. F = lead. | R2 |

### 5.4 Multiple repetitive cycles (two-line form)

The word layout is from a source [S]. The meaning of each word is unconfirmed [C].

**G71 — rough turning along Z**

```
G71 U2.0 R0.5            (depth per side, retract)
G71 P10 Q20 U0.4 W0.1 F0.25   (profile N10-N20, finish stock X diameter, Z)
```

- Type I: the first profile block moves X only. X and Z go one way only.
- Type II: the first profile block moves X and Z. Pockets are allowed [S].
- F, S and T inside P-Q are ignored during roughing.
- The first profile block must be G00 or G01 (alarm 065).
- Negative U = boring.

**G72 — rough facing along X**: `G72 W R` then `G72 P Q U W F`. The first profile block moves Z only.

**G73 — pattern repeat**: `G73 U W R` then `G73 P Q U W F`. U and W are the total relief. R is the number of passes.

**G70 — finish**: `G70 P10 Q20`. Uses the F, S and T inside the profile. Returns to the start point.

**G74 — face grooving and peck drilling**

```
G74 R0.5                          (retract per peck)
G74 X(U) Z(W) P Q R F             (P = X shift in microns, Q = Z peck in microns)
```

**G75 — outside and inside grooving, parting**: same layout as G74, with the pecks in X.

**G76 — multi-pass threading**

```
G76 P011060 Q100 R0.05            (01 spring pass, 10 pull-out, 60 degrees; min depth; finish stock)
G76 X17.546 Z-30.0 P1227 Q350 F2.0   (thread depth, first pass depth in microns; lead)
```

Depth of pass n = Q x sqrt(n), never less than the minimum depth [C].

Releases: G70, G71 type I in **R1**. G72, G75, G76 in **R2**. G71 type II, G73, G74 and the one-line Haas forms in **R3**.

### 5.5 Nose radius compensation (R2)

- Needs the nose radius R and the tip number T from the tool offset.
- The first move after G41/G42 builds up the offset. It must be G00 or G01 (alarm 034).
- G71 and G72 rough without compensation. G70 applies it [C].
- Tip numbers 0-9 follow the Fanuc diagram. **Confirm the diagram before building** [C]. Typical: outside turning toward the chuck = 3, boring toward the chuck = 2.
- Today, the carbide nose radius is part of the tool shape. The interpreter must treat the programmed point as the imaginary tip.

### 5.6 Codes that raise a clear message

Any other code raises alarm 010 with the line number, the code and a reason. Never skip a code silently.

---

## 6. M, T, S and F

| Code | Behaviour | Release |
|---|---|---|
| M00 | Stop. Cycle start continues. | R1 |
| M01 | Stop only if "Optional stop" is on. | R1 |
| M02 / M30 | End. M30 also rewinds. | R1 |
| M03 / M04 / M05 | Spindle forward / reverse / stop. Wait until the spindle reaches speed. | R1 |
| M08 / M09 | Coolant on / off. | R1 |
| M10 / M11 | Chuck clamp / open (only shown). | R3 |
| M21 / M22 | Tailstock forward / back. | R3 |
| M23 / M24 | Thread pull-out on / off. | R3 |
| M41 / M42 | Low / high gear. | R1 |
| M98 `P L` / M99 | Call subprogram / return. | R3 |

**T codes**: `T0101` = tool station 01 with offset 01. `T0100` cancels the offset. The app has no turret, so a tool change moves to a safe position, checks collisions, swaps the tool and shows its name.

---

## 7. Tools, offsets and stock

### Tool table (new)

| Field | Example |
|---|---|
| Station | 1 |
| App tool | `turnRH` |
| Size | 0.8 |
| Geometry X, Z | 0.000, 0.000 |
| Wear X (diameter), Z | 0.000, 0.000 |
| Nose radius R | 0.8 |
| Tip number | 3 |

- Applied offset = geometry + wear.
- "Measure": the user touches the part, types the measured diameter and the app computes the offset.
- Defaults come from `config/gcode.json`. Changes are saved with the project.

### Work zero

- Default: the finished end face. Z is negative toward the chuck.
- "Set zero here" uses the current position.
- G54-G59 and one common shift.

### Stock

- Read a setup comment, for example `(STOCK D40 L80 ALU)`.
- If it is missing, offer "Fit stock to program".
- Show the chuck, the grip length and the free length. Warn if the free length is more than 3 times the diameter without tailstock support.

---

## 8. Operator controls

### Modes

| Mode | Purpose |
|---|---|
| EDIT | Change the program |
| AUTO (MEM) | Run the program |
| MDI | Type and run a few blocks |
| JOG / HANDLE | Move by hand (current dials) |
| REF | Return to machine zero |

### Run controls

| Control | Behaviour |
|---|---|
| Cycle Start | Runs or continues |
| Feed Hold | Axes stop. The spindle keeps turning [S] |
| Reset | Stops, spindle and coolant off, clears alarms, rewinds |
| E-stop | Stops everything and latches (exists) |
| Single Block | Stops after each block [S] |
| Optional Stop | Enables M01 |
| Block Skip | Skips lines that start with `/` [S] |
| Dry Run | Uses a fixed fast feed instead of F. No coolant. Collisions still checked [S] |
| Machine Lock | Positions count, axes do not move [S] |
| Graph (check) | Draws the path and the result without motion |

### Overrides

| Override | Steps |
|---|---|
| Feed | 0-150 % in steps of 10 % [C] |
| Rapid | F0, 25, 50, 100 % [C] |
| Spindle | 50-120 % in steps of 10 % [C] |

Threading ignores feed override and feed hold until the pass ends [C].

### Simulation-only controls (clearly separate from machine controls)

- Speed: 0.25x, 1x, 2x, 5x, 10x, maximum.
- Timeline with scrub, step back and "show finished part".
- Run to line. Breakpoints on lines. (No surveyed product confirms breakpoints.)
- Jump to next tool or next cycle.

### Readout pages

- Position: absolute, relative (can be zeroed), machine, distance to go.
- Program: current block, next block, active modal codes.
- Offsets: geometry, wear, work offsets.
- Messages: alarm history.
- Time: run time, estimated cycle time.

---

## 9. Phone screen design

### Layout

- **Run view**: 3D machine at the top. A program strip with 3 lines (previous, current, next). A control bar at the bottom.
- **Edit view**: full-height editor. A small 2D path preview above it.
- **Check view**: large 2D XZ path with stock. Tap a move to jump to its line. Tap a line to show its move.

### Editor

- Line numbers, colour by word type, current line mark, error mark with message.
- A G-code keypad: G, M, X, Z, U, W, R, F, S, T, digits, `.`, `-`. The system keyboard stays closed unless the user asks.
- Tap a word to see its meaning and units.
- Find and replace, renumber N, undo and redo, autosave.
- Open and save `.nc` and `.txt` files. Include sample programs.

### Widgets

Add these to the existing widget menu, in a new **Program** setup:

`Cycle Start`, `Feed Hold`, `Single Block`, `Optional Stop`, `Dry Run`, `Reset`, `Feed override` lever, `Spindle override` lever, `Block readout`, `Position readout`.

All of them must support hold settings, size, lock and Reposition, like today's widgets.

While a program runs, lock the manual dials, the tool menu, stock changes and swivel.

---

## 10. How it fits the current code

### Warning: the names in the code are swapped

| Lathe meaning | Code field | Conversion |
|---|---|---|
| Z (length, mm from the chuck face) | `state.carriageX` (cm) | `Z = carriageX x 10` |
| X (diameter, mm) | `state.carriageZ` (cm, **radius**) | `X = carriageZ x 20` |

One unit is 1 cm. Travel: Z 0-280 mm, X 0-200 mm diameter. X cannot go below 0.
Put the conversion in one module. No other file may convert.

### Changes that must come first

1. **Cutting depends on the frame rate.** `applyCutting` in `js/sim/cutting.js` limits removal once per frame. A fast feed or deep pass can leave material behind without a message. A program run needs a fixed time step (for example 1/120 s) and repeatable removal. Too much depth must raise load or an alarm, not leave material.
2. **Program feed.** `feedPerRev()` only knows the power feed rate. Load and finish need the programmed F.
3. **Rapid into stock.** `G00` through stock cuts today without an alarm. Add the check.
4. **Space bar.** `js/input/keyboard.js` triggers E-stop for Space even inside a text field. Fix this before there is an editor.
5. **Tool and tailstock selectors** are private in `js/ui/panels.js`. Export them.
6. **Input lock** at `panels.requestPose`, the single entry for manual movement.
7. **Undo** groups by wall clock. Group one program run or one block instead.
8. **Project save** accepts only listed fields (`projectFields` in `js/modules/export.js`). Add program, tool table and offsets. Old projects must still load.

### What the simulator reuses

| Need | Existing part |
|---|---|
| Collision | `getCollision`, `enforceCollisions` in `js/sim/collision.js` |
| Material removal | `js/sim/cutting.js`, `js/workpiece/profile.js` |
| Tool shapes | `getMountedToolSpec` in `js/sim/tools.js` |
| Spindle, gear | `setPower`, `setRpm`, `setGear` in `js/ui/panels.js` |
| Load and stall | `js/sim/load.js` |
| Parting and cut part | `js/sim/cutting.js`, `js/ui/cut-part.js` (pause the program while it asks) |
| Drilling | tailstock bits (on the axis only) |
| 2D view for the path | `js/ui/pip.js` |

### Known limits of the model

- The part is a solid of revolution with 399 slices: 0.13-0.63 mm in Z. Very fine grooves and fine threads are approximate.
- Threads are surface shading. They are not in the STL file.
- There is no turret drill. `G74` drilling on the axis must drive the tailstock.
- A boring bar needs a hole of at least 7 mm diameter and limits the radial bite to 4 mm.

---

## 11. Architecture

```
program text
  -> lexer        words and comments, with line and column
  -> parser       blocks, modal groups, syntax errors
  -> interpreter  offsets, units, modes, cycles, compensation
  -> motion list  {type, from, to, centre, feed, spindle, tool, sourceLine}
  -> executor     fixed time step: pose, spindle, tool, coolant
  -> machine      collision, cutting, load (existing code)
  -> views        3D, 2D path, readouts, editor mark
```

Rules:

- The lexer, parser and interpreter do not use the page or the 3D scene. They run in Node for tests.
- Expand every cycle into plain moves before the run. Each move keeps its source line.
- Check mode runs the same executor on a copy of the stock, without drawing.
- Scrubbing restores stock snapshots taken every 20 blocks, then replays.

### New files

```
js/gcode/lexer.js  parser.js  interpreter.js  cycles.js  arcs.js  comp.js  alarms.js
js/sim/executor.js          state: idle, running, hold, single, stopped, alarm
js/sim/machine-control.js   one interface for spindle, tool, coolant, pose
js/scene/toolpath.js        path lines in 3D
js/ui/gcode-editor.js  gcode-run.js  gcode-check.js  gcode-offsets.js
js/project/program-files.js
config/gcode.json           rapids, limits, tool table, samples, keypad
config/gcode/fanuc-a.json   dialect: codes, groups, alarm texts
```

All settings stay in `.json` files, as the rest of the app does.

---

## 12. Errors and alarms

Each message shows: number, line, the word that failed, what happened and how to correct it.

| Number (Fanuc PS [S]) | Meaning |
|---|---|
| 004 | A letter or number is in the wrong place |
| 005 | A letter has no number |
| 010 | G code not supported |
| 011 | Feed is zero or missing |
| 020 | Arc radius error |
| 029 / 030 | Wrong offset value or offset number |
| 034 | Arc in the compensation start or cancel block |
| 041 | Compensation would cut into the part |
| 059 / 060 | Program or block number not found |
| 065 | First profile block is not G00 or G01 |
| 066 | Code not allowed inside a cycle profile |
| 076 / 077 / 078 | Missing P, too deep subprogram, number not found |

Own checks (not Fanuc numbers):

- Rapid into stock.
- Tool, holder, saddle or tailstock collision.
- Feed with the spindle stopped.
- Position outside travel.
- Spindle speed above the chuck limit.
- Depth of cut above the tool or material limit.
- Motor stall.
- Thread pitch times rpm above the axis limit (24 000 mm/min today).

---

## 13. Phases and acceptance tests

| Phase | Content | Done when |
|---|---|---|
| 0. Foundations | Fixed time step, repeatable cutting, program feed, rapid alarm, space bar fix, control interface | The same moves give the same part at 20, 60 and 120 frames per second, within 0.02 mm |
| 1. Interpreter | Lexer, parser, G00-G04, G18, G20/21, G28, G50, G54-59, G90, G94, G96-G99, M, T | 100 % of the Node tests for words, modes, arcs and alarms pass |
| 2. Run | Executor, Cycle Start, Hold, Reset, Single Block, Optional Stop, Block Skip, overrides, editor, keypad, files | A sample turning program makes diameter 40.00 ± 0.1 mm on a phone screen |
| 3. Check | 2D path, check mode, line-to-path links, timeline, tool table and offsets | Every alarm points to the correct line |
| 4. Cycles | G70, G71 I, G72, G75, G76, G92, G32, nose radius | Cycle moves match hand-calculated points within 0.01 mm |
| 5. Depth | G71 II, G73, G74, subprograms, macros, Haas dialect, lessons | Sample library runs without alarms |

Tests:

- Unit tests with `node --test` on `js/gcode/`.
- Playwright tests that load a program, run it and check diameters at fixed Z positions.
- Crash programs that must stop with the correct alarm.
- A check that manual turning, handheld tools and power feed behave as before.

Each release raises the version in `config/version.json`.

---

## 14. Risks

| Risk | Effect | Action |
|---|---|---|
| A user trusts the simulator for a real machine | Crash and injury | Show "Training simulator. Verify on your machine." Never claim that a program is safe. |
| Unconfirmed Fanuc details | Wrong training | Confirm every [C] item in a manual before its phase |
| Arc direction or tip number mirrored | Wrong shapes | Build reference parts and check them first |
| Slow phone | Run takes longer than real time | Show the simulated time; allow lower detail |
| Small screen | Controls cover the part | Separate Run, Edit and Check views |
| Copying GPL code | Licence conflict | Write our own code |

---

## 15. Decisions for the owner

1. Dialect first: Fanuc A (recommended) or Haas?
2. Start with phase 0 and 1, or a smaller demo (G00, G01, G02, G03 only)?
3. Keep the front tool post view as the default for programs?

---

## 16. Sources

- https://www.cimco.com/software/cimco-edit/
- http://www.cimco.com/documentation/online/cimco_edit/v7/en/TabBackplot.html
- https://cgtech.com/vericut-verification
- https://www.g2.com/products/vericut/reviews
- https://www.fanucamerica.com/products/software/cnc/cnc-guide-2
- http://www.swansc.com/en/products/SSMAC.html
- https://cncsimulator.freshdesk.com/support/solutions/articles/12000101844-cnc-simulator-pro-overview
- https://linuxcnc.org/docs/html/gui/axis.html
- https://linuxcnc.org/docs/html/gcode/g-code.html
- https://camotics.org/gcode.html
- https://ncviewer.com/
- https://www.engineershq.co.nz/cnc-lathe-g-code-simulator
- https://mechsimulator.com/tools/cnc-gcode/
- https://github.com/ismael-figueiredo/cnc-simulator
- https://apps.apple.com/us/app/id1499085878
- https://www.appbrain.com/app/cnc-simulator-lite/com.virtlab.cncsim_free
- https://www.cnccookbook.com/CCCNCGCodeRefTurn.html
- https://www.mentorcnc.com/en/fanuc-g-m-code-list/
- https://www.helmancnc.com/fanuc-g-code-list/
- https://raw.githubusercontent.com/gnea/grbl/master/README.md
- https://web.mae.ufl.edu/designlab/TA/Manuals/Haas%20Lathe%20G&M%20Code%20Card.pdf (2002)
- https://www.mentorcnc.com/en/fanuc-ps-alarm-codes-list/
- http://cncprograming.blogspot.com/2011/07/multiple-repetitive-cycle-fanuc-mazak.html
- https://industrialmonitordirect.com/blogs/knowledgebase/configuring-tool-nose-radius-compensation-on-fanuc-5t-control
- https://touchfusionauto.com/fanuc-0i-mf-operator-panel-explained/
