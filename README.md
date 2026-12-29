# lathe

3D benchtop mini-lathe simulator (Three.js, mobile friendly). No build step.

## Run it

The app loads its settings with `fetch`, so it must be served over http(s).
Opening `index.html` directly from disk will not work.

    python3 -m http.server 8000      # then open http://localhost:8000/

All paths are relative, so it also works on GitHub Pages under `/lathe/`.

## Changing settings

Edit a file in `config/` and reload the page. If a file is not valid JSON, the
app shows the file name, line and column on screen. Keys starting with `_` are
notes and are ignored. 1 unit = 1 cm unless a key says otherwise.

| File | What is in it |
| :--- | :--- |
| `config/machine.json` | Stock size limits, mesh resolution, travel limits and starting positions, chuck and jaw dimensions, carriage and tailstock envelopes, collision safety margins, Reset Stock behaviour |
| `config/physics.json` | Spindle RPM and acceleration, wood/metal cutting rates and speed hints, depth per pass, tool edge shapes, chisel slider ranges, chips and sparks |
| `config/appearance.json` | UI theme colors, scene background, reflections, lights and work lamp, surface finishes, bench grid, collision flash |
| `config/view.json` | Camera, camera presets, top-down PiP framing and colors |
| `config/ui.json` | Startup choices (material, chuck, tool, PiP, collision guard, DRO mode), jog step, which tools and chisels are listed and their labels |
| `config/tools.json` | Tool definitions. The app currently reads the sizes, labels and units of the mounted tools from it |

`config/materials.json`, `config/audio.json` and `config/blueprints.json` belong
to features in `src/modules/` that the app does not use yet.

Not settings: the decorative shapes of the machine model (bed, headstock and so
on) are code in `js/machine/`, as are the spindle height and chuck face position
they are built around. The three.js version is set in the import map in
`index.html`.

## Code layout

| Path | Contents |
| :--- | :--- |
| `index.html`, `css/styles.css` | Page markup and styles |
| `js/main.js` | Startup and frame loop |
| `js/config.js`, `js/constants.js`, `js/state.js`, `js/events.js` | Settings loader and shared state |
| `js/scene/` | Renderer, cameras, lights, textures and materials |
| `js/machine/` | The lathe model: frame, spindle and chuck, carriage, tailstock, lamp, chisel |
| `js/workpiece/` | Radius profile and the mesh built from it |
| `js/sim/` | Per-frame update, swept-path cutting, collisions, tool shapes |
| `js/input/`, `js/ui/` | Freehand carving, control panels, readout, PiP, bottom sheet |
| `js/particles.js` | Chips and sparks |

In the browser console, `latheSim` exposes the live state for debugging.
