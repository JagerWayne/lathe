# G-code UI: technical document

This document describes the G-code user interface of Lathe Sim as it is today. It also gives a brief for a better one. A developer or designer can use it to replace the UI without reading all the code.

- **Sections 1 to 10 are facts.** They come from the code and from screenshots.
- **Sections 11 to 14 are PROPOSALS.** Nothing in them is built.

Screens were measured with Playwright (Chromium, software WebGL) at 360×640, 412×915 and 1280×800, on the uncommitted working tree after version 0.8 (30 December 2026). A real phone browser adds its own bars, so real screens have less height.

Related files: `gcode-sim.md` (dialect and code reference), `gears.md` (C axis and live tools), `README.md`.

## Contents

1. Files and responsibilities
2. Screen map
3. Controls
4. Screen states
5. User flows
6. Data contract between UI and engine
7. Settings, config and storage
8. Dependencies and coupling points
9. Accessibility and touch sizes
10. Current problems
11. PROPOSAL: redesign brief
12. PROPOSAL: stable interface
13. PROPOSAL: migration plan
14. PROPOSAL: acceptance tests

---

## 1. Files and responsibilities

| File | Role | UI or engine |
|---|---|---|
| `index.html` | Static markup: `#tab-gcode`, `#gc-strip`, `#cut-part-dialog`, loader file list | UI |
| `css/gcode.css` | All G-code styles, full-height drawer, run view, readout widgets | UI |
| `js/ui/gcode-tab.js` | The controller. Wires every control, owns view state, polls status | UI |
| `js/ui/gcode-editor.js` | Editor: textarea, colour layer, line numbers, keypad, find | UI |
| `js/ui/gcode-words.js` | `meaning(word)`: plain English for a tapped word | UI (pure) |
| `js/ui/gcode-view.js` | `createView()`: 2D canvas of stock and toolpath | UI |
| `js/ui/gcode-settings.js` | `createSettings()`: work offsets and tool table forms | UI |
| `js/ui/gcode-widgets.js` | `addProgramWidgets()`: floating Program widgets | UI |
| `js/ui/widgets.js` | Widget engine: `createWidget`, `createButton`, `createLever`, `setText`, `setProgramMode`, layout | UI (shared) |
| `js/ui/sheet.js`, `js/ui/sidebar.js` | Drawer snap and tabs; Menu button | UI (shared) |
| `js/ui/cut-part.js` | "Part cut off" dialog | UI (shared) |
| `js/ui/toast.js` | `notify(text)`: 2.6 s message in `#info-toast` | UI (shared) |
| `js/ui/milling.js` | "Milling and gears" card in the **Controls** tab, and `#mill-line` readout | UI (manual milling) |
| `js/project/program-files.js` | Samples, autosave, save `.nc`, renumber | Data |
| `js/scene/toolpath.js` | `showToolpath(path)`: 3D path lines | Scene (called by the engine) |
| `js/sim/executor.js` | Runs the program. The UI's only engine API | Engine |
| `js/gcode/*.js` | Lexer, parser, interpreter, cycles, alarms. No DOM use by the UI | Engine |
| `config/gcode.json` | Speeds, limits, tool table, offsets, keypad, samples | Config |
| `config/ui.json` | Widget list (`widgets.items`), mounted tools, STL name texts | Config |

`js/ui/milling.js` does not create or run G-code. It helps with manual milling (flats and gears). A new G-code UI does not need it.

`index.html` loads `js/ui/gcode-tab.js` as its own module, after `js/main.js`. Nothing imports `gcode-tab.js`.

---

## 2. Screen map

### 2.1 Regions

| Region | Selector | Shown when |
|---|---|---|
| Drawer (bottom sheet; right panel from 820 px wide) | `#bottom-sheet` | Unless `body.drawer-hidden` |
| Drawer tabs | `.tab-btn[data-tab]` (machine, controls, tools, gcode, view, project) | With the drawer. `tools` hides while its widget button is on (`in-widget`) |
| G-code panel | `#tab-gcode` | `.tab-panel.active` |
| Sub-view: Edit | `#gc-view-edit` | `[data-view=edit]` pressed |
| Sub-view: Check | `#gc-view-check` | `[data-view=check]` |
| Sub-view: Run | `#gc-view-run` | `[data-view=run]` |
| Sub-view: Tools | `#gc-view-setup` | `[data-view=setup]` |
| Run view strip | `#gc-strip` | `body.gc-runview`, and not `body.splash` |
| Program widgets | `#widgets .widget#w-gc-*` | Widget environment is `program` |
| Side buttons | `#side-bar` (`#btn-drawer`, `#btn-widgets`, `#btn-tool-picker`) | Hidden on small screens while `body.gc-full` |
| Top bar with E-stop | `#top-bar`, `#btn-estop` | Always |
| Parting dialog | `#cut-part-dialog` | A piece is parted off |

"Small screen" means `innerWidth < 820 || innerHeight <= 500`. The rule appears three times: `phone()` in `gcode-tab.js`, `smallScreen()` in `widgets.js`, and media queries in `gcode.css`.

### 2.2 Phone 360×640, Edit view (drawer full)

```
┌──────────────────────────────────┐
│ RPM  Stock  X  Z   [PiP][LED][STOP]  #top-bar (64 px)
├──────────────────────────────────┤
│              ▁▁▁                 │  #sheet-handle-area
│ Machine Controls [G-code] View Project
│ Training simulator…       Ready  │  .gc-training, #gc-state
│ [Edit][Check][Run][Tools][▼Smaller]  .gc-head
│ [Cycle Start][Feed Hold][Reset][Run view]  .gc-run
│ (#gc-alarm, only with an error)  │
│ [Samples▾][New][Open][Save][Undo]│  .gc-tools (5 columns, 2 rows)
│ [Redo][Find][Renumber][Keyboard] │
│ ┌──────────────────────────────┐ │
│ │ 1 %                          │ │  #gc-editor
│ │ 2 O0001 (FACE AND TURN)      │ │  336×124 px = 6 lines
│ │ …                            │ │
│ └──────────────────────────────┘ │  #gc-warn, #gc-info
│  G M T S F X Z U W R             │  #gc-pad .gc-keypad
│  I K P Q N 7 8 9 ( )             │  145 px tall
│  4 5 6 / ; 1 2 3 , %             │  keys 31×34
│  -   0   .   ␣   ⌫   ⏎           │  keys 54×34
└──────────────────────────────────┘
```

`#gc-preview` is hidden when the screen height is 759 px or less.

### 2.3 Phone 412×915, Edit view

Same as above, plus a 78 px toolpath preview (`#gc-preview`) between the toolbar and the editor. The editor is 388×315 px (15 lines). Keys are 36×34.

```
│ [Samples▾][New][Open][Save][Undo]
│ [Redo][Find][Renumber][Keyboard]
│ ┌ #gc-preview 388×78 ──────────┐ │
│ └──────────────────────────────┘ │
│ ┌ #gc-editor 388×315 ──────────┐ │
│ └──────────────────────────────┘ │
│  keypad                          │
```

### 2.4 Phone, "Smaller" drawer (`▼ Smaller` pressed)

The drawer drops to half height. The machine and the program widgets show above it. The editor shrinks to its 96 px minimum, and the keypad falls below the screen edge. You scroll `.sheet-body` to reach it.

### 2.5 Phone, run view (`body.gc-runview`)

```
┌──────────────────────────────────┐
│ RPM  Stock  X  Z   [PiP][LED][STOP]
│ LOAD ▮▯▯▯▯▯                      │
│ [↶]                ┌ TOP-DOWN 2D┐│
│ [↷]                └────────────┘│
│ [⌀?]        3D machine           │
│ [🔊]                             │
│ ┌Block─────────┐┌Position┐┌Feed%┐│  widgets
│ └──────────────┘└────────┘│ ▮   ││
│ [START][HOLD][Single][RESET]└───┘│
│ ┌ #gc-strip ─────────┐    [▲Menu]│
│ │ 9  M08   #gc-prev  │  [Widgets]│
│ │10  G00…  #gc-cur   │    [Tools]│
│ │11  G01…  #gc-next  │           │
│ │ state/alarm [Editor]│          │  #gc-strip-state, #gc-exit
│ │ Training simulator…│           │  .gc-note
│ └────────────────────┘           │
└──────────────────────────────────┘
```

### 2.6 Desktop 1280×800

The drawer is a panel on the right (390 px wide). `#gc-size` is hidden. The 3D machine fills the rest.

```
┌──────────────────────────────────────────────────────────────────────┐
│ RPM Stock X Z                                        [PiP][LED][STOP]│
│ LOAD ▮▯▯                                        ┌─ #bottom-sheet ───┐│
│ ┌PiP──┐                                         │ tabs              ││
│ └─────┘              3D machine                 │ note      state   ││
│                      + 3D toolpath              │ Edit Check Run Tools│
│                                                 │ Start Hold Reset RunView
│                                                 │ toolbar (2 rows)  ││
│                                                 │ preview           ││
│                                          [Menu] │ editor (8 lines)  ││
│ [Position]                            [Widgets] │                   ││
│ [↶][↷][⌀?][🔊][START][HOLD][Single][RESET][Feed%][Block] [Tools] │ keypad │
└──────────────────────────────────────────────────────────────────────┘
```

On the desktop the widgets repeat controls that are already in the open drawer.

### 2.7 Check view

```
│ head, run row                    │
│ ┌ #gc-check (fills the height) ┐ │  chuck left, stock grey,
│ │ ▌▭▭▭▭▭▭▭ ┄┄ path            │ │  red dot = tool tip
│ └──────────────────────────────┘ │
│ Dashed: rapid. Blue: cut. …      │  .hint
│ [Show all moves]                 │  #gc-fit
```

### 2.8 Run sub-view

```
│ [Single Block] [Optional Stop]   │
│ [Block Skip]   [Dry Run]         │
│ ┌ card ────────────────────────┐ │
│ │ Feed override      100 %  ──●─ │
│ │ Spindle override   100 %  ──●─ │
│ │ Rapid override      [100 %▾] │ │
│ │ Simulation speed    [1×▾]    │ │
│ │ [Run to the cursor line]     │ │
│ └──────────────────────────────┘ │
│ ┌ Position (work) │ To go ─────┐ │
│ │ Now / Next blocks            │ │
│ │ S … rpm  F … mm/rev  T0101   │ │
│ │ Time 0:00 of about 1:29      │ │
│ └──────────────────────────────┘ │
```

It scrolls at 360×640 (593 px of content in 366 px).

### 2.9 Tools sub-view

```
│ WORK OFFSETS (MM)                │
│ G54  X[0]  Z[79]                 │
│ …    G55 to G59                  │
│ [Set Z zero here]                │
│ TOOL TABLE                       │
│ T1 [RH Turning ▾]                │
│   Size  OffsetX  OffsetZ  NoseR  │
│   Tip 0-9                        │
│ … 18 stations                    │
│ [Restore default tools and offsets]
```

3724 px of content. At 360×640 the visible part is 366 px.

### 2.10 Parting dialog

```
┌──────────── Part cut off ───────────┐
│ Length 30.6 mm, largest Ø30.0 mm    │  #cut-part-size
│ File name                           │  #cut-part-name-label
│ [face-and-turn              ] .stl  │  #cut-part-name
│ [Save (STL file)]      [Discard]    │  #cut-part-save, #cut-part-discard
└─────────────────────────────────────┘
```

---

## 3. Controls

"Lockable" means the control has class `gc-lockable`. `refresh()` disables it while the state is `running` or `hold`. All other controls stay enabled. "busy" below means `running` or `hold`.

### 3.1 Header and run row

| Selector | Label | Action | Calls | Enabled / disabled |
|---|---|---|---|---|
| `#gc-state` | state name | Read only. `title` holds `status.message` | `refresh()` | — |
| `[data-view=edit]` | Edit | Show editor | `show('edit')` | Always. `aria-pressed` marks the current view |
| `[data-view=check]` | Check | Show 2D check | `show('check')` | Always |
| `[data-view=run]` | Run | Show run options | `show('run')` | Always. It does **not** start the program |
| `[data-view=setup]` | Tools | Show tool table and offsets | `show('setup')` | Always. Internal name is `setup` |
| `#gc-size` | ▲ Full / ▼ Smaller | Toggle drawer height | toggles `body.gc-full` | Hidden on large screens |
| `#gc-start` | Cycle Start | Start or continue | `cycleStart()` → `exec.start()` | Always clickable. See 4.2 |
| `#gc-hold` | Feed Hold | Hold the feed | `exec.hold()` | Always clickable. Works only in `running` |
| `#gc-reset` | Reset | Stop and rewind | `exec.reset()`, `check()` | Always |
| `#gc-runview` | Run view | Hide the drawer, show strip | `check()`, `runView(true)` | Always |

Cycle Start has a green background. None of the run buttons is ever disabled.

### 3.2 Alarm box

| Selector | Content | Action |
|---|---|---|
| `#gc-alarm` | Box, hidden without an alarm | Tap: `show('edit')`, `editor.goto(alarm.line)` |
| `#gc-alarm-head` | `Error {code} · line {n} · N{block} · {k} more` | — |
| `#gc-alarm-text` | `alarm.message` | — |
| `#gc-alarm-hint` | `Fix: {alarm.hint}` | — |

The alarm shown is `status.alarm`, else the first of `load().alarms`.

### 3.3 Edit view toolbar

| Selector | Label | Action | Calls | Lockable |
|---|---|---|---|---|
| `#gc-sample` | Samples… (select, `<optgroup>` by `sample.group`) | Load a sample and mount a new blank | `open(sampleText(s), '<name>: new blank mounted', true)` | yes |
| `#gc-new` | New | Load an empty program skeleton | `open(...)` | yes |
| `#gc-open` | Open | Open the file picker | `#gc-file.click()` | yes |
| `#gc-file` | (hidden input; `.nc,.txt,.tap,.gcode,.cnc`) | Read the file | `open(text, 'Opened <name>')`. Over `maxSourceBytes`: toast "That file is too large" | — |
| `#gc-save` | Save | Download `O<number>.nc` or `program.nc` | `saveProgramFile(editor.text)` | no |
| `#gc-undo` | Undo | Undo text edit | `editor.undo()` (`execCommand`) | yes |
| `#gc-redo` | Redo | Redo text edit | `editor.redo()` | yes |
| `#gc-find-toggle` | Find | Show or hide `#gc-findbar` | toggles `hidden` | no |
| `#gc-find` | placeholder "Find" | Enter searches | `editor.find(value)` | no |
| `#gc-find-next` | Next | Find next, wraps round, ignores case. Toast "Not found" | `editor.find(value)` | no |
| `#gc-renum` | Renumber | N10, N20…; moves P and Q of G70–G73 | `open(renumber(text), 'Blocks renumbered')` | yes |
| `#gc-keyboard` | Keyboard (`aria-pressed`) | Swap keypad for the system keyboard | `editor.keyboard(on)`, `#gc-pad.hidden` | no |

The toolbar is a grid of 5 equal columns, so it wraps to two rows (85 px high). The sample list takes two columns. `open()` refuses while busy with "Press Reset first".

### 3.4 Editor, preview and keypad

| Element | Selector | Behaviour |
|---|---|---|
| Preview | `#gc-preview` | 2D path, cursor line highlighted. Tap: `show('check')` |
| Editor | `#gc-editor textarea` (`aria-label="G-code program"`) | `inputmode="none"` by default, so no system keyboard. `readOnly` while busy |
| Colour layer | `.gc-lines .gc-line` (`.cursor`, `.current`, `.error`) | Grey cursor, green current block, red error line |
| Token colours | `.gc-t-g`, `-m`, `-xz`, `-fst`, `-pq`, `-n`, `-c` | G, M, coordinates, F/S/T, other words, N/O/symbols, comments |
| Tap a word | click on textarea | `#gc-info` shows `meaning(word)`. Comment: "Comment: ignored by the machine" |
| Warning | `#gc-warn` | First `load().warnings` item, only when there is no alarm: "Note, line n: …" |
| Keypad | `#gc-pad .gc-keypad button` | Keys from `gcode.json` `keypad`. `aria-label`: Space, Delete, New line, or the character. Adds a space before a new word. `.off` while busy |

The keypad pairs the config rows, so 7 config rows make 4 screen rows.

### 3.5 Check view

| Selector | Label | Action |
|---|---|---|
| `#gc-check` | canvas | Tap within 16 px of a move: `show('edit')`, `editor.goto(line)`. A cut wins over a rapid on the same spot |
| `#gc-fit` | Show all moves / Show the part | Toggle `fitAll`, redraw |

Colours in 2D: rapid grey dashed, feed cyan, thread orange, current line yellow and thick. The 3D path (`toolpath.js`) uses the same colours: grey dashed rapid, cyan feed, orange thread.

### 3.6 Run sub-view

| Selector | Label | Calls |
|---|---|---|
| `#gc-single` | Single Block | `exec.setOption('singleBlock', !on)` |
| `#gc-ostop` | Optional Stop | `exec.setOption('optionalStop', !on)` |
| `#gc-skip` | Block Skip | `exec.setOption('blockSkip', !on)`, then `check()` (the path changes) |
| `#gc-dry` | Dry Run | `exec.setOption('dryRun', !on)` |
| `#gc-ov-feed` (+ `#gc-ov-feed-val`) | Feed override, 0–150 %, step 10 | `exec.setOverride('feed', v)` on `input` |
| `#gc-ov-spindle` (+ `#gc-ov-spindle-val`) | Spindle override, 50–120 %, step 10 | `exec.setOverride('spindle', v)` |
| `#gc-ov-rapid` | Rapid override: F0, 25, 50, 100 % | `exec.setOverride('rapid', v)` |
| `#gc-speed` | Simulation speed: 0.25×, 1×, 2×, 5×, 10×, Max (0) | `exec.setSpeed(v)` |
| `#gc-runto` | Run to the cursor line | `cycleStart(editor.cursor)` → `exec.runToLine(line)` |

The four option buttons use `aria-pressed`. All run controls stay enabled in every state.

Readouts: `#gc-pos` (work X, Z, 3 decimals), `#gc-togo`, `#gc-blocks` (Now / Next), `#gc-fst` (S rpm, F, unit, tool), `#gc-time` (elapsed of estimate).

### 3.7 Tools sub-view (built by `createSettings`)

No ids. Rebuilt each time the view opens.

| Element | Selector | Action |
|---|---|---|
| Offset X, Z per G54–G59 | `.gc-fields input[type=number]` | on `change`: `exec.setSettings({workOffsets})` |
| Set Z zero here | `.btn.primary` | `exec.setZeroHere()` (G54 Z only) |
| Tool type per station | `.gc-toolhead select` | `exec.setSettings({tools})`. Options: `ui.json` `mountedTools`, then the live tools in `tools.json` `liveTools`. A new type sets `size: null` |
| Size, Offset X, Offset Z, Nose R, Tip | `.gc-tool .gc-field input` | `exec.setSettings({tools})`. Empty size = `null`. For the gear cutter, Size is replaced by Module and Cutter 1-8 |
| Restore default tools and offsets | last `.btn` | writes `null` for every station and offset |

Every change passes through `applySettings()`. While busy it shows "Press Reset first" and changes nothing. The inputs are not disabled.

### 3.8 Run view strip

| Selector | Content |
|---|---|
| `#gc-prev`, `#gc-cur`, `#gc-next` | Three program lines around the current one |
| `#gc-strip-state` (`role="status"`) | `State · message`, or `Error code, line n: message hint` |
| `#gc-strip.alarm` | Red background |
| `#gc-exit` "Editor" | `runView(false)`; restores the full drawer if the G-code tab is active |

### 3.9 Program widgets

Created by `addProgramWidgets(exec, {active, readout})`. A tap on a button widget clicks the drawer button by id, so both act the same.

| Widget id | Label / text | Acts on | Default on |
|---|---|---|---|
| `#w-gc-start` | Cycle / START (lit while running) | `#gc-start` | yes |
| `#w-gc-hold` | Feed / HOLD (lit in hold) | `#gc-hold` | yes |
| `#w-gc-single` | Single / ON, OFF | `#gc-single` | yes |
| `#w-gc-reset` | Program / RESET | `#gc-reset` | yes |
| `#w-gc-ostop` | Opt stop / ON, OFF | `#gc-ostop` | no |
| `#w-gc-dry` | Dry run / ON, OFF | `#gc-dry` | no |
| `#w-gc-feed` | Feed % lever | `exec.setOverride('feed')`. Hold: "100 %" | yes |
| `#w-gc-spindle` | Spin % lever | `exec.setOverride('spindle')`. Hold: "100 %" | no |
| `#w-gc-block` | Block readout (current, next) | `readout()` | yes |
| `#w-gc-pos` | Position readout (X, Z, 2 decimals) | `exec.status()` | yes |

No widget exists for Block Skip, rapid override, speed or run-to-line.

Widget environment: `setProgramMode(() => active() || busy)`. It returns `true` while the G-code tab is the active tab (even with the drawer hidden) or a program is busy. `widgets.js` then switches to the `program` set. Widgets hide when the drawer is open and full (`.snap-full`, or `gc-full` on a small screen). The widget menu (`#btn-widgets`) turns each widget on or off. Widgets can be dragged, resized and locked.

### 3.10 Parting dialog

| Selector | Action |
|---|---|
| `#cut-part-form` submit (`#cut-part-save`, or Enter in the name) | `downloadStl(stl, name, default)` |
| `#cut-part-discard` | `removePiece(piece)` |
| Escape | Blocked |

The suggested name is the running program's title comment (`O0001 (FACE AND TURN)` → `face-and-turn`), else the last name used, else `lathe-cut-part`. Several cut pieces are asked in turn. `ui.json` `askAboutCutPart: false` turns the dialog off. Texts come from `ui.json` `stlName`.

`#stl-dialog` (export from the Project tab) uses the same style. It is not part of the G-code UI.

---

## 4. Screen states

### 4.1 Engine states and what the screen shows

| State | `#gc-state` | Meaning | Screen |
|---|---|---|---|
| `idle` | Empty | No runnable blocks | No marks |
| `ready` | Ready | Program compiled, can start | Cursor line grey |
| `running` | Running | Moving | Current line green. Editor read only, keypad and lockable buttons dim. `body.gc-busy` disables `#btn-tool-picker`. START lit |
| `hold` | Feed hold | Paused; spindle still turns | As running. HOLD lit. Message says why: "Feed hold.", "Single block.", "Stopped before the chosen line.", "M00: press Cycle Start to continue.", "M01: …" |
| `stopped` | Stopped | E-stop during a run, or E-stop active at start | Editor unlocked. Message "E-stop pressed. Reset before running again." |
| `alarm` | Alarm | Compile error or run fault | `#gc-alarm` box, error line red, strip red. Run faults also show `#collision-toast` |
| `done` | Finished | Program ended | Last line stays green. Message "Program finished." |

"Single block" is not a separate state. It is `hold` with the message "Single block.".

### 4.2 What Cycle Start does

| State | Result |
|---|---|
| `running` | Nothing |
| `hold` | Continue (not while E-stop is pressed) |
| `stopped` or `alarm` after a run | Toast "Press Reset first" |
| `ready`, `done`, `idle`, or edited text | Load if edited, then `exec.start()` |
| Program has compile errors | Stays `alarm`. The alarm box is the only feedback |
| Chuck guard open with interlock on | Stays `ready`, toast "Close the chuck guard first." |
| E-stop pressed | `stopped`, "Release the E-stop, then press Cycle Start." |

On a small screen a successful start also opens the run view.

### 4.3 Parting dialog state

The dialog is modal. The executor freezes while `#cut-part-dialog` is open. `status().state` still says `running`, so the screen behind still reads "Running". The run continues after Save or Discard.

### 4.4 Other states

- **Unchecked edit:** `dirty` is true for up to 500 ms after typing. Then `check()` loads the program.
- **Tab not active:** `check()` does nothing. This stops a `(STOCK …)` comment from changing the blank while you work by hand.
- **Splash:** `#gc-strip` is hidden.

---

## 5. User flows

### 5.1 Load a sample and run it (phone)

1. Tap the **G-code** tab. The drawer goes full.
2. Choose from **Samples…**. A new blank mounts. The editor shows the program.
3. Tap **Cycle Start**. The run view opens. The machine runs.
4. If the program parts the piece off, the parting dialog opens. Name the file. Tap **Save (STL file)** or **Discard**.
5. The state becomes **Finished**. Tap **Editor** to return.

### 5.2 Write and check

1. Tap **New**.
2. Type with the keypad. After 500 ms the program is checked.
3. Read the alarm box. Tap it to jump to the line.
4. Tap the preview or **Check**. Tap a move to jump to its line.

### 5.3 Prove out a program

1. Open **Run**. Turn on **Single Block** and, if wanted, **Dry Run**.
2. Tap **Cycle Start**. The first block runs, then holds.
3. Tap **Cycle Start** for each next block.
4. Or put the cursor on a line, open **Run**, and tap **Run to the cursor line**.

### 5.4 Stop and recover

1. **Feed Hold** pauses. **Cycle Start** continues. A thread pass finishes before the hold.
2. **STOP** (top bar) ends the run. Release with the same button (it reads RESET). Then tap program **Reset**, then **Cycle Start**.
3. After an alarm: tap **Reset**, fix the line, tap **Cycle Start**.

### 5.5 Set work zero

1. Move the tool by hand to the part face.
2. Open G-code **Tools**.
3. Tap **Set Z zero here**.

### 5.6 Run again after parting

If the bar was parted off and the program has a `(STOCK …)` comment, Cycle Start mounts a new blank. The toast says "New blank mounted for the program".

---

## 6. Data contract between UI and engine

The UI talks to the engine only through `js/sim/executor.js`.

### 6.1 Functions

| Function | Arguments | Returns / effect |
|---|---|---|
| `load(text, {freshBlank})` | source string; `freshBlank` mounts the STOCK blank even after cutting | `{alarms, warnings, steps, blocks}`. Resets any run. Updates the 3D path |
| `start()` | — | Cycle start or continue |
| `hold()` | — | Feed hold |
| `reset()` | — | Stop, spindle off, rewind, back off after a crash |
| `runToLine(line)` | 0-based line | Run, then hold before that line |
| `setOption(name, bool)` | `singleBlock`, `optionalStop`, `blockSkip`, `dryRun` | All off at start. Not saved |
| `setOverride(name, percent)` | `feed`, `rapid`, `spindle` | Clamped to config limits. Not saved |
| `setSpeed(mult)` | number ≥ 0; 0 = as fast as possible | — |
| `getSettings()` | — | `{tools, workOffsets}` |
| `setSettings(partial)` | see 6.5; `null` entry = back to default | Saves, rebuilds, returns settings |
| `setZeroHere()` | — | G54 Z at the tool tip. Ignored while busy |
| `status()` | — | see 6.2 |
| `subscribe(fn)` | `fn(status)` | Returns an unsubscribe function |
| `isBusy()` | — | `true` in `running` or `hold` |
| `getPath()` | — | `[{from:{x,z}, to:{x,z}, type, line}]` |
| `frame(dt)`, `tick(dt)`, `debug.manual` | frame loop and tests | The UI must not call these |

### 6.2 `status()`

| Field | Type | Notes |
|---|---|---|
| `state` | string | `idle`, `ready`, `running`, `hold`, `stopped`, `alarm`, `done` |
| `line` | number | 0-based source line. The alarm line when there is an alarm |
| `block` | number | Index into `load().blocks` |
| `message` | string | Human text |
| `alarm` | `null` or `{code, line, message, hint}` | `code` is a string |
| `position.work`, `.machine`, `.toGo` | `{x, z}` mm | X is a **diameter**. `toGo` is zero when not busy |
| `spindle` | number | rpm now |
| `feed`, `feedMode` | number, `'rev'` or `'min'` | Programmed F |
| `tool` | string | `'T0101'` or `''` |
| `elapsed`, `estimated` | seconds | Estimate at 100 %, without spindle run-up |
| `options`, `overrides`, `speed` | objects, number | Current values |

`load().blocks` items hold `{line, n}`. The UI uses them to find the next block. `warnings` items hold `{line, col, message}`.

Run fault codes with built-in hints: `911` rapid into stock, `912` collision, `913` motor stall, `914` spindle switched off. `903` means the program is too long. Other codes come from `js/gcode/`.

### 6.3 `getPath()`

Machine millimetres. X is a diameter. Z0 is the chuck face. `type` is `rapid`, `feed` or `thread`. `line` is 0-based.

### 6.4 Events

- `exec.subscribe(fn)`: on state or line change, and about 10 times a second while running.
- `gcode-tab.js` also calls `refresh()` every 120 ms while the tab is active, a run is busy, or the run view is open. Positions update this way.
- `events.pieceCut(cut)` (`js/events.js`): `cut = {piece, stl, length, dia}` in mm. `cut-part.js` sets this handler.
- `events.notify(text)`: the engine's toast messages.
- The `events` object holds one handler per name. A new handler replaces the old one.

### 6.5 Settings shape

```js
{
  tools: {
    "1": { tool: "turnRH", size: null, offsetX: 0, offsetZ: 0, noseRadius: 0.8, tip: 3 },
    // stations 1 to 18. size is an object for the gear cutter: {module, number}
  },
  workOffsets: { G54: { x: 0, z: 79 }, /* G55 … G59 */ }
}
```

`workOffsets.*.z` follows the blank (`stock length − facingAllowanceMm`) until the user sets it.

### 6.6 Toast messages from the G-code UI and engine

"Press Reset first", "That file is too large", "Opened …", "New program. Undo brings the old one back.", "Blocks renumbered", "Not found", "…: new blank mounted", "Close the chuck guard first.", "New blank mounted for the program", "Switched to the toolpost for the program", "Work Z zero set at the tool", "Locked while a program runs. Press Reset to stop it."

---

## 7. Settings, config and storage

### 7.1 `config/gcode.json` keys the UI reads

| Key | Used for |
|---|---|
| `samples` | `[{id, name, group, lines[]}]`. Today 13 samples in 5 groups: Basics, Hardware, Machine parts, Turned shapes, Milled |
| `keypad` | 7 rows of keys; `space`, `backspace`, `newline` are special |
| `overrides.feed`, `.spindle` | `min`, `max`, `step`, `default` |
| `overrides.rapid` | `steps`, `default` |
| `simSpeeds` | speed list; 0 = Max |
| `maxSourceBytes` | file size limit (200000) |

The engine reads the rest: `tools`, `workOffsets`, `limits`, `start`, `home`, `rapidMmMin`, `dryRunMmMin`, `mCodes`, and so on. `config.js` refuses to start without `rapidMmMin`, `limits`, `tools`, `workOffsets`, `samples`.

### 7.2 `config/ui.json`

`widgets.items` (ids, menu labels, environments and defaults), `mountedTools` (tool names in the tool table), `askAboutCutPart`, `stlName`.

### 7.3 localStorage

| Key | Content | Owner |
|---|---|---|
| `lathe-gcode-program` | Editor text (autosave on each change) | `program-files.js` |
| `lathe-gcode` | User's tool and offset changes only | `executor.js` |
| `lathe-stl-name` | Last STL name | `files.js` |
| `lathe-widgets-on`, `lathe-widget-positions`, `lathe-widget-sizes`, `lathe-widgets-locked`, `lathe-widgets-pinned` | Widget choices and places | `widgets.js` |

Every access is in `try`/`catch`. The app works when storage is blocked.

At start the editor loads the autosave, else the first sample.

---

## 8. Dependencies and coupling points

### 8.1 Module graph

```
index.html ─▶ js/main.js ─▶ sim/executor.js ─▶ gcode/interpreter.js
        │            │              ├▶ scene/toolpath.js
        │            │              └▶ ui/panels.js   (engine imports UI)
        │            └▶ ui/cut-part.js, ui/sheet.js, ui/sidebar.js,
        │               ui/widgets.js, ui/milling.js
        └▶ ui/gcode-tab.js ─▶ sim/executor.js, state.js, scene/fit.js, ui/toast.js
              ├▶ ui/gcode-editor.js ─▶ ui/gcode-words.js
              ├▶ ui/gcode-view.js
              ├▶ ui/gcode-settings.js ─▶ config.js
              ├▶ ui/gcode-widgets.js ─▶ ui/widgets.js, project/program-files.js
              └▶ project/program-files.js ─▶ config.js
```

No module imports a `gcode-*.js` UI file except other `gcode-*.js` files.

### 8.2 What breaks if you remove or rename things

| Coupling | Where | What breaks |
|---|---|---|
| `#gc-strip` must exist | `widgets.js` `updateWidgets()` calls `getBoundingClientRect()` on it | The frame loop throws on every frame |
| `#gc-start`, `#gc-hold`, `#gc-reset`, `#gc-single`, `#gc-ostop`, `#gc-dry` | `gcode-widgets.js` clicks them | Widgets do nothing, or throw |
| `body.gc-full` | `widgets.js`, `gcode.css` | Widgets cover the full drawer |
| `body.gc-runview` | `gcode.css`, `gcode-tab.js` | Strip never shows |
| `body.gc-busy` | `gcode.css` | Tool picker stays usable during a run |
| `#cut-part-dialog` `.open` | **executor** `substep()` | Program keeps cutting while the dialog asks |
| `#toast-title`, `#toast-msg` | **executor** reads alarm text from the DOM | Crash alarms lose their text, or throw |
| `ui/panels.js` `setPower`, `setGear`, `setRpm`, `setCarvingMode`, `selectTool`, `squareCompound`, `mountBlank` | **executor** | The engine cannot run without this UI module |
| `lathe-gcode-program` autosave | `files.js` `programName()` | STL names no longer follow the program |
| `window.latheSim.executor` | `files.js` | Same |
| `window.latheGcode = {exec, editor, check, big}` | test handle | Browser test scripts fail |
| `#btn-drawer` click | `runView()` | Run view cannot hide the drawer |
| `#sheet-handle-area`, `.tab-btn` | `gcode-tab.js` listeners | Full height logic fails |
| `#sheet-handle-area`, `#bottom-sheet`, `#side-bar` | `widgets.js`, CSS | Widget placement fails |
| Loader `FILES` list in `index.html` | `tests/loader.test.mjs` compares it with the folders | Test fails when you add or delete a file |
| `.tab-bar { grid-template-columns: repeat(5, 1fr) }` | `gcode.css` | The tab bar changes if you drop this file |
| `.card`, `.card-title`, `.btn`, `.hint`, `.row`, `.slider-group` | `styles.css` | New markup must style itself |

### 8.3 Input locks

- `lock.busy` (`js/sim/machine-control.js`) is set by the executor during a run. Manual actions call `lock.blocked()` and get the toast "Locked while a program runs…". This covers chuck, material, stock, rest, jog, sliders, tools, tailstock, live cutter and project load.
- The lock is in the engine. A new UI keeps it for free.
- The UI adds its own locks: editor `readOnly`, `.gc-lockable` disabled, keypad `.off`, tool picker blocked.

### 8.4 Keyboard rules

- `js/input/keyboard.js`: **Space** toggles E-stop everywhere except text fields. Arrows and WASD jog, but not from inputs, selects, textareas, or with a dialog open. Ctrl+Z / Ctrl+Y act on the **workpiece** history.
- `gcode-tab.js` stops `keydown` from leaving `input`, `textarea` and `select` inside `#tab-gcode`, so typing cannot jog or trip the E-stop. Space is let through unless the focus takes typed text, so it trips the E-stop from override sliders and selects.
- A focused button does not click with Space; Space trips the E-stop instead. Enter clicks the button.
- There are no shortcuts for Cycle Start, Feed Hold or Reset.

---

## 9. Accessibility and touch sizes

### 9.1 What works

- Canvases, textarea, selects, sliders and keypad keys have `aria-label`s.
- Toggle buttons use `aria-pressed`.
- `#gc-strip-state` has `role="status"`; `#info-toast` too; `#collision-toast` has `role="alert"`.
- State is written as text, not only shown by colour.
- The dialog is a real `<dialog>` with a label.

### 9.2 What is missing

- `#gc-alarm` is a clickable `div`: no role, no focus, no live region. Keyboard users cannot use it.
- `#gc-state` in the drawer is not a live region.
- `#gc-preview` and `#gc-check` are pointer only.
- The view switcher has no `tablist` roles.
- Small text: training note and state 10 px, strip note 9 px, field labels 10 px.
- The strip truncates long lines with an ellipsis.

### 9.3 Measured touch sizes (px). The target is 44×44

| Control | 360×640 | 412×915 | 1280×800 |
|---|---|---|---|
| Drawer tabs | 63×44 | 74×44 | 69×44 |
| Sheet handle | 360×25 | 412×25 | 388×25 |
| View buttons | 63×40 | 74×40 | 87×40 |
| Start, Hold, Reset, Run view | 80×40 | 93×40 | 87×40 |
| Toolbar buttons | 47–81×40 | same | same |
| Keypad letters and digits | **31×34** | **36×34** | 34×34 |
| Keypad bottom row | 54×34 | 62×34 | 58×34 |
| Editor line | 334×**20** | 386×**20** | 362×**20** |
| Strip "Editor" | 57×**40** | 57×**40** | — |
| E-stop | 46×44 | 46×44 | 54×44 |
| Widget button face (desktop measure) | — | — | 52×44 in a 66×66 box |

Almost every control in the G-code tab is under 44 px high.

---

## 10. Current problems (seen on screenshots)

**Fit and scrolling**

1. The toolbar is a grid of 5 columns, two rows. All nine controls show at 360 px, but the second row takes about 45 px from the editor.
2. At 360×640 the chrome above the editor takes about 300 px. The editor shows 6 lines. It shows fewer with the alarm box or find bar (4 with find).
3. In "Smaller" mode the editor shows about 4 lines and the keypad is below the screen.
4. The Tools view is 3724 px tall: about 10 phone screens, with no jump or collapse.
5. The Run sub-view scrolls at 360×640. "To go", time and Run to the cursor line are out of sight.

**Duplicates**

6. Cycle Start, Feed Hold, Reset, Single Block and feed override exist twice (drawer and widgets). On the desktop both show at once.
7. Position appears in the top bar, the Run sub-view and a widget. The current block appears in the editor, the Run sub-view, a widget and the strip.
8. The strip shows "Feed hold · Feed hold.", "Finished · Program finished.".
9. "Tools" means three things: a drawer tab, the side button (tool picker) and the G-code sub-view.
10. "Run" (a view) sits above "Cycle Start" (the action) and "Run view" (another screen).
11. Two sets of Undo and Redo: the editor's, and the floating `#btn-undo` for the workpiece.

**Overlap and layout**

12. In "Smaller" mode widgets cover much of the machine. At 360×640 the PiP frame overlaps the Menu button by 48×5 px.
13. The Block readout widget cuts long lines ("2  O0001 (FACE AND").
14. In Check view a far-off tool dot or `Show all moves` shrinks the part.

**Behaviour**

15. With the parting dialog open, the state still reads "Running".
16. Tool table inputs stay enabled during a run. A change is refused, but the field keeps the typed value.
17. Cycle Start, Hold and Reset are never disabled, so the screen does not show what is possible.
18. With compile errors, Cycle Start gives no new feedback.
19. The check view and 3D view use different colours for thread and rapid.
20. When the text is dirty, `cycleStart()` calls `exec.load()` itself and skips the preview redraw that `check()` does.

---

## 11. PROPOSAL: redesign brief

*Everything from here on is a proposal. None of it is built.*

### 11.1 Goals

1. One place for each control and each readout.
2. All touch targets at least 44×44 px.
3. No hidden controls behind sideways scrolling.
4. At least 10 editor lines at 360×640.
5. The machine stays visible while a program runs.
6. Buttons show what is possible in the current state.

### 11.2 Must keep

- The safety line, visible on every G-code screen: **"Training simulator. Verify programs on your machine."** Never claim a program is safe.
- E-stop visible and reachable at all times. Space trips it outside text entry.
- Editor read only while busy. Manual controls stay locked (`lock.busy`).
- "Press Reset first" after an alarm or E-stop.
- A thread pass finishes before feed hold.
- The program pauses while the parting dialog is open. Escape does not skip the question.
- Autosave, samples with a fresh blank, `.nc` open and save, renumber, find.
- Check while typing (500 ms), but only while G-code is in use.
- Alarm with code, line, message and fix, and a jump to the line.
- Single block, optional stop, block skip, dry run, run to line, three overrides, simulation speed.
- Tool table, work offsets, set Z zero, restore defaults. Saved data stays readable (`lathe-gcode`, `lathe-gcode-program`).
- The app works when storage is blocked.

### 11.3 Layout: two modes

Use two modes, **Write** and **Run**. A third screen, **Setup**, holds tools and offsets.

**Phone 360×640, Write**

```
┌──────────────────────────────────┐
│ readouts                   [STOP]│
│ [Write] [Run] [Setup]   ● Ready  │ 44
│ [Sample ▾]        [Check] [⋯]    │ 44   ⋯ = New, Open, Save, Renumber, Find, Keyboard
│ ┌──────────────────────────────┐ │
│ │ editor, 10+ lines            │ │ ≥200
│ └──────────────────────────────┘ │
│ ⚠ Error 010 · line 6  (1 line, tap for the fix)
│ keypad, 7 per row, 44 px, pages [ABC] [123]
│ [↶][↷]            [▶ Start]      │ 48
│ Training simulator. Verify…      │
└──────────────────────────────────┘
```

The keypad needs 4 rows of 44 px (176 px). On screens under 700 px high, hide the drawer tabs while the editor has focus.

**Phone, Run**

```
┌──────────────────────────────────┐
│ readouts                   [STOP]│
│                                  │
│           3D machine             │
│                                  │
│ X 37.000  Z −12.400   T0101      │
│ S 800  F 0.20 mm/rev   0:42/1:29 │
│  10 G00 X44.0 Z0.0               │
│ ▶11 G01 X-1.6 F0.12              │
│  12 G00 Z2.0                     │
│ [Reset]  [  Hold  ]  [  Start  ] │ 56
│ [Single][Feed 100%][More ▴][Edit]│ 44
│ Training simulator. Verify…      │
└──────────────────────────────────┘
```

"More" opens a sheet with optional stop, block skip, dry run, spindle and rapid override, speed, and run to line.

**Desktop**

```
┌───────────────────────────────────────────────┬──────────────────────┐
│ readouts                               [STOP] │ [Write][Run][Setup]  │
│                                               │ file row, all visible│
│               3D machine                      │ editor (full height) │
│                                               │ alarm / warning      │
│  [2D path, can be shown or hidden]            │ position, block info │
│                                               │ [Reset][Hold][Start] │
│                                               │ Training simulator…  │
└───────────────────────────────────────────────┴──────────────────────┘
```

No keypad by default on the desktop. No program widgets while the panel is open.

**Setup**

```
│ [Offsets] [Tools]                │
│ T01 RH Turning   Ø—  R0.8     ▸  │  one row per station, 44 px
│ T02 RH Turning   Ø—  R0.4     ▸  │  tap: edit sheet for one station
│ …                                │
```

The tool list must include live tools, so stations 9–13, 16 and 17 show their names.

### 11.4 Control rules by state (proposal)

| Control | idle | ready | running | hold | stopped | alarm | done |
|---|---|---|---|---|---|---|---|
| Start | off | on | off | on ("Continue") | off | off | on |
| Hold | off | off | on | off | off | off | off |
| Reset | off | on | on | on | on (primary) | on (primary) | on |
| Edit, load | on | on | off | off | on | on | on |

A disabled button shows why, in text near it. After an edit, the state returns to `ready` and Start turns on.

### 11.5 Naming (proposal)

"Write", "Run", "Setup". Use "Tools" only for the tool picker. Show one word per state, and add the message only when it says more.

---

## 12. PROPOSAL: stable interface

Put one module between the UI and the executor, for example `js/program/controller.js`. It has no DOM code. The drawer, the strip and the widgets all use it. No part of the UI clicks another part by id.

```js
// PROPOSAL
export const program = {
  snapshot(),            // {...exec.status(), text, dirty, checked, alarms, warnings,
                         //  blocks, path, cursor, waitingForDialog,
                         //  can: {start, hold, reset, edit, setup}}
  subscribe(fn),         // fn(snapshot) -> unsubscribe
  setText(text),         // autosaves, checks after 500 ms
  setCursor(line),
  check({freshBlank}),
  loadSample(id), newProgram(), openFile(file), saveFile(), renumber(),
  start(), runToCursor(), hold(), reset(),
  setOption(name, on), setOverride(name, percent), setSpeed(mult),
  getSettings(), setSettings(partial), setZeroHere(), restoreDefaults(),
  setActive(on)          // checking is allowed only while active
};
```

Rules:

1. Commands return `{ok: true}` or `{ok: false, reason: 'Press Reset first'}`. The UI shows the reason.
2. `snapshot().can` is the only source for enabled states.
3. The view owns layout: modes, drawer height, run view. The controller knows none of it.
4. The editor component keeps its own API: `text`, `cursor`, `replace`, `goto`, `find`, `undo`, `redo`, `keyboard`, `lock`, `setMarks`, `pad`.
5. Engine fixes that make the UI free to change:
   - Replace the `#cut-part-dialog` check with a flag, for example `exec.setPaused(true)`.
   - Pass collision title and text through `events.halted(info)`, not `#toast-title` and `#toast-msg`.
   - Move the `panels.js` calls behind a small machine-control interface.
   - Give `files.js` the program name from the controller.
6. `widgets.js` asks a callback for the height of the bottom strip, instead of reading `#gc-strip`.

---

## 13. PROPOSAL: migration plan

Each step ships on its own and keeps the app working.

1. **Fix first.** List live tools in the tool table. Let Space trip the E-stop from sliders and selects. Show "Waiting for your answer" during the parting dialog.
2. **Write browser tests** for today's behaviour (section 14). They must pass before any layout change.
3. **Add the controller.** Move logic from `gcode-tab.js` into it. Keep the markup and ids.
4. **Rewire the widgets** to the controller. Remove the `.click()` calls.
5. **Remove the engine's DOM reads** (section 12, rule 5).
6. **Build the new views** in new files, for example `js/ui/program/write.js`, `run.js`, `setup.js`, with their own CSS. Put them behind a setting such as `ui.json` `gcodeUi: "new"`.
7. **Update** the loader `FILES` list in `index.html`, the widget items in `ui.json`, and `README.md`.
8. **Compare** both UIs on 360×640, 412×915 and desktop, on Chrome and Firefox.
9. **Switch** the default. Delete the old files and CSS. Raise `config/version.json` for the release.

---

## 14. PROPOSAL: acceptance tests

Run each at 360×640, 412×915 and 1280×800 unless it says otherwise.

**Layout**

1. Every visible control is at least 44×44 px. Editor lines are exempt.
2. No control is off screen or covered. No horizontal scrolling.
3. Write mode shows at least 10 editor lines at 360×640.
4. The safety line is visible in Write, Run and Setup.
5. No command appears twice on one screen.

**Behaviour**

6. Choosing each sample mounts a new blank and gives no alarm.
7. Each sample runs to `done` at Max speed. The parting ones open the dialog.
8. Typing `G99999` shows an alarm with the right line within 1 s. Tapping it moves the cursor there.
9. While `running` and `hold`, the text cannot change, and load actions are off.
10. Feed Hold then Start continues from the same place.
11. Single block holds after each block. Run to line holds before that line.
12. E-stop gives `stopped`. Start stays off until E-stop release and Reset.
13. `G00` into stock gives alarm 911 with its hint.
14. The parting dialog freezes position and time. Escape does nothing. The name defaults to the program title.
15. Space trips the E-stop with focus on any button, slider or select. It types a space in the editor.
16. Stations 1–18 each show a tool name.
17. A saved program and saved tool settings from the old UI load unchanged.
18. With localStorage blocked, a sample still loads and runs.
19. A `(STOCK …)` comment does not change the blank while another tab is in use.
20. Existing tests in `tests/` still pass, including `loader.test.mjs`.
