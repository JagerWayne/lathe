# Lathe G-code simulator: plan

Status: first release built in version 0.6 (G-code tab). Version 0.7 added C axis and live tool codes (section 17 and gears.md). The rest of this file is the plan and reference; where the two differ, the app is what counts.

**Built**

- Fanuc A programs: G00-G04, G18, G20/G21, G28, G32, G50, G54-G59, G96-G99, single cycles G90/G92/G94, repetitive cycles G70, G71, G72, G75, G76.
- C axis and live tools: M154/M155, M133/M134/M135, C and H words, G28 H0, G98 milling, G83, G87, G80, G12.1/G13.1, G07.1 and G17/G19. See section 17.
- Subprograms: M98 and M99.
- M00, M01, M02, M30, M03-M05, M08/M09, M41/M42, and T words with a tool table and work offsets.
- Cycle Start, Feed Hold, Reset, Single Block, Optional Stop, Block Skip, Dry Run, run to a line, feed, rapid and spindle override, simulation speed.
- Editor with keypad, samples, .nc open and save, renumber, find, 2D path view, run view and widgets.
- Errors with line numbers. Alarms for rapid into stock, collision, stall and travel limits.

**Not built**

- Nose radius compensation (G40 is accepted, G41/G42 are rejected).
- G73, G74, G34, tapping and boring cycles G84, G85, G88 and G89.
- G09, G10, G22/G23, G27, G30, G52, G53.
- Chamfer and corner rounding words (`,C` `,R`), macros and variables.
- Other dialects (Fanuc B/C, Haas, LinuxCNC), timeline scrubbing, lessons.
- The reference values marked [C] are still unconfirmed against a Fanuc manual.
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

Not part of the first release: live tooling, C axis, Y axis, sub spindle, bar feeder, probing, CAM. Version 0.7 later added live tools and the C axis (section 17).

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

Section 16 explains what each code does on a lathe.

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

- R positive: arc of 180 degrees or less. R negative: more than 180 degrees, up to 359.999 degrees; a longer sweep raises alarm 020 [C].
- If start radius and end radius differ by more than the tolerance, raise alarm 020. The tolerance is 0.002 mm (0.0002 in in G20 mode). A program rounded to 0.001 mm can, in the worst case, be off by about 0.0022 mm with I and K; R arcs are not affected.
- The app has a rear tool post view and a front tool post machine. **Define the arc direction with a test part before release**, and show it in the help page.

### 5.2 Setup and modes

| Code | Behaviour | Release |
|---|---|---|
| G18 | XZ plane, the default. G17 and G19 are accepted since version 0.7 (section 17). | R1 |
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
- Type II: the first profile block also moves Z (for example `G00 X40. W0.`). Pockets are allowed [S]. Z may not turn back.
- F, S and T inside P-Q are ignored during roughing.
- The first profile block must be G00 or G01 and must move X (alarm 065).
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
| M98 `P L` / M99 | Call subprogram / return. Built in 0.7. | R3 |
| M154 / M155 | C axis engage / release. Built in 0.7. | 0.7 |
| M133 / M134 / M135 | Live tool forward / reverse / stop. Built in 0.7. | 0.7 |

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

One unit is 1 cm. Travel: Z 0-280 mm, X 0-200 mm diameter. Today X cannot go below 0. Facing needs a small travel past centre (see the list below).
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
9. **Travel past centre.** Allow X down to -4 mm diameter. A facing cut ends past centre, as in the example in section 16.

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

- The part has 399 slices: 0.13-0.63 mm in Z. Very fine grooves and fine threads are approximate. Live tools can also cut flats, holes and teeth (version 0.7).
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

## 16. G-code reference for lathes

This section explains what each code makes the machine do. The dialect is Fanuc lathe, G-code system A.

**Read this first.**

- Every statement here is **[C]** unless it carries **[S]**. Check it in the manual of the real machine.
- **[S]** means an online source says it. It does not mean that your machine does it.
- Do not run an example from this file on a real machine without a check by a qualified person.
- Machine builders change behaviour with parameters.

### 16.1 Basics

**View used in all diagrams** (rear tool post):

```
        X+ (diameter grows)
        ^
   chuck|#########
        |######### part
  ------+---------> Z+ (away from the chuck)
        |        Z0 = finished end face

  A = start point    ---> feed (cuts)    ...> rapid (does not cut)
```

A front tool post machine shows the mirror picture. The program stays the same.

**Diameter or radius**

| Value | Meaning |
|---|---|
| X, U | Diameter. `U-2.0` moves the tool 1 mm toward the centre. |
| Z, W | Length. |
| I, R (arc), R (taper in G90, G92, G76) | Radius. |
| G71 `U` in line 1 | Depth per side (radius). |
| G71, G72, G73 `U` in line 2 | Finish stock on the diameter. |
| G73 `U` in line 1 | Radius. |
| P and Q in G74, G75, G76 line 2 | Whole microns, no decimal point [S]. 1000 = 1 mm. X values are radius. |

**Modal and non-modal**

A modal code stays active until another code of the same group replaces it. A non-modal code works only in its own block.

| Group | Codes |
|---|---|
| 00 (non-modal) | G04, G09, G10, G27-G31, G50, G52, G53, G65, G70-G76 |
| 01 (motion) | G00, G01, G02, G03, G32, G34, G90, G92, G94 |
| 02 | G96, G97 |
| 05 | G98, G99 |
| 06 | G20, G21 |
| 07 | G40, G41, G42 |
| 09 | G22, G23 |
| 10 | G80-G89 |
| 12 | G66, G67 |
| 14 | G54-G59 |
| 16 | G17, G18, G19 |

Typical state at power-on: G00 or G01, G18, G21 (or the last unit), G40, G54, G80, G97, G99. Do not rely on it. Set the modes at the start of each program.

**Other dialects:** see the table in section 3. In systems B and C, many code numbers change [S].

### 16.2 Basic motion

#### G00: rapid move

- **Machine action:** the tool moves to the end point at the highest speed. It must not cut.
- **Block:** `G00 X(U)_ Z(W)_`. Values in mm (inch with G20).
- **Path:** many machines move each axis at its own speed. The path then has a bend. A parameter can make it straight.

```
                              A (start)
                           .
                        .      first X and Z move together
                     .
   B <. . . . . . .            then only the longer axis moves
   (end)
```

- **Modal:** group 01. G01, G02, G03 or another group 01 code cancels it.
- **Example:** `G00 X42.0 Z2.0` moves the tool 1 mm clear of a 40 mm bar, 2 mm in front of the face.
- **Mistakes:** a diagonal rapid that hits the part or tailstock. A wrong work offset. A missing decimal point. These usually cause a crash, not an alarm.
- **Use:** approach, retract, move to the tool change position.

#### G01: straight cut

- **Machine action:** both axes move together in a straight line at the feed rate F.
- **Block:** `G01 X(U)_ Z(W)_ F_`. F is mm/rev (G99) or mm/min (G98).

```
  turning (Z only)          facing (X only)     taper (X and Z)

  <--------- A              A                          A
                            |                        /
                            v                      /
                                                 B
```

- **Modal:** group 01.
- **Example:** `G01 Z-30.0 F0.25` cuts from the present position to Z-30. The tool advances 0.25 mm per spindle turn.
- **Extra words:** `,C2.0` adds a 2 mm chamfer and `,R2.0` a 2 mm corner radius between this move and the next.
- **Mistakes:** no F active (alarm PS0011 [S]). Spindle stopped with G99: the axes do not move. The next block needs a move for `,C` or `,R`.
- **Use:** all straight turning, facing, tapers and chamfers.

#### G02 and G03: arcs

- **Machine action:** the tool cuts a circle segment at feed F. G02 is clockwise and G03 is counter-clockwise, in the view above.
- **Block:** `G02 X(U)_ Z(W)_ R_ F_` or `G02 X(U)_ Z(W)_ I_ K_ F_`.
  - X, Z: end point (X is a diameter).
  - R: arc radius in mm.
  - I: X distance from the start point to the centre, as a radius value.
  - K: Z distance from the start point to the centre.

```
  turning toward the chuck (the tool moves right to left)

  G03: outside corner               G02: fillet into a shoulder

         .-------- B (end)          B (end, on the shoulder)
        /                           |
       |                             \
       A (start, on the face)         `-------- <--- A (start)
```

- G03: A is on the face. The tool goes up and around the corner to B, on the diameter.
- G02: the tool comes along the diameter from A and curves up into the shoulder.

- **Modal:** group 01.
- **Examples:**
  - `G03 X30.0 Z-5.0 R5.0` from X20 Z0 rounds the front corner of a 30 mm diameter.
  - `G02 X36.0 Z-40.0 R3.0` from X30 Z-37 makes a 3 mm fillet into a shoulder.
- **Mistakes:** G02 and G03 swapped. I given as a diameter. Start and end radius do not match (PS0020 [S]). Arc in the block that starts or cancels nose radius compensation (PS0034 [S]).
- **Use:** corner radii, fillets, ball shapes.

#### G04: dwell

- **Machine action:** the axes wait. The spindle keeps turning.
- **Block:** `G04 X1.0` or `G04 U1.0` (seconds), or `G04 P1000` (milliseconds, no decimal point).
- **Modal:** no.
- **Example:** `G04 P500` waits 0.5 s at the bottom of a groove.
- **Mistakes:** `P1.0` or a wrong unit. A very long dwell rubs the tool and hardens some materials.
- **Use:** clean a groove bottom, let coolant or a chuck act.

### 16.3 Setup, coordinates and modes

#### G09: exact stop

The axes stop fully at the end of this one block. This keeps a corner sharp. It is non-modal. Lathe programs use it rarely.

#### G10: write offsets from the program

- **Machine action:** no movement. The control changes stored offset values.
- **Block (tool offsets):** `G10 P_ X_ Z_ R_ Q_`. P is the offset number. P above 10000 means geometry (P10001 = geometry 1); smaller means wear [S]. R is nose radius, Q is tip number. U and W add to the value.
- **Block (work offsets):** `G10 L2 P1 X0 Z-50.0` sets G54. P2 is G55, and so on.
- **Modal:** no.
- **Mistakes:** X or Z replaces the value when you wanted to add. A wrong P changes another tool. Alarms PS0030-0032 cover bad numbers and values.
- **Use:** automatic offset correction and repeat setups. It is risky in training. Show each change to the user.

#### G17, G18, G19: working plane

G18 is the XZ plane and is the lathe default. G17 and G19 are for milling with live tools. This simulator accepts them since version 0.7. See section 17.9.

#### G20 and G21: units

- **Machine action:** none. G20 reads values in inches, G21 in millimetres.
- **Modal:** group 06. Put it in the first blocks, alone, before any move.
- **Mistakes:** an inch program in mm mode makes moves 25.4 times too small. The opposite makes them 25.4 times too large. Offsets may not convert.
- **System C** uses G70 and G71 [S].

#### G22 and G23: stored stroke limit

G22 turns on a forbidden zone that the machine will not enter. G23 turns it off. The machine builder sets the zone. An entry gives an overtravel alarm.

#### G27: reference position check

The tool moves to the given point, which should be machine zero. The control raises an alarm if it is not. It is rare in daily use.

#### G28: return to machine zero

- **Machine action:** 1) rapid to an intermediate point, 2) rapid from there to machine zero.
- **Block:** `G28 U_ W_`. U and W give the intermediate point from the present position.
- **Modal:** no.
- **Examples:**
  - `G28 U0` sends only X home.
  - `G28 W0` then sends Z home.
- **Mistakes:** `G28 X0 Z0` first moves to work zero, which is at the part. It crashes. Z first with the tool inside a bore also crashes.
- **Use:** program start, tool change, program end. Retract X first for outside work. Leave a bore in Z first.

#### G30: second reference position

It works like G28, but goes to a second stored point. P2, P3 or P4 select the point [S]. The builder often uses it as the tool change position. `G30 U0 W0` means the second point.

#### G50: speed limit, or coordinate setting

- **Speed limit:** `G50 S2500`. No movement. The spindle never exceeds 2500 rpm in G96 mode.
- **Coordinate setting (old style):** `G50 X_ Z_` declares that the present position has these values. Nothing moves.
- **Modal:** the block is non-modal. The limit stays stored until it is changed.
- **Mistakes:** no limit before G96: the chuck can reach a dangerous speed near the centre. `G50 X Z` at the wrong position shifts the whole program.
- **Use:** put `G50 S_` in every program that uses G96. Prefer G54-G59 to `G50 X Z`.
- **Other dialects:** systems B and C use G92 for both [S]. **In system A, G92 cuts a thread.**

#### G52: local shift

`G52 X_ Z_` moves the work zero temporarily. `G52 X0 Z0` removes the shift. It is useful for a repeated feature. A forgotten shift moves all later cuts.

#### G53: machine coordinates

`G53 X_ Z_` moves to a position measured from machine zero. It works in one block only. Use it with G00 for a fixed, safe tool change point. A positive or work value here can cause overtravel or a crash.

#### G54 to G59: work offsets

- **Machine action:** no movement by itself. The control measures X and Z from the selected stored zero.
- **Modal:** group 14.
- **Example:** `G54` then `G00 X42.0 Z2.0`.
- **Mistakes:** wrong offset selected. Offset not measured. Common (external) shift left from an earlier job. All can cause a crash without an alarm.
- **Use:** one offset for each chuck setup or part side.

#### G96 and G97: spindle speed mode

- **G96 S180:** constant surface speed. S is m/min (ft/min with G20). The rpm changes as X changes.
- `rpm = 1000 x S / (pi x D)`, where D is the present X diameter.
- At S180: 1432 rpm at 40 mm, 2387 rpm at 24 mm. The G50 limit and the gear cap the value.
- **G97 S800:** fixed 800 rpm.
- **Modal:** group 02.
- **Mistakes:** G96 without G50 S. A large S value left over after G96 to G97. G96 during threading spoils the pitch [S].
- **Use:** G96 for turning, facing, parting. G97 for threading [S], drilling and tapping.

#### G98 and G99: feed mode

- **G98:** F is mm per minute. **G99:** F is mm per spindle turn.
- **Modal:** group 05. G99 is normal on a lathe.
- **Mistakes:** `F150` in G99 means 150 mm per turn. `F0.2` in G98 barely moves.
- **Use:** G98 for moves with a stopped spindle, such as a bar pull. G99 for cutting.

### 16.4 Nose radius compensation: G40, G41, G42

The insert tip is round. The offset point is an imaginary sharp corner. On tapers, chamfers and arcs, the round nose then leaves a shape error.

- **G42:** the tool is on the right of the path, seen along the travel direction. Outside turning toward the chuck (rear tool post view).
- **G41:** the tool is on the left. Boring toward the chuck. Facing toward the centre.
- **G40:** off.
- **Data needed:** nose radius R and tip number (0-9) in the offset [S]. Typical tip: 3 outside turning, 2 boring. Check the diagram in the manual.
- **Machine action:** the first move after G41 or G42 slides the tool into the offset position. Later moves are shifted by the radius.
- **Block:** `G00 G42 X_ Z_`, then the cuts, then `G00 G40 X_ Z_`.
- **Modal:** group 07.
- **Mistakes:** start or cancel on an arc (PS0034 [S]). Start move shorter than the nose radius. Inside radius smaller than the nose radius (PS0041 [S]). Wrong tip number. No alarm may appear for a wrong tip number; the part is wrong.
- **Use:** finishing tapers, chamfers and radii. It does nothing for a straight diameter or a flat face.
- **In cycles:** G71 and G72 rough without it. G70 applies it.

### 16.5 Threading with G32 and G34

#### G32: one thread pass

- **Machine action:** the control waits for the spindle start mark. Then Z (and X) move exactly F mm per turn until the end point.
- **Block:** `G32 X(U)_ Z(W)_ F_ Q_`. F is the lead in mm. Q is an optional start angle in 0.001 degree for multi-start threads.
- **Modal:** group 01.
- **You program every move:** infeed, thread pass, pull-out and return.

```
G00 X23.1 Z6.0        (in to depth)
G32 Z-27.0 F2.0       (thread pass)
G00 X28.0             (out)
G00 Z6.0              (back)
```

- **Feed override and feed hold** do not act during the pass.
- **Mistakes:** G96 active. Changing rpm between passes. Too little run-in before the thread. Lead times rpm above the axis limit.
- **Use:** special threads, face threads, joined thread sections.

#### G34: variable lead thread

It works like G32, but the lead changes by the value K on each turn. It is an option on the control. It is rare.

### 16.6 Single cycles: G90, G92, G94

One block makes four moves. The tool ends at the start point A.

The cycle repeats when a later block gives a new X or Z value. Cancel it with another group 01 code, usually `G00`. A block with only M codes can also run the cycle again on some controls. So cancel it before other commands.

#### G90: turning cycle

1. Rapid in X to the cut diameter.
2. Feed in Z to the end.
3. Feed out in X to the start diameter.
4. Rapid in Z back to A.

```
   +<. . . . . . 4 . . . . . . A  (start)
   |                           .
 3 ^                           . 1
   |                           v
   +<----------- 2 ------------+
  Z end                   cut diameter
```

- **Block:** `G90 X(U)_ Z(W)_ R_ F_`. X, Z: the corner where move 2 ends. R: taper, radius value. F: feed.
- **Taper:** R = (diameter where move 2 starts - diameter where it ends) / 2. An outside taper with the small end at the face has a negative R.
- **Example** (bar 40 mm):

```
G00 X42.0 Z2.0
G90 X36.0 Z-30.0 F0.25    (first pass, 2 mm per side)
X32.0                     (second pass)
X30.0                     (third pass)
G00 X150.0 Z100.0         (cancels G90)
```

- **Taper example:** `G90 X30.0 Z-30.0 R-4.0 F0.25`. Move 2 starts at 22 mm diameter at Z2 and ends at 30 mm at Z-30.
- **Mistakes:** A too close to the stock. R calculated from Z0 instead of the start Z. Wrong sign of R. Depth too large in the first pass.
- **Use:** quick straight or taper turning and boring without a profile.

#### G94: facing cycle

1. Rapid in Z to the cut position.
2. Feed in X toward the centre.
3. Feed out in Z to the start Z.
4. Rapid in X back to A.

```
   +<. . . . . . 1 . . . . . . A  (start)
   |                           ^
 2 |                           . 4
   v                           .
   +------------ 3 ----------->+
  cut Z, X end
```

- **Block:** `G94 X(U)_ Z(W)_ R_ F_`. R: taper of the face, as a Z difference [S].
- **Example:**

```
G00 X42.0 Z2.0
G94 X10.0 Z-2.0 F0.15     (face a step down to 10 mm)
Z-4.0                     (second pass)
Z-5.0                     (third pass)
G00 X150.0 Z100.0         (cancels G94)
```

- **Mistakes:** confusing G94 here with feed per minute on a mill or in system B and C [S]. Start diameter inside the stock. Wrong R sign.
- **Use:** short, wide steps and face cleanup.

#### G92: thread cycle

1. Rapid in X to the pass diameter.
2. Thread feed in Z, with a short angled pull-out at the end.
3. Rapid out in X.
4. Rapid in Z back to A.

```
   +<. . . . . . 4 . . . . . . A  (start)
   .                           .
 3 .                           . 1
    \                          v
     +<--------- 2 ------------+
   pull-out               pass diameter
```

- **Block:** `G92 X(U)_ Z(W)_ R_ F_`. X: diameter of this pass. Z: thread end. R: taper, radius. F: lead in mm.
- **Example** (M24 x 2, outside diameter 23.8):

```
G97 S800 M03
G00 X28.0 Z6.0
G92 X23.1 Z-27.0 F2.0
X22.5
X22.1
X21.8
X21.65
X21.546
X21.546                   (spring pass, no extra depth)
G00 X150.0 Z100.0         (cancels G92)
```

- **Mistakes:** same X steps as in turning (too deep). No run-in. G96 active. G92 used to set a speed limit, as in system B or C.
- **Use:** threads where you choose each pass depth.

### 16.7 Multiple repetitive cycles: G70 to G76

These codes are non-modal. One command makes many moves. The tool returns to the start point A at the end.

G70-G73 read a **profile**: the blocks from number P to number Q. The profile describes the finished shape, from the start side to the end. G70-G73 cannot run in MDI (PS0067 [S]).

Common alarms [S]:

| Alarm | Cause |
|---|---|
| PS0061 | P or Q is missing. |
| PS0062 | Illegal value, for example zero depth. |
| PS0063 | The block with number P cannot be found. |
| PS0064 | The profile changes direction where the cycle does not allow it. |
| PS0065 | The first profile block is not G00 or G01, or has the wrong axis. |
| PS0066 | A code that is not allowed is inside the profile. |
| PS0069 | The profile ends with a chamfer or corner radius. |

Some older controls use a one-line format with other letters. Haas also differs [S].

#### G71: rough turning

```
G71 U(depth) R(retract)
G71 P_ Q_ U(finish X) W(finish Z) F_ S_ T_
```

- Line 1: U = depth per side, mm. R = retract distance, mm [S].
- Line 2: P, Q = first and last profile block numbers. U = finish stock on the diameter. W = finish stock in Z. F, S, T = used for roughing [S].

**Machine action (type I):**

1. Start at A, outside the stock. A sets the area to cut.
2. Move in X by one depth.
3. Feed in Z until the finish stock line.
4. Retract at 45 degrees by R.
5. Rapid back in Z to the start.
6. Repeat 2-5 until the profile is reached.
7. Make one pass along the whole profile, leaving the finish stock.
8. Rapid back to A.

```
                                                A (outside the bar)
   pass 1     /<--------------------------------+
   pass 2        /<-----------------------------+
   pass 3            /<-------------------------+
   pass 4                    /<-----------------+

   each pass stops at the finish stock line of the profile
   "/" = retract at 45 degrees, then rapid back to the right
```

- **Type I:** the first profile block moves X only. X and Z must each go one way only.
- **Type II:** the first profile block moves X and also has the other axis (Z), for example `G00 X40. W0.`. The profile may have pockets: X may turn back, Z may not. W (G71) or U (G72) is not applied to a profile with a pocket, and a warning says so [S].
- **Boring:** U in line 2 is negative. A is inside the hole.
- **Example:** see 16.10.
- **Mistakes:** A inside the stock or inside the profile. Positive U in a bore. A depth with a diameter value in line 1. F only inside the profile, so roughing uses an old F.
- **Use:** remove most material from a bar.

#### G70: finishing

- **Block:** `G70 P_ Q_`.
- **Machine action:** 1) rapid or feed to the profile start, 2) follow the profile once, 3) rapid back to A.
- F, S and T inside the profile apply [S]. Start from the same A as the roughing, or another safe point.
- **Mistakes:** wrong P or Q. A behind a shoulder, so the return move hits the part. No F in the profile.
- **Use:** after G71, G72 or G73, often with a finishing tool and G42.

#### G72: rough facing

```
G72 W(depth) R(retract)
G72 P_ Q_ U_ W_ F_ S_ T_
```

- Words are as in G71, but W in line 1 is the depth of each pass along Z.
- The first profile block moves Z only.
- **Machine action:** step in Z by W, feed in X toward the profile, retract at 45 degrees, rapid back in X. After the last step, follow the profile and return to A.

```
                                          . A
     p4      p3      p2      p1           .
     +<. . . +<. . . +<. . . +<. . . . . .     step W toward the chuck
     |       |       |       |
     v       v       v       v                 feed down in X
   ................ profile with finish stock ................
```

- **Example:**

```
G00 X42.0 Z2.0
G72 W2.0 R0.5
G72 P300 Q340 U0.2 W0.1 F0.2
N300 G00 Z-10.0          (Z only)
N310 G01 X30.0 F0.1
N320 X20.0 Z-5.0
N340 Z2.0
G70 P300 Q340
```

- **Mistakes:** X in the first block (PS0065). Profile written in the wrong direction. Long, thin tool loaded sideways.
- **Use:** short parts with a large diameter difference, such as discs.

#### G73: pattern repeat

```
G73 U(X relief) W(Z relief) R(passes)
G73 P_ Q_ U_ W_ F_ S_ T_
```

- Line 1: U = total X relief, radius. W = total Z relief. R = number of passes.
- Line 2: as in G71.
- **Machine action:** the tool cuts the whole profile shape several times. The first pass is shifted outward by the relief. Each pass is closer. The last leaves the finish stock. The tool then returns to A.

```
   pass 1   - - - - - -\ - - - - - - - -  A
   pass 2    - - - - - -\ - - - - - - -
   pass 3     ___________\_____________     (profile + finish stock)
```

- **Example** (casting with 3 mm extra per side, 1 mm per pass):

```
G00 X50.0 Z5.0
G73 U2.0 W1.0 R3
G73 P400 Q450 U0.4 W0.1 F0.2
```

Here U = extra material (3 mm) minus one depth of cut (1 mm).

- **Mistakes:** U set to the full excess or more, so passes cut air. U too small, so the first pass is too deep. Start point too close.
- **Use:** castings, forgings and pre-shaped parts. It wastes time on a plain bar.

#### G74: face grooving and peck drilling

```
G74 R(e)
G74 X(U)_ Z(W)_ P_ Q_ R(d) F_
```

- Line 1: R = retract after each peck, mm.
- Line 2 [S]:
  - X: diameter of the last groove position. Z: final depth.
  - P: shift in X between grooves, radius, microns.
  - Q: peck depth in Z, microns.
  - R: relief at the bottom, mm. Leave it out for drilling.
  - F: feed.

**Machine action:** feed Q in Z, back R(e), repeat to Z. Return to the start Z. Shift P in X. Repeat until X. Return to A.

```
  drilling on the axis

  Z end                                      A
    .                        <---------------+   peck 1, back R
    .              <---------------<             peck 2, back R
    .    <---------------<                       peck 3, back R
    <---------<                                  last peck to Z end
```

- **Examples:**

```
(drill 30 mm deep, 5 mm pecks)
G97 S800 M03
G00 X0 Z3.0
G74 R0.5
G74 Z-30.0 Q5000 F0.1

(face groove, 3 mm tool, from 30 mm to 20 mm diameter, 5 mm deep)
G00 X30.0 Z2.0
G74 R0.5
G74 X20.0 Z-5.0 P2000 Q2000 F0.05
```

- **Mistakes:** decimal point in P or Q. P wider than the tool. A negative P or zero Q (PS0062 [S]). Bottom relief on the first groove, which moves the tool into the wall.
- **Use:** drilling with chip breaking, grooves in a face.

#### G75: outside and inside grooving, parting

```
G75 R(e)
G75 X(U)_ Z(W)_ P_ Q_ R(d) F_
```

- Line 1: R = retract after each peck, mm.
- Line 2 [S]:
  - X: groove bottom diameter. Z: Z position of the last plunge.
  - P: peck depth in X, radius, microns.
  - Q: Z shift between plunges, microns. It must be less than the tool width.
  - R: relief at the bottom, mm.

**Machine action:** plunge P, back R(e), repeat to X. Return to the start diameter. Shift Q in Z. Repeat until Z. Return to A.

```
     A (start)     A+Q       A+2Q
     + . . . . . . + . . . . +        shift Q in Z
     |             |         |
     v             v         v        peck, back R, peck
  ===+=============+=========+====    groove bottom (X)
```

- **Example** (5 mm wide groove, 3 mm tool, offset on the chuck-side corner):

```
G00 X32.0 Z-30.0
G01 X26.0 F0.1
G75 R0.5
G75 X20.5 Z-28.0 P1500 Q2000 F0.06
```

The groove runs from Z-30 to Z-25: the shift of 2 mm plus the 3 mm tool.

- **Mistakes:** forgetting the tool width in Z. Q of the tool width or more, which leaves ridges. Decimal point in P or Q. Start diameter inside the stock.
- **Use:** wide grooves, several equal grooves, parting with pecks.

#### G76: multi-pass thread

```
G76 P(mm rr aa) Q(min depth) R(finish)
G76 X(U)_ Z(W)_ R(taper) P(height) Q(first depth) F(lead)
```

Line 1 [S]:

| Word | Meaning |
|---|---|
| P, digits 1-2 | Number of finish passes (01-99). |
| P, digits 3-4 | Pull-out length in tenths of the lead. `10` = 1.0 x lead. `00` = none. |
| P, digits 5-6 | Tool angle: 80, 60, 55, 30, 29 or 00. |
| Q | Smallest depth of a rough pass, radius, microns. |
| R | Depth left for the finish pass, mm. |

Line 2 [S]:

| Word | Meaning |
|---|---|
| X, Z | End of the thread at full depth. X is the root diameter for an outside thread. |
| R | Taper, radius difference, mm. Leave out for a straight thread. |
| P | Thread height, radius, microns. |
| Q | Depth of the first pass, radius, microns. |
| F | Lead in mm. |

**Machine action:**

1. From A, rapid in X to the depth of pass 1.
2. Thread in Z at lead F, then pull out.
3. Rapid out in X, rapid back in Z.
4. Repeat, deeper each time. The tool also shifts in Z, so mainly one flank cuts.
5. Make the finish pass or passes at full depth.
6. Return to A.

```
   +<------------------------------- +   pass 1 (starts at A)
  +<-------------------------------+     pass 2, deeper, starts a little left
 +<-------------------------------+      pass 3
+<-------------------------------+       full depth, then spring pass

   total depth after pass n = first depth x sqrt(n)
   each step is never smaller than the minimum depth
```

- **Thread height** (ISO metric outside thread): about 0.6134 x pitch. For 2 mm pitch: 1.227 mm. Root diameter: 24 - 2 x 1.227 = 21.546 mm.
- **Inside thread:** X is the major diameter, and A is inside the bore.
- **Example:** `G76 P010060 Q100 R0.05` then `G76 X21.546 Z-27.0 P1227 Q350 F2.0`.
- **Mistakes:** G96 active [S]. Too little run-in; a source advises 3 to 4 pitches [S]. P or Q with a decimal point. P given as a diameter. Pull-out into a shoulder.
- **Use:** most single-point threads.

### 16.8 Drilling, tapping and boring cycles: G80 to G89

These cycles drill along Z (face) or along X (side) [S]. The app builds G80, G83 and G87 for live drills only. Section 17.8 describes what the app does.

| Code | Name | Machine action | Release |
|---|---|---|---|
| G80 | Cancel | Ends the drilling cycle. | 0.7 |
| G83 | Face drilling | Rapid to R level, drill in Z (in pecks if Q is given), rapid out. | 0.7 |
| G84 | Face tapping | Feed in, reverse the rotation at the bottom, feed out. | later |
| G85 | Face boring | Feed in, feed out. | later |
| G87 | Side drilling | As G83, along X. | 0.7 |
| G88 | Side tapping | As G84, along X. | not planned |
| G89 | Side boring | As G85, along X. | not planned |

- **Block:** `G83 Z_ R_ Q_ P_ F_ K_` (side cycles use X).
  - Z: hole bottom. R: distance from the start level to the R level, where feeding begins.
  - Q: peck depth in microns. P: dwell at the bottom in milliseconds.
  - F: feed. K: repeat count.
- **Modal:** group 10. The cycle repeats for each new position until G80. `G00` or `G01` also cancels it.
- **Peck type:** a parameter selects a short chip-break retract or a full retract.
- **Tapping:** F must match the pitch. In G99, F = pitch. In G98, F = pitch x rpm. Rigid tapping may need `M29 S_` first. Sources disagree [S].
- **Example:**

```
G97 S800 M03
G00 X0 Z5.0
G83 Z-30.0 R-3.0 Q5000 F0.1
G80
```

The tool moves to Z2 (R level), drills to Z-30 in 5 mm pecks, and returns to Z5.

This example drills on the centre line of a turning spindle. The app does not run it: it raises alarm 920. See section 17.8.

- **Mistakes:** no G80. X not at 0 for a centre drill. G96 active on the axis. Wrong R sign. Feed override during non-rigid tapping can break the tap.
- **Use:** holes and threads on the centre line. Haas has more cycles, for example G81 and G82 [S].

### 16.9 Macros and other codes

#### G65, G66, G67: macro calls

- `G65 P9010 A10.0 B2.0`: run program O9010 once. A, B and other letters pass values to it. No movement by itself.
- `G66 P9010 A10.0`: run the macro after every later move block, until `G67`.
- G65 is non-modal. G66 is modal (group 12).
- **Alarms:** missing P (PS0076) or program not found (PS0078) [S].
- **Use:** families of similar parts and custom cycles. A wrong value can move the machine anywhere.

#### Codes you may meet

The simulator raises alarm 010 for these until it supports them.

| Code | Purpose |
|---|---|
| G31 | Skip: stop the move on a probe signal. |
| G36 / G37 | Automatic tool offset measurement. |
| G50.2 / G51.2 | Polygon turning off / on. |
| G50.3 | Work coordinate preset [S]. |
| G61 / G64 | Exact stop mode / normal cutting mode. |
| G68 / G69 | Mirror image for twin turrets on / off. |

The code list of one real machine can differ. Options that are not bought raise an alarm.

### 16.10 M, S, F and T words with G codes

| Word | Meaning | With G codes |
|---|---|---|
| S | rpm, or surface speed | G97: rpm. G96: m/min. In `G50 S`: rpm limit. |
| F | Feed or lead | G99: mm/rev. G98: mm/min. G32, G92, G76: lead. |
| T | `T0303` = station 03, offset 03 | Changes the active offset. Change only at a safe position. `T0300` cancels the offset. |
| M03 / M04 / M05 | Spindle forward / reverse / stop | Threads and G99 feed need a turning spindle. Direction depends on tool and tool post. |
| M08 / M09 | Coolant on / off | No effect on G codes. |
| M00 / M01 | Stop / optional stop | Useful to check a groove or thread. |
| M30 | End and rewind | Ends the program. |

Use one M code per block.

### 16.11 Worked example

**Part:** bar 40 mm diameter, 80 mm long. Finished length 50 mm. M24 x 2 thread, relief groove, two steps.

**Setup:**

- Z0 is the finished face. The raw end is at Z+1.
- The bar sticks out 60 mm from the jaws. The jaw face is at Z-59. The grip is 20 mm.
- Rear tool post view. Check the spindle direction for your tools.

| Tool | Type | Offset point |
|---|---|---|
| T01 | Rough turning, nose radius 0.8 | Tip 3 |
| T02 | Finish turning, nose radius 0.4 | Tip 3 |
| T03 | Grooving, 3 mm wide | Chuck-side corner |
| T04 | 60 degree outside thread | Point |
| T05 | Parting, 3 mm wide | Chuck-side corner |

```
%
O0001 (THREADED PIN)
G21 G40 G80 G99            (mm, no compensation, no drill cycle, feed per rev)
G18 G97 G54                (XZ plane, fixed rpm, work offset 1)
G28 U0                     (X to machine zero first)
G28 W0                     (then Z to machine zero)

(FACE AND ROUGH)
T0101                      (rough tool and offset 1)
G50 S2500                  (never more than 2500 rpm)
G96 S180 M03               (180 m/min, spindle on)
M08                        (coolant on)
G00 X44.0 Z0               (rapid outside the bar, at the face line)
G01 X-1.6 F0.15            (face past centre by two nose radii)
G00 X42.0 Z2.0             (start point A for the cycle)
G71 U2.0 R0.5              (2 mm per side, 0.5 retract)
G71 P100 Q200 U0.4 W0.1 F0.25 (profile N100-N200, finish stock)
N100 G00 X15.8             (profile start, X only)
G01 X23.8 Z-2.0 F0.1       (2 x 45 degree chamfer)
Z-30.0                     (thread diameter)
X28.0                      (shoulder face)
G03 X30.0 Z-31.0 R1.0      (1 mm outside corner radius)
G01 Z-37.0                 (30 mm diameter)
G02 X36.0 Z-40.0 R3.0      (3 mm fillet)
G01 X37.0                  (short face)
X39.0 Z-41.0               (1 x 45 degree chamfer)
Z-54.0                     (39 mm diameter, past the parting cut)
N200 X42.0                 (profile end, leave the bar)
G00 X150.0 Z100.0          (safe tool change position)

(FINISH)
T0202                      (finish tool and offset 2)
G96 S220 M03               (finish surface speed)
G00 G42 X42.0 Z2.0         (go to A and start compensation)
G70 P100 Q200              (finish the profile with F0.1)
G00 G40 X150.0 Z100.0      (cancel compensation, move away)

(GROOVE 20.5 DIA, Z-25 TO Z-30)
T0303                      (groove tool and offset 3)
G97 S800 M03               (fixed rpm)
G00 X44.0 Z-30.0           (outside the bar, at the groove)
X32.0                      (clear of the shoulder)
G01 X26.0 F0.1             (to the start diameter)
G75 R0.5                   (0.5 retract per peck)
G75 X20.5 Z-28.0 P1500 Q2000 F0.06 (1.5 pecks, 2 mm shift)
G00 X44.0                  (straight out)
X150.0 Z100.0              (safe position)

(THREAD M24 X 2)
T0404                      (thread tool and offset 4)
G97 S800 M03               (fixed rpm is required)
G00 X28.0 Z6.0             (start point, 3 pitches before the face)
G76 P010060 Q100 R0.05     (1 finish pass, no pull-out, 60 degrees)
G76 X21.546 Z-27.0 P1227 Q350 F2.0 (root dia, end in groove, lead 2)
G00 X150.0 Z100.0          (safe position)

(PART OFF AT LENGTH 50)
T0505                      (parting tool and offset 5)
G50 S1500                  (lower speed limit for parting)
G96 S100 M03               (surface speed)
G00 X44.0 Z-53.0           (blade covers Z-53 to Z-50)
G01 X0 F0.05               (part off to the centre)
G00 X44.0                  (straight out)
X150.0 Z100.0              (safe position)
M09                        (coolant off)
M05                        (spindle stop)
G97                        (leave constant surface speed)
M30                        (end and rewind)
%
```

**Checks on the numbers:**

- Thread: major diameter turned to 23.8, root 21.546, height 1.227 mm radius.
- Groove bottom 20.5 is below the thread root. The thread ends in the groove at Z-27.
- The pass count of this G76 block is about 10 rough passes and 1 finish pass.
- At 800 rpm and 2 mm lead, the thread feed is 1600 mm/min. The app limit is 24 000 mm/min.
- The nearest cut to the jaws is at Z-54. That leaves 5 mm. Check the holders against the jaws.

**Note for the app:** the facing block uses `X-1.6`. Phase 0 must add travel past centre (section 10).

---

## 17. G-code reference for milling on a lathe (live tools)

This section explains the C axis and live tool codes of version 0.7. It describes what **this app** does.

**Read this first.**

- **[C]** marks behaviour that differs from a real Fanuc, or that nobody has confirmed. **[S]** means an online source says it.
- Mill mode differs a lot between machine builders. Check every code in the manual of the real machine. [C]
- Do not run an example from this file on a real machine without a check by a qualified person.
- Each example is a complete program. Each one compiles in the app without alarms or warnings.

### 17.1 Basics

**The idea.** The C axis holds the main spindle and turns it to exact angles. A small motor in the tool post drives the cutter.

| Word | Meaning | Unit |
|---|---|---|
| `X_` / `U_` | Tool position from the part centre, absolute / incremental | mm, diameter |
| `Z_` / `W_` | Position along the part, absolute / incremental | mm |
| `C_` / `H_` | C angle, absolute / incremental | degrees (in G12.1: mm) |
| `P_` with M133 or M134 | Cutter speed | rpm |
| `F_` with G98 | Feed | mm/min |
| `T_` | Station and offset, for example `T0909` | none |

With G20, lengths and feed are in inches. C stays in degrees.

**Live tool stations** (from `config/gcode.json`):

| T code | Cutter | Size | Points along | Use |
|---|---|---|---|---|
| `T0909` | Radial end mill | 16 mm | X | Flats, G07.1 |
| `T1010` | Gear cutter | Module 1, No. 3 | disc | Tooth spaces |
| `T1111` | Axial end mill | 8 mm | Z | End face shapes, G12.1 |
| `T1212` | Radial drill | 5 mm | X | G87 |
| `T1313` | Axial drill | 5 mm | Z | G83 |

For an axial tool, X gives the position of the cutter centre. The app has no cutter radius compensation. Program the path of the cutter centre.

**Order of a milling job:**

1. Select the live tool (`T0909`).
2. Engage the C axis (`M154`).
3. Start the cutter (`M133 P1500`).
4. Set feed per minute (`G98`), then give an F value.
5. Move and cut.
6. Stop the cutter (`M135`), release C (`M155`).

**Order inside one block.** The app does the tool change, M154 and M133 before the move. It does M135 and M155 after the move. Use one M code per block.

### 17.2 M154 and M155: C axis engage and release

These are Haas numbers [S]. Fanuc builders use their own M codes, often with a separate C brake. [C]

- **Words:** none.

**M154, step by step:**

1. The app checks that the main spindle is stopped and G96 is off.
2. It switches the spindle drive off and holds the part.
3. If the tool overlaps the part, the tool backs out.
4. C, H, live cuts and drilling cycles now work.

**M155, step by step:**

1. The app finishes the move in the same block.
2. It releases the C axis.
3. If a live cutter still overlaps the part, it backs out.
4. The main spindle stays stopped until `M03` or `M04`.

**Example:**

```
G21 G97 G18
M05
M154
M155
M30
```

**Common mistakes:**

- `M154` while the spindle runs: alarm 922. Program `M05` first, or in the same block.
- `M154` in G96: alarm 921. Program `G97` first.
- `M03` or `M04` with C engaged: alarm 922.
- A turning cut or turning cycle with C engaged: alarm 921.

### 17.3 M133, M134 and M135: the cutter motor

These are Haas numbers [S]. Other builders use other numbers. [C]

| Code | Action | Words |
|---|---|---|
| M133 | Run the cutter forward | `P`: rpm |
| M134 | Run the cutter reverse | `P`: rpm |
| M135 | Stop the cutter | none |

**Step by step:**

1. The app reads P. Without P, it uses the last cutter speed.
2. It limits P to 4000 rpm and warns. The run uses at least 100 rpm.
3. The motor starts before the move in the same block. The app does not wait for it.
4. M135 stops the motor after the move in the same block.

**Example:**

```
G21 G97 G18
T0909
M154
M133 P1500
M135
M155
M30
```

**Common mistakes:**

- `S1500` instead of `P1500`. S always means the main spindle. With no earlier P, the app raises alarm 923.
- A cut with the motor stopped: alarm 923.
- The wrong direction. The app cuts in both directions, but a real cutter does not. [C]

### 17.4 C and H: the C angle

- **Words:** `C` is the absolute angle in degrees. `H` is the step from the present angle in degrees.
- **Use them with:** G00, G01, G28, G83, G87, G12.1 and G07.1.

**Step by step:**

1. The app works out the target angle.
2. It turns the part there, together with any X and Z move in the block.
3. With G00 it turns at rapid. With G01 it feeds and cuts.

The app does not wrap angles. After `H18.0` twenty times, C is 360. A following `C0` turns one full turn back.

In a C move with G01, F stays in mm/min, measured at the tool radius. Many real controls read F as degrees per minute there. [C]

**Example:**

```
G21 G97 G18
T0909
M154
G00 X24.0 Z10.0 C0
H60.0
C180.0
M155
M30
```

**Common mistakes:**

- C or H without M154: alarm 924.
- C and H in one block: alarm 004.
- Indexing with the cutter still in the part. Move to a clear X first.
- `C60` without a decimal point. The app reads 60 degrees and warns. Some controls read a much smaller angle. [C]

### 17.5 G28 H0: return C to zero

- **Words:** `H0` for C. `U0` and `W0` send X and Z home, as on a lathe. You can combine them.

**Step by step:**

1. The app moves at rapid through the intermediate point. `H0` means "the present angle".
2. It then turns C to 0 at rapid.
3. X and Z move home only when the block names them.

A real control may also reference the C axis here. [C]

**Example:**

```
G21 G97 G18
M154
G00 H45.0
G28 H0
G28 U0 W0
M155
M30
```

**Common mistakes:**

- `G28 H0` without M154: alarm 924.
- `G28 H90.0` turns 90 degrees first and then goes to 0.
- `G28 U0 W0` with a radial tool inside a slot. Retract X first.

### 17.6 G98: feed per minute for milling

- **Words:** `F` in mm/min.
- The main spindle stands still in mill mode, so feed per turn has no meaning.

**Step by step:**

1. G98 selects mm/min. A change between G98 and G99 clears F.
2. Give a new F value after G98.
3. Each later cut uses it. The feed override changes it.

The app requires G98 for every live tool cut, drilling included. Some real lathes accept G99 per turn of the cutter. [C]

**Example:**

```
G21 G97 G18
T0909
M154
M133 P1500
G98
G00 X24.0 Z10.0 C0
G01 X17.0 F60
G00 X24.0
M135
M155
G99
M30
```

**Common mistakes:**

- No G98. G99 is active: alarm 925.
- F before G98. The mode change clears it: alarm 011.
- No new F after `G99`, back in turning: alarm 011.

### 17.7 M98 and M99: subprograms

A subprogram is a part of the program with its own O number. Put it after `M30`.

| Word | Meaning |
|---|---|
| `M98 P10` | Run O0010 once |
| `M98 P60010` | Run O0010 6 times: the last 4 digits are the number, the digits before are the count |
| `M98 P10 L6` | Run O0010 6 times |
| `M99` | End of the subprogram |

The P format differs between Fanuc models. [C] P and L are whole numbers. The count is 1 to 9999.

**Step by step:**

1. The app does the other actions of the M98 block first.
2. It jumps to the O line.
3. M99 starts the next repeat.
4. After the last repeat, the app continues after the M98 block.

**Example:**

```
G21 G97 G18
M154
M98 P40010
M155
M30
O0010 (QUARTER TURN)
H90.0
M99
```

**Common mistakes:**

- The subprogram is missing from the program text: alarm 927.
- No M99: alarm 927.
- More than 4 nested calls: alarm 927.
- Absolute `C60.0` inside the subprogram. Every repeat goes to the same angle. Use `H`.
- `M99` in the main program. The app ends the program with a warning. A real control usually starts again from the top. [C]

### 17.8 G83, G87 and G80: live drilling

G83 drills along Z with `T1313`. G87 drills along X with `T1212`. G80 cancels both. Both cycles need M154, a running cutter and G98.

| Word | Meaning | Unit |
|---|---|---|
| `Z` (G83) / `X` (G87) | Hole bottom | mm; X is a diameter |
| `W` (G83) / `U` (G87) | Hole bottom, counted from the R point | mm; U is a diameter value |
| `R` | Signed distance from the start level to the R point | mm; G87: radius value |
| `Q` | Peck depth, no decimal point | microns (2000 = 2 mm) |
| `P` | Dwell at the bottom, no decimal point | milliseconds |
| `F` | Feed | mm/min |
| `C` / `H` | Hole angle | degrees |
| `X` (G83) / `Z` (G87) | Hole position | mm |

**Step by step:**

1. The start level is the Z (G83) or X (G87) before the first cycle block.
2. The tool moves at rapid to the hole position.
3. It moves at rapid to the R point.
4. It feeds one peck deeper. Without Q, it feeds to the bottom at once.
5. It retracts at rapid to the R point.
6. It moves back at rapid to 0.5 mm above the last depth, and feeds the next peck.
7. At the bottom it waits for P, then retracts and returns to the start level.
8. Each new position block repeats the cycle. `G80`, `G00` or `G01` ends it.

Real controls select a short or full peck retract with a parameter. [C] The app has no K repeat word, no tapping and no boring cycles.

**Example, two holes in the end face** (bar 20 mm):

```
G21 G97 G18 G54
T1313
M154
M133 P2000
G98
G00 X12.0 Z5.0 C0
G83 Z-10.0 R-3.0 Q3000 P200 F60
H180.0
G80
M135
M155
M30
```

The R point is Z2.0. The tool drills at C0, then at C180, and returns to Z5.0 each time.

**Example, three side holes:**

```
G21 G97 G18 G54
T1212
M154
M133 P2000
G98
G00 X24.0 Z-8.0 C0
G87 X10.0 R-1.0 Q2000 F50
C120.0
C240.0
G80
M135
M155
M30
```

The R point is X22.0: radius 12 minus 1.

**Common mistakes:**

- No M154: alarm 920.
- The wrong drill for the cycle: alarm 030.
- No hole bottom: alarm 062. A bottom at the R point also gives alarm 062.
- `Q3.0` or `P0.2`: alarm 062.
- A positive R that points into the part.
- No G80 before the next move without a G code. It drills another hole.

### 17.9 G17, G18 and G19: working plane

| Code | Plane | Normal use |
|---|---|---|
| G17 | X-C (end face) | With G12.1 |
| G18 | Z-X | Turning, the default |
| G19 | Z-C (surface) | With G07.1 |

**Step by step:** the app stores the plane. Nothing moves.

The app does not require G17 for G12.1, or G19 for G07.1. Real controls often do. [C] Write them anyway.

**Example:**

```
G21 G97
G17
G19
G18
M30
```

**Common mistake:** G02 or G03 in G17 or G19, outside G12.1 and G07.1, gives alarm 926. Program `G18` again after milling.

### 17.10 G12.1 and G13.1: polar interpolation

G12.1 turns the end face into a flat X-C drawing. You program a shape, and the app moves X and C together. `G112` and `G113` do the same as `G12.1` and `G13.1`.

| Word inside G12.1 | Meaning | Unit |
|---|---|---|
| `X` / `U` | First axis of the drawing | mm, **diameter** value |
| `C` / `H` | Second axis of the drawing | mm, **radius** value |
| `G01`, `G02`, `G03` | Line, arc clockwise, arc counter-clockwise | none |
| `R` | Arc radius | mm |
| `I`, `J` | Arc centre from the start point, along X and along C | mm, radius values |
| `F` | Feed along the drawn path | mm/min |

View the drawing with +X to the right and +C up. Real controls may view it differently, or read C in other units. Confirm both on your machine. [C]

**Step by step:**

1. Move to C0, on the X+ side, away from the centre.
2. `G12.1` starts the drawing at that point, with C value 0 mm. Nothing moves.
3. The app splits each line or arc into steps of about 0.25 mm.
4. For each step it sets X to the distance from the centre, and C to the angle.
5. `G13.1` ends the mode. X and C keep their position.

**Example, round boss of 14 mm** (8 mm end mill, so the centre path has radius 11):

```
G21 G97 G18 G54
T1111
M154
M133 P2000
G17
G98
G00 X40.0 C0 Z2.0
G12.1
G01 Z-6.0 F50
X22.0 F100
G03 X-22.0 C0 R11.0
G03 X22.0 C0 R11.0
G01 X40.0
G13.1
G00 Z2.0
M135
M155
G18
M30
```

**Common mistakes:**

- C is not 0, or X is not positive, at G12.1: alarm 926.
- A path through the centre of the part: alarm 926.
- G00, G28, a cycle, T, M154 or M155 inside G12.1: alarm 926.
- A move inside G12.1 while G00 is still active: alarm 926. Write `G01` first.
- Degrees in the C word. It is a length in mm here.
- The shape size instead of the cutter centre path. The part comes out one cutter diameter too small across.

### 17.11 G07.1: cylindrical interpolation

G07.1 unrolls the surface of the part into a flat Z-C sheet. You use it for slots and cam grooves around the part.

| Word | Meaning | Unit |
|---|---|---|
| `G07.1 C8.5` | Start. C is the radius of the cylinder | mm |
| `G07.1 C0` | End | none |
| `C` / `H` in moves | Angle | degrees |
| `Z` / `W` in moves | Position along the part | mm |
| `X` / `U` in moves | Depth | mm, diameter |
| `R` | Arc radius on the unrolled surface | mm |
| `J`, `K` | Arc centre from the start point, along C and along Z | mm |

For arc direction, view the sheet with +C to the right and +Z up. The `J` and `K` form and the direction are not confirmed for Fanuc. [C]

**Step by step:**

1. Engage C, start the cutter and move to the depth.
2. `G07.1 C(radius)` starts the mode. Nothing moves.
3. The app converts each degree into arc length with that radius.
4. It splits each line or arc into steps of about 0.25 mm.
5. `G07.1 C0` ends the mode.

**Example, slanted slot over 90 degrees** (16 mm radial end mill, depth X17.0):

```
G21 G97 G18 G54
T0909
M154
M133 P1500
G19
G98
G00 X24.0 Z-10.0 C0
G01 X17.0 F60
G07.1 C8.5
G01 C90.0 Z-15.0 F80
G07.1 C0
G00 X24.0
M135
M155
G18
M30
```

**Common mistakes:**

- No C word: alarm 926. A negative radius also gives alarm 926.
- A radius that does not match the depth. Distances on the part then differ from your drawing.
- G00 inside the mode: alarm 926.
- Real controls often need `G19 W0 H0` first. The app does not. [C]

### 17.12 Alarms in mill mode

| Alarm | Cause |
|---|---|
| 004 | A word has no meaning in the block, or C and H are together |
| 010 | A code is not supported, for example G84 or G41 |
| 011 | No feed |
| 020 | An arc has no R or centre offsets, or they do not fit |
| 030 | Unknown tool station, or the wrong drill for G83 / G87 |
| 062 | Wrong drilling values |
| 920 | Live cut, drilling or interpolation without M154 |
| 921 | Turning code or G96 with C engaged |
| 922 | Main spindle and C axis at the same time |
| 923 | Cutter not running, or no cutter speed |
| 924 | C or H without M154 |
| 925 | Live cut in G99 |
| 926 | Wrong use of G12.1, G07.1, or G02/G03 in G17/G19 |
| 927 | Wrong M98, missing subprogram or M99 |

The numbers 920-927 belong to this app. They are not Fanuc numbers. The run can also stop for travel, collision, stall or a rapid into the part.

### 17.13 Built-in milling samples

These are the three milling samples from the editor. The comments are added here.

For each sample, Z0 lies 1 mm inside the raw end of the blank.

#### Hexagon 17 AF

A radial end mill cuts six flats, 17 mm across, on a 20 mm bar.

```
%                                (file start)
O0004 (HEX 17 AF, 16 MM END MILL)
(STOCK D20 L60 BRASS)            (blank: 20 mm diameter, 60 mm long)
G21 G40 G80 G99                  (mm, no compensation, no drill cycle, mm/rev)
G18 G97 G54                      (Z-X plane, fixed rpm, work offset 1)
T0909                            (radial end mill 16 mm, offset 9)
M154                             (hold the spindle, engage C)
G28 H0                           (C to zero)
M133 P1500                       (cutter forward, 1500 rpm)
G98                              (feed in mm/min)
G00 X24.0 Z10.0 C0               (clear of the bar, off the end, angle 0)
M98 P60010                       (run O0010 6 times)
M135                             (stop the cutter)
M155                             (release C)
G28 U0 W0                        (X and Z home)
M30                              (end and rewind)
O0010 (ONE FLAT)
G01 X17.0 F60                    (set the depth in the air, 60 mm/min)
Z-4.0 F120                       (cut the flat, cutter edge reaches Z-12)
G00 X24.0                        (retract)
Z10.0                            (back off the end)
H60.0                            (turn 60 degrees to the next flat)
M99                              (end of subprogram)
%                                (file end)
```

#### Spur gear, module 1, 20 teeth

A turning tool prepares the blank. A gear cutter then cuts 20 tooth spaces.

```
%                                (file start)
O0005 (GEAR M1 Z20)
(STOCK D25 L80 BRASS)            (blank: 25 mm diameter, 80 mm long)
G21 G40 G80 G99                  (mm, no compensation, no drill cycle, mm/rev)
G18 G97 G54                      (Z-X plane, fixed rpm, work offset 1)
T0707                            (facing tool, offset 7)
G97 S1200 M03                    (main spindle 1200 rpm forward)
G00 X29.0 Z0.0                   (beside the bar, at the face line)
G01 X-1.6 F0.12                  (face past the centre, 0.12 mm/rev)
G00 Z2.0                         (move off the face)
G00 X29.0                        (back outside the bar)
T0101                            (turning tool, offset 1)
G00 X27.0 Z2.0                   (start point for the turning cycle)
G90 X23.0 Z-25.0 F0.2            (first pass to 23 mm diameter)
X22.0                            (second pass, tip diameter 22 mm)
G00 X150.0 Z50.0                 (safe position)
M05                              (stop the main spindle)
T1010 (GEAR CUTTER M1 NO.3)      (gear cutter, offset 10)
M154                             (hold the spindle, engage C)
G28 H0                           (C to zero)
M133 P300                        (cutter forward, 300 rpm)
G98                              (feed in mm/min)
G00 X32.0 Z12.0 C0               (clear of the blank, off the end)
M98 P200010                      (run O0010 20 times)
M135                             (stop the cutter)
M155                             (release C)
G28 U0 W0                        (X and Z home)
M30                              (end and rewind)
O0010 (ONE TOOTH SPACE)
G00 X17.5                        (full tooth depth, 2.25 mm, off the end)
G01 Z-21.0 F60                   (cut the space, 60 mm/min)
G00 X32.0                        (retract)
Z12.0                            (back off the end)
H18.0                            (turn 18 degrees, one tooth)
M99                              (end of subprogram)
%                                (file end)
```

#### Square 14 AF on the end

An axial end mill cuts a square on the end with G12.1. The square is 10 mm long from Z0.

```
%                                (file start)
O0006 (SQUARE 14 AF, 8 MM END MILL)
(STOCK D20 L60 BRASS)            (blank: 20 mm diameter, 60 mm long)
G21 G40 G80 G99                  (mm, no compensation, no drill cycle, mm/rev)
G18 G97 G54                      (Z-X plane, fixed rpm, work offset 1)
T1111                            (axial end mill 8 mm, offset 11)
M154                             (hold the spindle, engage C)
M133 P2000                       (cutter forward, 2000 rpm)
G17                              (X-C plane)
G98                              (feed in mm/min)
G00 X40.0 C0 Z2.0                (outside the bar, angle 0, off the end)
G12.1                            (start polar interpolation)
G01 Z-10.0 F50                   (go to depth beside the bar)
X22.0 F100                       (cutter centre to 11 mm from the axis)
C11.0                            (first side, up to the corner)
X-22.0                           (second side)
C-11.0                           (third side)
X22.0                            (fourth side)
C0                               (back to the start of the square)
X40.0                            (leave the part)
G13.1                            (end polar interpolation)
G00 Z2.0                         (retract from the face)
M135                             (stop the cutter)
M155                             (release C)
G18                              (back to the Z-X plane)
G28 U0 W0                        (X and Z home)
M30                              (end and rewind)
%                                (file end)
```


---

## 18. Sources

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
- https://www.cnccookbook.com/g76-threading-cycle-cnc-lathe-fanuc
- https://www.mentorcnc.com/en/g74-end-face-peck-drilling-grooving-cycle/
- https://www.mentorcnc.com/en/g75-grooving-cut-off-cycle/
- https://www.mentorcnc.com/en/g76-threading-cycle/
- http://cncprograming.blogspot.com/2011/07/multiple-thread-cutting-cycle-g76.html
- https://mhcc.pressbooks.pub/supportcnc/?p=539
