# lathe

3D benchtop mini-lathe simulator (Three.js, mobile friendly). No build step.

## Run it

The app loads its settings with `fetch`, so it must be served over http(s).
Opening `index.html` directly from disk will not work.

    python3 -m http.server 8000      # then open http://localhost:8000/

All paths are relative, so it also works on GitHub Pages under `/lathe/`.

## Using it

- **Machine tab:** spindle (power, direction, LO/HI gear, speed), 20 materials,
  blank shapes (round, square, hex, tube, live-edge log), size, workholding
  (faceplate, 3-jaw, 4-jaw, ER32 collet, spur drive) and steady rest. A wireframe
  shows the new blank until you tap **New blank** (at the bottom of the tab). Stock sizes are in mm: type one into its field or tap a common size. **Saved setups** keep a material, shape, holder and size under a name.
- **Controls tab:** readout with zero-set, jog (0.1 or 0.05 mm), power feed in
  mm/rev with auto-stops, threading half-nut, compound rest, and the tailstock
  (live center, center drill, twist drill, Forstner bit).
- **Tools tab:** quick-change tools, or hand turning with a tool rest, gouges,
  chisels and sandpaper grits.
- **G-code tab:** run lathe programs (see below).
- **Project tab:** blueprint challenges with a score, save/load (the file keeps the part, the G-code program and the tool table), **Parts** (pieces cut off in this visit, kept until the app closes, each can be saved again), **Photo** (a picture of the 3D view, shared or saved), and **Export file** as STL or 3MF (mm; tick **Real threads** to shape threads into the file), and a part drawing (a side view to scale, saved as a PNG), and **Import STL** (a mesh file in mm: pick the spindle axis, turn end for end, scale it or shrink it to fit the machine, then it loads like Load project), and **Part designer** (**New part** names it and picks the material; **My parts** reopens or deletes saved ones; samples open with **Edit in designer**; programs use tool nose compensation on the finish passes; draw a side profile or type each section, then **Write G-code** for roughing and finishing; tap a section to edit it, **+ Add** for shapes (ball, neck and more) and features; bores, threads, knurls, flats, slots, cross holes and gears; shows the cutting time and bar size; a turned STL can be opened as a design; bars up to 102 mm).
- **Floating buttons:** Undo cut, Redo cut, View, Measure, sound. **View** cycles Work, Iso, Front and Chuck; Work keeps the camera's angle and follows the tool tip. **Measure** (caliper): tap the workpiece for a size; a second tap gives the length between the two points. A tap snaps to a nearby step or groove (within 3 mm), and the ◀ ▶ arrows move the last point one slice. In the G-code tab, Undo typing and Redo typing.
- **Settings tab:** Full screen, Sound, Vibration (a collision buzzes the phone), Graphics, the top view size, the camera presets, the light and collision guard, Choose widgets, Recent messages, **Problem report** (copies the version, browser and recent errors) and **Reset all settings**. Reset asks first and keeps your part, G-code program and tool table. The Light and Top view buttons on the top bar show On or Off.
- **Welcome screen:** after the first visit, one tap anywhere starts the app. The motion stops when the phone asks for reduced motion. **What's new** appears once after an update.
- **Leaving:** the browser asks before you leave with a cut that is not saved yet.
- **First visit:** a few tips open once. **Help** shows them again, and starts
  **Make your first part**, a checklist that ticks itself as you work: spindle on,
  move the tool, cut 2 mm off the diameter over 20 mm, back the tool out, spindle
  off, save project.
- **Saved part:** a cut part is kept on this device. On the next visit, **Continue where you left off** brings it back, or **Start a new blank** discards it.
- **Cut parts are asked about:** New blank, a blueprint start, loading a project or a sample asks first if the part has been cut.
- **Side buttons:** Menu, Widgets, Tools, Help, and Hide, which hides every widget until tapped again. On phones Along and Swivel start hidden; widgets fade when untouched for a few seconds.
- **Remembered:** the camera, and the top view size (Off, Compact, Expanded, Split), are kept across reloads. In Work view only the name is kept: the tool may be elsewhere next time.
- **In the 3D view:** drag the handwheels; the headstock buttons, speed knob and
  gear lever work.
- **Keyboard:** arrows or WASD jog, Shift for micro-steps, Space for E-stop,
  Ctrl+Z / Ctrl+Y for undo / redo.

Drill a hole before using the boring bar. The thread tools cut a thread only
while the half-nut is engaged.

## Flats and gears

Open **Controls > Milling and gears**. Enter the sizes, then follow the steps
shown. Pick a live cutter, lock the C axis, start the cutter, feed past the work
and tap Divide for the next side or tooth. In mill mode the feed is in mm/min.
The steps tick themselves as the machine reaches them (bar size, cutter, divide, C lock and motor, X depth); a tap sets a step by hand. While a job is under way, the line under the load meter shows the side or tooth and the next step, even with the card closed.
**Write program** writes the G-code for the flat or gear. The end mill or gear cutter it needs is added to the first free tool station (T19 and up) if the tool table lacks it, so every size the card offers can be written. A flat's end mill must be at least as wide as the flat.

Limits: flats have 1 to 8 sides; gears are straight spur gears, 12 to 120 teeth,
cut one gap at a time. The bar is held at one end, so a cutter cannot pass the
chuck. Choosing a turning tool releases the C axis.

## G-code simulator

The **G-code** tab runs lathe programs on the same machine you turn by hand.
Pick a sample, or type, paste or open a `.nc` file, then tap **Start** (**Write** is the editor, **Run** the run controls, **Setup** the tool table). On a short phone the keypad and the mode row appear while you type. **Samples…** shows a card for each sample: a picture of its tool path, the material, the run time at 1× and the level. **My programs** keeps named copies of your programs on this phone (Open, Delete). **Save** names the file after the title, such as `O0007-hex-nut-m16.nc`.
**Check** shows the toolpath as a flat drawing, **Run** has the readouts, Single Block and the feed override, with **More run options** for Optional Stop, Block Skip, Dry Run, the other overrides, the speed and Run to the cursor line, and **Setup** sets the tool table and
work offsets. Errors name the line. When Start is off, the line under the buttons says why. On a wide screen the keypad is hidden until **More › Keypad**. While a program runs the manual controls are
locked; **Reset** stops it and gives them back.

X is a diameter, lengths are in mm (or inch with G20). A comment such as
`(STOCK D40 L80 ALU)` mounts that blank if the current one is untouched. Choosing a
sample, or Start after a part was cut off, asks first and then mounts a fresh one. Picking a sample, opening a file or New keeps your own program: **Get back my program** brings it back, even after a reload. When a simple error has a safe fix, such as a cut with no feed (G99, mm/rev), a **Fix it** button writes it into the program; Undo takes it back.

Supported (Fanuc, G-code system A):

- G00-G04, G18, G20, G21, G28, G32, G40, G50, G54-G59, G96-G99
- Cycles: G90, G92, G94, G70, G71, G72, G75, G76, G80
- M00-M05, M08, M09, M30, M41, M42, and T words (T0101 = station 1, offset 1)

On a phone the **Run view** strip has 1×, 5× and Max speeds, a progress bar with
time left, and **Zoom to cut** (on by default: Start moves the camera to the
tool; turn it off to keep your view). When the program ends, a card shows the time,
the parts cut off, **Save STL** (the last part cut off) and **Run again**. The screen
stays awake while a program runs (`config/ui.json` "keepAwake"; browsers may refuse).

Other codes are rejected with an error. There are no subprograms or macros, no
`,C`/`,R` chamfer words, and **no nose radius compensation** (G41/G42): the path
is not corrected for the tool tip, so tapers and arcs can differ from a real part.

This is a training simulator. A program that runs here is not proven safe: verify
it on your own machine and control. The full plan and code reference are in
`gcode-sim.md`.

## Changing settings

Edit a file in `config/` and reload the page. If a file is not valid JSON, the
app shows the file name, line and column on screen. Keys starting with `_` are
notes and are ignored. 1 unit = 1 cm unless a key says otherwise.

| File | What is in it |
| :--- | :--- |
| `config/machine.json` | Stock limits, mesh resolution, travel limits, workholding choices and size limits, carriage and tailstock envelopes, steady rest, parting-off and boring limits, gears, chuck guard, collision margins |
| `config/physics.json` | Spindle speeds, cutting rates, power feed rates, thread pitches, surface finish, sandpaper grits, heat, motor load and stall, chatter, knurling, chisel slider ranges |
| `config/materials.json` | Materials (speeds, hardness, colors, chips), stock shaders, blank shapes, chip pools, motor power and load model |
| `config/tools.json` | Mounted tools (outline, sizes, finish, reach), hand tools, drills, and the dimensions of the add-on hardware and workholding |
| `config/ui.json` | Startup choices, jog steps, handwheel travel, undo depth, STL detail levels (Draft, Normal, Fine), which tools are listed and their labels, the Help tips and the first-part steps, Settings texts, message length (`messages`), What's new notes by version (`whatsNew`, keyed by the version in `version.json`) |
| `config/audio.json` | Volume and the synthesized motor, cutting, chatter and collision sounds |
| `config/blueprints.json` | Challenge target profiles, tolerance and holding allowance |
| `config/appearance.json` | UI theme, scene, lights, surface colors of the machine, ghost overlays |
| `config/view.json` | Camera, camera presets, top-down PiP, graphics levels, and `rest`: how often the 3D view is drawn while nothing moves |
| `config/gcode.json` | G-code simulator: speeds, run-view speed buttons, travel limits, default tool table and work offsets, samples |
| `config/view.json` (`workFocus`) | Run view camera: start on or off, distance to the tool |
| `config/version.json` | Version shown on the welcome screen |

For parts shared by the machine and the add-on hardware (red, yellow, steel and
so on) the colors in `appearance.json` apply, not the ones in `tools.json`.

Not settings: the decorative shapes of the machine model (bed, headstock and so
on) are code in `js/machine/`, as are the spindle height and chuck face position
they are built around. The three.js version is set in the import map in
`index.html`.

## Code layout

| Path | Contents |
| :--- | :--- |
| `index.html`, `css/styles.css` | Page markup and styles |
| `js/main.js` | Startup and frame loop |
| `js/config.js`, `js/constants.js`, `js/state.js`, `js/events.js`, `js/kit.js` | Settings loader and shared state |
| `js/scene/` | Renderer, cameras, lights, textures, new-blank preview |
| `js/machine/` | The lathe model: frame, spindle and workholding, carriage, tailstock, lamp, hand tool, add-ons |
| `js/workpiece/` | Outer and bore profile, the mesh built from it, parted-off pieces |
| `js/sim/` | Per-frame update, cutting, collisions, feed, load, undo, tool shapes, chips, G-code executor |
| `js/gcode/` | G-code lexer, parser, interpreter and cycles (no DOM; tested with `node --test tests/*.test.mjs`) |
| `js/input/`, `js/ui/`, `js/project/` | Carving, handwheels, keyboard, caliper; panels and PiP; blueprints and files |
| `js/modules/` | Self-contained libraries: materials, hardware, audio, export, blueprint scoring |

In the browser console, `latheSim` exposes the live state for debugging.

## Known limits

- The workpiece is a solid of revolution around the spindle axis, so off-center
  (eccentric) turning is not possible. There is no follow rest.
- Threads are surface shading on screen. The STL and 3MF files show them only when
  **Real threads** is ticked in the save box: outside threads on turned slices, and
  inside threads in plain or milled bores (the hex nut sample). The hex nut and
  the hex bolt samples are both M16x2, so their threads fit. Knurls, and outside
  threads on milled flats, are not in the file (the save box says so).
