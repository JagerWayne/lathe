# Plan: gear cutting and milled flats

Status: plan only. Nothing here is built yet. It is written against version 0.6, plus uncommitted mesh changes seen on 30 December 2026. Those changes set 800 slices, 96 display segments and 128 STL segments, and rebuild only changed slices. Check these numbers again when you start.

Marks used:

- **[S]** = seen in a source (list in section 13). Some sources are only search summaries, forums or blogs.
- **[C]** = unconfirmed. It comes from general knowledge. Check it before you build it.

Numbers without a mark are our own design choices or arithmetic.

---

## 1. What the user will be able to do

1. Stop the spindle and hold it at an exact angle (C axis, indexing).
2. Put a powered cutter on the tool post.
3. Mill a side flat, a square, a hexagon or any regular polygon.
4. Cut a keyway on the outside of a shaft.
5. Cut a straight-tooth spur gear, one tooth space at a time.
6. Drill holes in the end face or the side.
7. Turn, part off, measure, undo, save and export the milled part.
8. Do all of this by hand on a phone, or by G-code.

**Facing the end of a round part flat already works.** Use the facing tool with the spindle turning. This plan adds flats on the **side** of a part, and flats or patterns on the end face that do not reach all around.

Not in this plan: helical, bevel and worm gears, internal gears, a Y axis, gear hobbing, and polygon turning.

---

## 2. Machine model

The lathe gets two spindle modes.

| Mode | Spindle | Cutting motion | Feed unit |
|---|---|---|---|
| Turn | Rotates at rpm | The workpiece | mm/rev or mm/min |
| Mill (C axis) | Holds an angle, or turns slowly under feed | The live cutter | mm/min only |

- The angle is new state: `state.cAngle` in degrees. `js/sim/update.js` must set both `spindleGroup` and `workpieceMesh` from it. Today each one adds up its own rotation.
- Define in one place which part angle faces the tool. The tool sits at world +Z, so this is a fixed 90 degree offset. No other file may convert.
- A real machine clamps the C axis for drilling and indexing. The app shows "C locked".
- Turning with a live cutter mounted, or milling while the spindle turns at speed, raises a collision message.

### Cutters

| Cutter | Cutter axis | Main use | Sizes |
|---|---|---|---|
| Radial end mill | Points at the part axis (along X) | Flats, keyways, side holes | 3, 4, 6, 8, 10, 16, 20 mm |
| Axial end mill | Parallel to the spindle (along Z) | Face patterns, polygons by G12.1 | 3, 4, 6, 8, 10 mm |
| Drill, radial and axial | As above | Holes | 2 to 8 mm |
| Gear form cutter (disc) | Vertical, across the spindle axis | Spur gear teeth | Module 0.5, 1, 1.5, 2; numbers 1 to 8 |

The disc cutter diameter for module 1 is 50 mm in this plan [C].

**Limit without a Y axis.** A radial end mill that moves along Z leaves a flat no wider than the cutter. So the set includes 16 and 20 mm end mills. A wider flat needs G12.1 with an axial end mill.

---

## 3. Screens and controls (phone)

All new controls use the existing widget and drawer system (`js/ui/widgets.js`, `config/ui.json`). Add a fifth widget environment, `milling`, shown when a live cutter is mounted.

| Control | Type | What it does |
|---|---|---|
| Live tools | New group in the tool picker | Pick cutter type and size |
| Cutter motor | Button and speed lever | Start, stop, rpm |
| C lock | Button | Switch between Turn and Mill mode |
| C angle | Dial, steps 0.1, 1, 5, 15 degrees | Turns the locked part; long press: "Zero C here" |
| Divide | Button with a number (2 to 120) | Each tap indexes 360 / number degrees; shows "Tooth 7 of 20" |
| Position, Diameter | Existing dials | Move the cutter along Z and X |
| Feed | Existing power feed, in mm/min | Moves along Z or X at a steady rate |

Drawer section "Milling and gears":

- **Flat helper.** Enter sides (1 to 8) and size across flats. It shows the X reading for the cutter and the C step. It does not cut.
- **Gear helper.** Enter module and tooth count. It shows outside diameter, root diameter, cutter number, Divide setting and Z travel.
- **Indexing note.** It also shows the hand method on a 40:1 dividing head, for learning.

Displays:

- A readout line: `C 36.0° · tooth 3/20 · live 300 rpm`.
- The caliper must report radius at the chosen angle, and width across flats.
- The picture-in-picture view (`js/ui/pip.js`) gains an **end view** of the slice under the cutter. This is the best view of a flat or a tooth.

Manual gear sequence: turn the blank to 22 mm. Lock C. Mount the cutter. Set X to 17.5. Power feed past the gear. Retract X. Return Z. Tap Divide. Repeat 20 times.

A later option, "Repeat for all divisions", can replay the last pass. It is an owner decision (section 12).

---

## 4. Stock data model

### 4.1 What exists today

`js/workpiece/profile.js` stores 800 slices (400 in version 0.6). Each slice has an outer radius, a bore radius and up to 3 ring gaps. Every value is the same all around.

### 4.2 Choices

| Choice | Holds flats | Holds gears | Holds keyway walls | Memory | Work needed |
|---|---|---|---|---|---|
| A. One radius per angle, r(θ, x) | Yes | Yes | **No** | Low | Low |
| B. Solid ranges per angle, stored only for milled slices | Yes | Yes | Yes | Low to medium | Medium |
| C. 3D voxel grid | Yes | Yes | Yes | Very high at 0.05 mm | High |
| D. Exact 2D outline per slice with polygon boolean operations | Yes | Yes | Yes | Low | High, fragile geometry code |

**Why A fails.** A keyway has parallel walls. Some rays from the centre cross the wall twice. Take a 20 mm shaft with a 4 mm keyway, 2.5 mm deep. Between 11.5 and 14.9 degrees from the keyway centre, a ray meets metal, then air, then metal. Choice A would cut away that upper sliver and flare the keyway.

**Recommendation: choice B.** It is today's `solidIntervals(i)` with an angle added.

### 4.3 Design of choice B

- A slice is **round** (today's arrays) or **milled** (an extra angular table).
- A slice becomes milled on the first live cut. It copies its round ranges into every angle.
- A milled slice holds, per angle, up to 3 solid ranges `[lo, hi]`. Range 1 is always stored. Ranges 2 and 3 are allocated only when needed.
- Angle samples: **N = 1440** (0.25 degree). Put it in `config/machine.json`.
- Values are `Uint16` in steps of 0.002 mm. The maximum is 131 mm, above the largest radius of 75 mm.
- If a ray needs a fourth range, the thinnest wall breaks away, as `writeGaps` does today.
- `profileRadii[i]` stays the largest radius over all angles. `innerRadii[i]` stays the smallest inner radius. Old code then stays safe, if conservative.
- If every angle of a slice becomes equal again (after turning), the slice returns to round and frees its table.
- New calls: `solidIntervals(i, a)`, `removeAt(i, a, lo, hi)`, `isMilled(i)`, `radiusAt(i, angle)`.

### 4.4 Ring gaps

- A round slice keeps `gapLo` and `gapHi` exactly as now.
- A turned undercut on a milled slice removes the same radial range at every angle.
- When a slice becomes milled, its ring gaps move into the angular ranges. Three ranges allow 2 gaps there, not 3.

### 4.5 Resolution and memory

Arc length between samples at radius 11 mm:

| N | Arc step | Samples across a 1.57 mm tooth | Bytes per milled slice, one range |
|---|---|---|---|
| 720 | 0.096 mm | about 16 | 2 880 |
| 1440 | 0.048 mm | about 33 | 5 760 |

A range is two `Uint16` values, so 1440 angles need 5 760 bytes.

| Case | Milled slices | One range | Three ranges |
|---|---|---|---|
| Gear, 10 mm wide, 80 mm blank | about 100 | 576 KB | 1.7 MB |
| Gear, 10 mm wide, 250 mm blank | about 32 | 184 KB | 553 KB |
| Whole part milled | 800 | 4.6 MB | 13.8 MB |

**Axial step** is blank length / 799. It is 0.06 mm for a 50 mm blank and 0.31 mm for a 250 mm blank. Gear width and keyway ends are only that accurate. The gear helper should suggest a short blank.

**Speed target.** One cutter step touches a few slices and a limited angle range. Budget: under 4 ms per frame on a mid-range phone. Measure this in phase 1 before building more. If it fails, use N = 720 on small screens.

### 4.6 What it cannot represent

- More than 3 separate solid ranges along one ray.
- Detail thinner than one axial slice or one angle step.
- Exact sharp edges. A corner is rounded by up to one step.
- Surface detail finer than the grid, such as a gear tooth finish.

Cross holes, keyways, keyways in a bore, flats and polygons all fit. Helical teeth would fit the data, but no cutter or motion for them is planned.

---

## 5. Code changes

### 5.1 Data (`js/workpiece/profile.js`)

- Add the milled slice tables and the calls in 4.3.
- `newBlank`, `truncateAt`, `snapshot`, `restore`, `loadProfile` handle the tables.
- Square, hex and log blanks: `blankLimit(θ, x)` seeds the table when a slice becomes milled.
- `dropLooseRings` today joins neighbours by radius only. For milled slices it must also join neighbour angles. A thin ring cut by many flats can then fall away.
- `severIfThrough` (in `js/sim/cutting.js`) tests the largest remaining wall over all angles.

### 5.2 Cutting (new `js/sim/milling.js`)

For each slice and angle, find the part of the ray inside the cutter. Then remove that range.

- Work in the part frame: rotate the cutter by minus C.
- **Radial end mill**, tip distance h, radius rc, angle offset δ from the cutter axis, axial offset dx: w = √(rc² − dx²). Remove r from h / cos δ to w / |sin δ|.
- **Axial end mill**, centre at distance a from the part axis: remove r from a cos δ − √(rc² − a² sin² δ) to a cos δ + √(rc² − a² sin² δ). Only for x beyond the cutter tip.
- **Disc gear cutter**: at the cutter centre, the removed cross-section is the tooth space outline. At axial offset dx it moves outward by s = Rc − √(Rc² − dx²). Rc is the cutter radius. Solve each ray's range numerically and cache it.
- **Motion**: sample each move in steps of at most 0.05 mm of cutter travel or part surface travel, as `applyCutting` does for turning.
- Cut to size in one pass. Too much depth raises load or stalls the cutter motor. It must not leave material silently.
- Set `roughness` from feed per tooth. Clear `knurl` and `thread` on milled slices.

Turning a milled slice (`cutting.js`): clip every angle to the tool radius. Set `state.interrupted` when only some angles touch.

### 5.3 Mesh (`js/workpiece/mesh.js`)

- Round segments stay as now. Milled segments collapse in the main mesh, as undercut segments do.
- Draw each run of milled slices as its own child mesh. Rebuild only the runs that changed.
- Merge neighbour slices with identical tables into one segment. A gear then needs very few triangles.
- Display uses 720 columns for milled runs. Cutting and STL use 1440.
- Keep flat faces and tooth tips sharp with the existing crease angle rule, applied around the ring too.
- End faces and shoulders between milled and round slices need their own strips.
- `createPieceMesh` (parted pieces) must accept milled slices.
- Extend the new "rebuild only changed slices" logic to the milled child meshes.

### 5.4 Collision (`js/sim/collision.js`)

- `toolOverlapsStock` must test the ranges at the current angle. Otherwise a cutter inside a tooth space reads as "in the material".
- New checks: disc cutter or cutter motor against chuck, tailstock and steady rest.
- Rapid into material: test the cutter against the milled ranges.
- Cutter not running, or C not locked, while touching the part: stop with a clear message.
- Rotating C with the cutter in the material: stop, except under G12.1 or G07.1.
- The disc cutter is large. Its rim can reach the chuck while its centre is far away.

### 5.5 Undo (`js/sim/history.js`, `createUndoStack` in `js/modules/export.js`)

- The stack copies every array on push. Forty full milled copies could use over 500 MB.
- Share unchanged slice tables between entries (copy on write). Mark a slice as new only when a cut changes it.
- Also cap the history by bytes, for example 40 MB.
- The stored angle C is part of each entry.
- One tooth space or one flat pass is one undo step. A program run stays one step (`groupEdits`).

### 5.6 Save and load (`js/project/files.js`, `js/modules/export.js`)

- Project version 2. Version 1 files must still load.
- Add `angles` (N) and `milled`: a list of slice numbers with their tables in base64.
- `projectFields` accepts only listed fields, so add these with strict checks on length and range.
- `PROJECT_MAX_CHARS` is 2 000 000 today. A fully milled part can exceed it. Compress repeated slices, and raise it to 12 000 000.
- Older app versions will reject version 2 files. That is acceptable, but say it in the message.

### 5.7 STL (`buildSTL` in `js/modules/export.js`)

- `buildSTL` assumes a solid of revolution with ring gaps. Add a path that walks ranges per angle.
- The surface must stay closed. Test that every edge belongs to exactly two triangles.
- Merge identical slices. Without this, a fully milled part gives over 2 million triangles (about 115 MB).
- Milled slices use N segments. Round parts keep `stlRadialSegments`.

### 5.8 Other files

| File | Change |
|---|---|
| `config/tools.json`, `js/modules/hardware.js`, `js/sim/tools.js` | Live cutter shapes and sizes, motor block on the tool post |
| `js/machine/carriage.js`, `js/machine/spindle.js` | Spinning cutter, C position |
| `js/sim/load.js` | Separate load for the cutter motor |
| `js/sim/update.js`, `js/state.js` | Spindle mode, angle, cutter motor |
| `js/ui/tool-picker.js`, `widgets.js`, `panels.js`, `dro.js`, `pip.js` | Controls of section 3 |
| `js/input/measure.js` | Measure at an angle |
| `js/project/blueprint.js` | Blueprint scores ignore milled slices; show "not scored" |
| `js/modules/audio.js` | Cutter motor sound |

Threads and knurls are shading only today. That does not change.

---

## 6. Gear formulas

Standard spur gear, 20 degree pressure angle α, full depth. m = module, z = tooth count.

| Quantity | Formula | Source mark | m = 1, z = 20 |
|---|---|---|---|
| Pitch diameter d | m z | [S] | 20.000 mm |
| Outside diameter | m (z + 2) | [S] | 22.000 mm |
| Addendum | m | [S] | 1.000 mm |
| Dedendum | 1.25 m | [S] | 1.250 mm |
| Whole depth | 2.25 m | [S] | 2.250 mm |
| Root diameter | m (z − 2.5) | [S] | 17.500 mm |
| Base diameter | d cos α | [S] | 18.794 mm |
| Circular pitch | π m | [C] | 3.142 mm |
| Tooth thickness on pitch circle | π m / 2 | [S] | 1.571 mm |
| Angle per tooth | 360 / z | [C] | 18° |
| Chordal thickness for calipers | d sin(90° / z) | [C] | 1.569 mm |
| Chordal height from the tip | m + (d / 2)(1 − cos(90° / z)) | [C] | 1.031 mm |

Checks: 22.000 − 2 × 2.250 = 17.500. 20 × 18° = 360°.

### Tooth shape

- Involute function: inv α = tan α − α (α in radians). inv 20° = 0.014904 [C].
- At radius r, with base radius rb: cos αr = rb / r.
- Half tooth angle at r = π / (2 z) + inv 20° − inv αr [C].
- For the example, the tooth is 0.695 mm thick at the tip.
- Below the base circle, the flank is a radial line, plus a small root fillet [C].

### Cutter numbers (module system) [S]

| Cutter | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |
|---|---|---|---|---|---|---|---|---|
| Teeth | 12–13 | 14–16 | 17–20 | 21–25 | 26–34 | 35–54 | 55–134 | 135 to rack |

Inch (diametral pitch) cutters number the other way round [S]. The app uses the module table only.

A real cutter is exact only at the lowest tooth count of its range [S]. So **20 teeth uses cutter No. 3**, shaped for 17 teeth. The app should model this. Our calculation gives a flank difference of about 0.02 mm.

### Cutter travel

- Entry and exit distance = √(2 Rc h − h²), with h = whole depth.
- With Rc = 25 and h = 2.25: √(112.5 − 5.063) = √107.44 = 10.37 mm.
- So the cutter centre travels at least 10.37 mm past both faces.
- The blank continues behind the gear, so the pass leaves a curved runout there. Part off at the gear face.
- The chuck jaws must be clear of the 50 mm disc. The helper must warn about short stick-out.

### Indexing by hand on a 40:1 dividing head [S]

Crank turns per tooth = 40 / z.

- z = 20: 40 / 20 = 2 full turns.
- z = 30: 1 1/3 turns, which is 1 turn and 6 holes on an 18-hole circle.

---

## 7. Flat formulas

R = stock radius. s = size across flats. n = number of sides.

| Quantity | Formula |
|---|---|
| Flat distance from axis h | s / 2 |
| Depth of cut | R − h |
| Width of one single flat | 2 √(R² − h²) |
| Cutter X reading (diameter at the tip) | 2 h |
| C step | 360 / n |
| Side length of a sharp polygon | s tan(180° / n) |
| Sharp corners when | s / cos(180° / n) ≤ 2 R |

Examples on a 20 mm bar:

- One flat 2 mm deep: h = 8, width = 2 × √(100 − 64) = 12.000 mm. A 16 mm end mill covers it.
- Hexagon 17 across flats: h = 8.5, depth 1.5, across corners 19.630. Side = 9.815 mm. Corners are sharp.
- Square 14 across flats: across corners 19.799. Side = 14.000 mm.
- Keyway 4 wide, 2.5 deep: floor at 7.5 from the axis, so X reads 15.0 with a 4 mm end mill.

---

## 8. G-code

The dialect stays Fanuc lathe, system A (`js/gcode`, `js/sim/executor.js`). See `gcode-sim.md`. M codes for the C axis and live tools differ between builders. So keep them in `config/gcode.json`.

### 8.1 New words and codes

| Code | Meaning | Mark |
|---|---|---|
| `C_` / `H_` | C angle, absolute / incremental, degrees | [C] |
| M154 / M155 | C axis engage / release | [S] Haas numbers |
| M133 / M134 / M135, speed in `P` | Live tool forward / reverse / stop | [S] Haas numbers |
| G98 | Feed in mm/min, required for milling | [C] for this use |
| G28 H0 | Return C to zero | [C] |
| G83 ... G80 | Face drilling along Z | [S] |
| G87 ... G80 | Side drilling along X | [S], sources disagree |
| G12.1 / G13.1 | Polar interpolation on / off (also G112 / G113) | [S] |
| G17 | Plane for G12.1 | [S] in part; may depend on the control [C] |
| G19 + `G07.1 C_` ... `G07.1 C0` | Cylindrical interpolation on / off; C is the radius | [S], syntax varies |
| M98 `P` / M99 | Subprogram call / return, needed to repeat teeth | [C] here |

Why Haas numbers: they are documented. They do not collide with codes the app already uses. One blog gives M23/M24 and M203/M204 for Fanuc builders [S], but `gcode-sim.md` uses M23/M24 for thread pull-out. S alone keeps meaning the main spindle.

Rules:

- In G12.1, X stays a diameter and C becomes a length in mm, measured as a radius [C]. One blog shows C in degrees. Confirm this before phase 6.
- Inside G12.1 and G07.1, G00 and drilling cycles raise an alarm.
- G12.1 needs the tool at C0 and away from the centre line [C].
- G41/G42 are not supported today, so programs give the cutter centre path.
- Alarms: live cut without M154, G99 with the main spindle stopped, turning code in mill mode, `M03` while C is engaged.

### 8.2 Code changes

| File | Change |
|---|---|
| `js/gcode/parser.js` | Addresses C, H; new G groups; M codes from settings; remove the G17 and G19 rejections |
| `js/gcode/interpreter.js` | C in position and steps, mill mode, M98/M99 |
| New `js/gcode/milling.js` | G83, G87, G12.1 and G07.1, expanded to plain `{x, z, c}` moves |
| `js/sim/executor.js` | C motion, live motor, feed timing with rotation |
| `js/scene/toolpath.js`, `js/ui/gcode-view.js` | Path around the part, end view |

The interpreter stays free of page and 3D code, so Node tests keep working.

### 8.3 Example: hexagon 17 across flats on a 20 mm bar

```
O0002 (HEX 17 AF, 16 MM END MILL, LENGTH 12)
G21 G97 G18
(STOCK D20 L60 BRASS)
T0909                  (radial end mill 16)
M154
G28 H0
M133 P1500
G98
G00 X24.0 Z10.0 C0     (off the end of the bar)
G01 X17.0 F60          (set depth in the air)
G01 Z-4.0 F120         (cutter edge reaches Z-12)
G00 X24.0
Z10.0
H60.0
(repeat from G01 X17.0 for the other five flats)
M135
M155
G28 U0 W0
M30
```

Check: the cutter radius is 8. At Z10 its edge is 2 mm off the end face. Its centre stops at Z-4, so it reaches Z-12. The far end of each flat is curved, as on a real part.

### 8.4 Example: gear, module 1, 20 teeth, 10 mm wide

The blank is already turned to 22 mm from Z0 to Z-25.

```
O0001 (GEAR M1 Z20)
(STOCK D25 L80 BRASS)
T1010                  (gear cutter M1 No.3)
M154
G28 H0
M133 P300
G98
G00 X32.0 Z12.0 C0
M98 P200010            (call O0010 20 times)
M135
M155
G28 U0 W0
M30

O0010 (ONE TOOTH SPACE)
G00 X17.5
G01 Z-21.0 F60
G00 X32.0
Z12.0
H18.0
M99
```

Checks: the start Z12 is more than 10.37 beyond the face at Z0. The end Z-21 is more than 10.37 past the gear face at Z-10. The format `P200010` (repeat count, then program number) is [C].

### 8.5 Square 14 across flats on the end, 8 mm axial end mill

```
G17
T1111
M154
M133 P2000
G98
G00 X40.0 C0 Z2.0
G12.1
G01 Z-10.0 F50
G01 X22.0 F100
C11.0
X-22.0
C-11.0
X22.0
C0
X40.0
G13.1
G00 Z2.0
M135
M155
G18
```

Check: the cutter centre follows a square of half side 11. Minus the 4 mm radius, the part keeps half side 7.

---

## 9. Phases and acceptance tests

Each release raises the version in `config/version.json` (see `CLAUDE.md`). Each phase keeps `node --test tests/*.test.mjs` green.

| Phase | Content | Done when |
|---|---|---|
| 0 | Smoother round parts (already in progress, see the status line) | A 150 mm part shows no visible facets at normal zoom |
| 1 | Milled slice data, turning on it, mesh, undo, speed test | A scripted flat renders; undo restores it exactly; frame budget met on a real phone |
| 2 | C axis, radial end mill, manual controls, collisions | See tests A and B |
| 3 | Save, load, STL, parting off for milled parts | See test C |
| 4 | Disc gear cutter, Divide button, gear helper | See test D |
| 5 | G-code: C, H, live M codes, G98, M98/M99 | Examples 8.3 and 8.4 run without alarms and pass tests B and D |
| 6 | Axial cutters, drills, G83, G87, G12.1, G07.1 | Example 8.5 gives a 14.00 ± 0.10 mm square |

**Test A, single flat.** 20 mm bar, depth 2 mm. Flat distance 8.00 ± 0.02 mm. Width 12.00 ± 0.10 mm. The opposite side stays at radius 10.00.

**Test B, hexagon and keyway.** Hex: all six distances 8.50 ± 0.02 mm, angles 60°. Keyway: width 4.00 ± 0.10 mm at the floor and at the top. The sliver at 13° must still exist.

**Test C, files.** Save, reload, and compare every range: difference 0. A version 1 file loads. The STL is closed, and its volume matches the data within 1 %.

**Test D, gear.** 20 equal spaces. Outside 22.00 ± 0.05, root 17.50 ± 0.05 mm. Chordal thickness 1.57 ± 0.08 mm. A 17-tooth gear matches the involute formula within 0.08 mm.

**Regression.** Manual turning, undercuts, threading marks, hand tools and old programs behave as before.

---

## 10. Effect on existing behaviour

- Parts that were never milled keep today's data, mesh, files and speed.
- The machine can no longer assume that the spindle angle is only decoration.
- The line "The workpiece is a solid of revolution" in `README.md` must change.
- `gcode-sim.md` lists live tooling as not in the first release, and G87 as not planned. Update both when phase 5 and 6 ship.

---

## 11. Risks

| Risk | Effect | Action |
|---|---|---|
| Slow phone | Jerky milling | Measure in phase 1; N = 720 option; rebuild only changed runs |
| Memory from undo and meshes | Browser closes the tab | Copy on write, byte cap, merged segments |
| Two stock forms in one part | Bugs at the boundary between round and milled slices | One access call `solidIntervals(i, a)`; boundary tests |
| Holes in the STL | Part cannot be printed | Closed-surface test on every sample part |
| Coarse axial step on long blanks | Uneven gear width | Gear helper warns and suggests a short blank |
| Wrong C direction or zero | Mirrored patterns | One conversion point; a test with an unequal pattern |
| Unconfirmed codes | Users learn wrong habits | Confirm every [C] item; say "check your machine builder's M codes" |
| 20 manual passes are tedious | Users give up | Divide button, power feed, optional repeat |

---

## 12. Decisions for the owner

1. Data model B with N = 1440? (Recommended.) Or 720 for less memory?
2. Flats first (phases 1 to 3), then gears? (Recommended.)
3. Form cutter error: model the real No. 1–8 cutters (recommended), or cut a perfect involute for any tooth count?
4. Add "Repeat for all divisions" for manual work, or keep every pass manual?
5. M codes: Haas numbers as default (recommended), or the codes of a machine you use?
6. Add a simple Y axis later? It would allow wider flats by hand, but small benchtop lathes rarely have one [C].

---

## 13. Sources

- Gear basics: [Autodesk spur gear calculations](https://help.autodesk.com/cloudhelp/2025/ENU/Inventor-Help/files/GUID-AC237C37-5150-4A61-9A11-C6E3DF4DE38D.htm), [FAMU formulas](https://web1.eng.famu.fsu.edu/me/senior_design/2000/team05/form.html), [NPTEL spur gears](https://archive.nptel.ac.in/content/storage2/courses/116102012/spur%20gears/design%20aspects%20of%20spur%20gear.html), [Engineers Edge](https://engineersedge.com/gear_formula.htm)
- Cutter numbers: [Evolvent Design chart](https://cdn.shopify.com/s/files/1/0424/4249/0019/files/Involute_Gear_Cutter_Chart_-_Evolvent_Design.pdf), [Machinery's Handbook excerpt](https://online.flippingbook.com/view/954046886/883)
- Indexing: [Indexing head](https://wikipedia.com/wiki/Indexing_head), [How to use a dividing head](https://evolventdesign.com/blogs/history/how-to-use-a-dividing-indexing-head)
- Polar interpolation: [G12.1 article](https://industrialmonitordirect.com/blogs/knowledgebase/programming-lathe-hole-patterns-with-polar-interpolation-g121)
- Cylindrical interpolation: [G07.1 article](https://industrialmonitordirect.com/blogs/knowledgebase/fanuc-g071-cylindrical-interpolation-inch-mode-setup), [example](https://cnc-99.blogspot.com/2011/06/how-to-make-cylindrical-interpolation.html)
- Live tool codes: [Haas M133](https://www.haascnc.com/service/codes-settings.type=mcode.machine=lathe.value=M133.html), [Haas lathe M codes](https://haascnc.com/service/online-operator-s-manuals/lathe-operator-s-manual/lathe---m-codes.html), [Mach4 lathe reference](https://support.machmotion.com/link/455)
