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
  shows the new blank until you tap **Reset Stock Blank**.
- **Controls tab:** readout with zero-set, jog (0.1 or 0.05 mm), power feed in
  mm/rev with auto-stops, threading half-nut, compound rest, and the tailstock
  (live center, center drill, twist drill, Forstner bit).
- **Tools tab:** quick-change tools, or hand turning with a tool rest, gouges,
  chisels and sandpaper grits.
- **Project tab:** blueprint challenges with a score, save/load, STL export.
- **Floating buttons:** undo, redo, caliper (tap the workpiece), sound.
- **In the 3D view:** drag the handwheels; the headstock buttons, speed knob and
  gear lever work.
- **Keyboard:** arrows or WASD jog, Shift for micro-steps, Space for E-stop,
  Ctrl+Z / Ctrl+Y for undo / redo.

Drill a hole before using the boring bar. The thread tools cut a thread only
while the half-nut is engaged.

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
| `config/ui.json` | Startup choices, jog steps, handwheel travel, undo depth, STL detail, which tools are listed and their labels |
| `config/audio.json` | Volume and the synthesized motor, cutting, chatter and collision sounds |
| `config/blueprints.json` | Challenge target profiles, tolerance and holding allowance |
| `config/appearance.json` | UI theme, scene, lights, surface colors of the machine, ghost overlays |
| `config/view.json` | Camera, camera presets, top-down PiP |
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
| `js/sim/` | Per-frame update, cutting, collisions, feed, load, undo, tool shapes, chips |
| `js/input/`, `js/ui/`, `js/project/` | Carving, handwheels, keyboard, caliper; panels and PiP; blueprints and files |
| `js/modules/` | Self-contained libraries: materials, hardware, audio, export, blueprint scoring |

In the browser console, `latheSim` exposes the live state for debugging.

## Known limits

- The workpiece is a solid of revolution around the spindle axis, so off-center
  (eccentric) turning is not possible. There is no follow rest.
- Threads and knurling are surface shading only; they are not in the STL export.
