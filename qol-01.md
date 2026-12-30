# Quality of life improvements, list 01

Looked at version 0.9, on screens of 360×640, 412×915, 1280×800 and two sideways phone sizes. The checks used a desktop test browser, not a real Android phone, so test touch items on the phone too.

Speed work was being done at the same time. It adds a Graphics setting (Auto, High, Fast). Items already covered by that setting are not listed.

**Value:** High, Med, Low. **Effort:** S (small, under a day), M (a few days), L (a week or more). These are rough guesses.

## Top 10

| # | ID | Improvement | Value | Effort |
|---|----|-------------|-------|--------|
| 1 | S01 | Keep the part and settings after a reload | High | M |
| 2 | U01 | Ask, or allow undo, before the part is thrown away | High | S |
| 3 | C01 | Stop widgets from covering the machine | High | M |
| 4 | X01 | Make STL files much smaller | High | M |
| 5 | G01 | Zoom in on the work while a program runs | High | M |
| 6 | H01 | Short first-run guide and a Help button | High | M |
| 7 | G02 | Speed control and progress bar in Run view | High | S |
| 8 | C02 | Sideways (landscape) phone layout | High | M |
| 9 | O01 | App icons and offline use | High | M |
| 10 | X02 | Show that the file was saved, and its size | Med | S |

## Suggested order, in small releases

| Release | Theme | Items |
|---------|-------|-------|
| 0.10 | Never lose work | U01, U02, S01, S02 |
| 0.11 | Better saving | X01, X02, X03, X05 |
| 0.12 | Clear screen on a phone | C01, C03, C04, V03 |
| 0.13 | Better program runs | G01, G02, G03, P01 |
| 0.14 | First run and words | H01, H02, A01, T01 |
| 0.15 | Install and offline | O01, O02, O03 |
| 0.16 | Landscape and touch size | C02, A02, A03 |
| Later | Bigger features | M01, M02, X04, K01, G04 |

## First run and help

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| H01 | First-run guide and Help | After the welcome screen there is no help in the app. A new user sees about 8 widgets and 12 buttons with no order. | 4 or 5 short tips on the first visit: start the spindle, move the tool, undo, save. Add a Help button to reopen them. | High | M |
| H02 | "Make your first part" lesson | Nothing leads a beginner from a blank bar to a finished part. | A step list that ticks itself as the user does each step. | Med | M |
| H03 | Skip the welcome screen | The welcome screen shows on every load. | After the first visit, start faster: one tap anywhere, or a "don't show again" choice. | Low | S |
| H04 | What is new | A new version number shows, but not what changed. | A short "What's new" note after an update. | Low | S |

## Controls and widgets

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| C01 | Widgets cover the machine | At 360×640, widgets cover most of the lathe at start. The cutting spot is often hidden. | Start with fewer widgets on small screens (Z, X, Power, Speed). Make them see-through while not in use. Add a one-tap "hide all". | High | M |
| C02 | Landscape layout | At 760×360, widgets or the menu fill the screen. The machine is barely visible. In G-code, hardly any editor line shows. | Put the menu on the side and widgets down the edges when the screen is wide and short. | High | M |
| C03 | Buttons overlap the top view | At 360 px with the menu pulled up, Menu, Widgets and Tools sit on top of the top-down view. | Move them, or shrink the top view while the menu is high. | Med | S |
| C04 | Messages cover controls | Messages sit over the menu tabs or the top view. The collision box at 360 px covers the top of the machine and view. | Give messages one fixed place that covers no button. | Low | S |
| C05 | Controls move between places | When a widget is on, the same control is gone from the menu (Power and Speed are missing from the Machine tab). This looks like a fault. | Show a small line in its place: "Power is a widget on screen", with a button to bring it back. | Med | S |
| C06 | Hidden widget page | At 360 px some widgets are on a second page behind a "1/2" button. | Fit the first page with the most used ones, and label the button "More". | Low | S |
| C07 | Holding a widget is hidden | Settings and moving need a long press. Only small text in the View tab and widget list says so. | Show a one-time tip, or a small cog in an "edit layout" mode. | Med | S |
| C08 | Jog step is hard to reach | The 0.1 / 0.05 step button is deep in the Controls tab. | Put the step choice on the dials or a widget, with 1 mm too for long moves. | Low | S |

## Tools

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| T01 | Tool preview framing | The 3D preview is zoomed so close that the tool head is cut off, and the name is written over it (seen with HSS Roughing 4 mm). | Fit the whole head in the box. Put the name above it. | Med | S |
| T02 | Say what a tool is for | Tool names alone do not tell a beginner which to pick. | One line in the preview: what it cuts, and which way to feed. | Med | S |
| T03 | Recent tools | Changing back and forth between two tools takes several taps each time. | A row of the last 3 tools at the top of the picker. | Med | S |
| T04 | Current tool on screen | The main screen does not show which tool is mounted. | A small label on the Tools button, such as "HSS 4". | Med | S |

## Stock and setup

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| K01 | Saved setups | Material, shape, size and holder must be set again for each job. | Save named setups, such as "Brass Ø28 × 60". | Med | M |
| K02 | Type exact sizes | Stock size is set only by sliders. Hitting an exact number by finger is hard. | Tap the number to type it, and offer common sizes. | Med | S |
| K03 | One unit | Stock and tailstock show cm ("8.0 cm"). Everything else shows mm. | Use mm everywhere. | Med | S |
| K04 | New blank is far away | "Reset Stock Blank" is below material, shape and two sliders. | Keep a "New blank" button visible at the bottom of the Machine tab. | Low | S |

## Cutting feedback

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| F01 | Speed and feed advice | The Machine tab shows a good RPM range. It is not visible while cutting. | Mark the good range on the speed lever. Turn it amber outside the range. | Med | S |
| F02 | Say why and what to do | The load bar shows words like CHATTER and SPARKS only. | Add a short fix: "Chatter: slow down or use tailstock support". | Med | S |
| F03 | Readout words | The top view footer reads "Ø80.0 W4.0 DOC 0.00", and "Ø0.0" when the tool is off the part. | Plain labels ("Cut depth"). Show a dash when off the part. | Low | S |
| F04 | Cut or look | In handheld mode, a drag near the work cuts and a drag away turns the camera. It is easy to cut by mistake. | A "Cut / Look" switch. | Med | S |

## Undo and safety of work

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| U01 | Protect the part | Reset Stock Blank wipes the part and the undo list at once. Picking a G-code sample or loading a project also replaces the part without asking. | Ask first if the part has been cut. Or make all three undoable. | High | S |
| U02 | Protect the program | Picking a sample or opening a file replaces your program. Only the editor's Undo can bring it back, and not after a reload. | Keep a copy of the old program and offer "Get back my program". | High | S |
| U03 | Get a discarded piece back | "Discard" on a cut-off part cannot be taken back, and there is one tap between it and Save. | Keep the last few pieces in a "Parts" list until the app closes. | Med | M |
| U04 | Two kinds of Undo | The round arrows undo the part. The editor's Undo undoes text. They look the same in the G-code tab. | Label them "Undo cut" and "Undo typing". | Low | S |

## Measuring

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| M01 | Measure between two points | The caliper gives one spot: diameter and distance from each end. A shoulder length needs two taps and mental math. | Two markers, showing the length between them and the two diameters. | Med | M |
| M02 | Drawing of the part | There is no way to see all sizes at once. | A side outline with the main lengths and diameters, saveable as a picture. | Med | L |
| M03 | Snap to edges | Tapping exactly on a step or groove is hard by finger. | Snap to the nearest step, and add fine left and right arrows. | Med | S |
| M04 | Caliper button | The "⌀?" icon does not clearly say "measure". | A caliper picture or the word "Measure". | Low | S |

## Camera

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| V01 | Follow the tool | On a phone the cut is very small, and the camera does not follow it. | A "Work view" that frames the part and tool, and follows them. | High | M |
| V02 | Quick view buttons | Iso, Front, Chuck and Reset are inside the View tab, so the menu must be open. | A small view button on the main screen, or double-tap to re-centre. | Med | S |
| V03 | Remember the view | The camera and top view size go back to default after a reload. | Save them. | Low | S |

## G-code

See `gcode-ui.md` sections 10 to 14 for the full editor redesign. It covers cramped space, duplicate buttons, small keys, naming and button states. It is listed here as one item (G05). The other items add to it.

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| G01 | Zoom to the work during a run | In Run view the whole lathe shows, and the cut is tiny. | Move the camera to the part on Cycle Start, with a button to turn this off. | High | M |
| G02 | Speed and progress in Run view | Simulation speed and time are only in the Run sub-view, behind the Editor button. The nut sample takes about 4 minutes at 1×. | Add a 1× / 5× / Max button and a progress bar with time left. | High | S |
| G03 | End of program screen | At the end the strip says "Finished" and nothing more. | A short card: time, parts made, "Save STL", "Run again". | Med | S |
| G04 | My programs | Only one program is kept. A new one replaces it. | A list of named programs on the phone. | Med | M |
| G05 | Editor redesign | At 360×640 only 6 lines show. Keys are 31×34 px. | Do the plan in `gcode-ui.md`. | High | L |
| G06 | File name on save | A saved program is named only by number, such as `O0007.nc`. | Use the title too: `O0007-hex-nut.nc`. | Low | S |
| G07 | Sample descriptions | Samples are picked from names only. | Show a picture, the material, run time and level for each. | Med | M |
| G08 | Fix it for me | An error names the line and a fix, but the alarm box only jumps to the line. | For simple cases, offer a button that makes the fix. | Low | M |

## Milling and gears

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| R01 | Easier to find | The helper is a closed line at the top of the Controls tab. | Link to it from the live tools in the tool picker. | Med | S |
| R02 | Live checklist | The 6 steps are fixed text. The user must scroll between steps and controls. | Tick off steps, show the current one on screen, and count "side 3 of 6". | Med | M |
| R03 | Do it for me | A 20-tooth gear means 20 cuts by hand. | A button that writes the G-code program for the chosen flat or gear. | Med | M |
| R04 | Check before starting | The entered bar size can differ from the mounted blank (the card can say Ø40 while other sizes are loaded). | Warn when they differ and offer to mount the right bar. | Low | S |

## Saving, export and sharing

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| X01 | Smaller STL | The cut-off hex nut STL is 50.8 MB for a part 13 mm long. A plain blank is 10 MB. This is slow to save, send and print-prepare. | Join flat and straight areas so they use few triangles. Offer Draft, Normal and Fine. | High | M |
| X02 | Saved message and size | After Save there is no message. A big file can freeze the screen with no sign. | Show "Saving…", then "Saved hex-nut.stl, 4 MB, in Downloads". | Med | S |
| X03 | Build the STL only when asked | The STL is made at the moment of part-off, even if you tap Discard. This can cause a pause. | Make it when Save is tapped. | Med | S |
| X04 | Threads in the STL | Threads and knurls are only painted on. A printed nut or bolt will not screw. | Add an option for real thread shape. Until then, say so in the save box. | Med | L |
| X05 | Say threads are missing | The save box does not warn about this (only the README does). | One line in the box when the part has a thread or knurl. | Med | S |
| X06 | Share a picture | There is no way to send a picture of the finished part. | A "Photo" button that saves or shares a clean image. | Med | M |
| X07 | Project holds everything | Save project keeps the part, not the program, tool table or setup of the screen. | Include the program and tool table. | Low | S |
| X08 | 3MF format | STL has no units or colour. | Also offer 3MF, which is smaller and keeps mm. | Low | M |

## Settings

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| S01 | Keep the part | A reload, or the browser closing the tab, loses the cut part. Tested: the blank came back whole. | Save the part on the phone as you work. Offer "Continue where you left off". | High | M |
| S02 | Keep settings | Sound, light, material, top view on or off and diameter/radius reading all reset on reload. Tested. | Save them. | Med | S |
| S03 | Full screen switch | The app goes full screen on start. There is no button to leave or return. | A full screen button in the View tab. | Low | S |
| S04 | One settings place | Sound and light are floating or top buttons, the rest is spread across View and widget menus. | Gather all settings in View, renamed "Settings". | Low | M |
| S05 | Reset everything | Only widget positions can be reset. | "Reset all settings", with a confirm step. | Low | S |

## Accessibility

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| A01 | Clear labels | "PiP", "LED", "⌀?" and "DOC" are not plain words. | "Top view", "Light", "Measure", "Cut depth". | Med | S |
| A02 | Bigger touch targets | Top view zoom buttons are 36×30 px and its size button 30×30 px. Many others are 40 px. | At least 44×44 px. | Med | S |
| A03 | Bigger small text | Readout labels and widget text are about 9 to 11 px. The app blocks pinch zoom. | A text size setting (Normal, Large). | Med | M |
| A04 | More than colour | PiP, LED and sound show on or off mostly by colour. | Add "On/Off" text or a changed icon. | Low | S |
| A05 | Longer messages | Short messages leave after 2.6 seconds. | Stay longer for long text, and keep a small history. | Low | S |
| A06 | Less motion | The welcome screen always spins, and collisions buzz the phone. | Follow the phone's "reduce motion" setting. Add a vibration switch. | Low | S |

## Offline and install

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| O01 | Proper install and offline | The app manifest has no icons, and nothing is stored for offline use. It needs the network each visit. | Add icons and offline storage of the app files. | High | M |
| O02 | Update notice | Once offline storage exists, users may stay on an old version. | Show "New version ready, tap to reload". | Med | S |
| O03 | Install button | Nothing tells the user the app can sit on the home screen. | A small "Add to home screen" button in Settings. | Low | S |

## Performance and errors

| ID | Title | Problem seen | Improvement | Value | Effort |
|----|-------|--------------|-------------|-------|--------|
| P01 | Keep the screen on | Nothing stops the phone screen from sleeping during a long program. | Keep the screen awake while a program runs. | Med | S |
| P02 | Rest when idle | The 3D view is redrawn all the time, even when nothing moves. This uses battery. | Draw less often when nothing changes. Check first what the current speed work already does. | Med | M |
| E01 | Graphics failure | If the phone drops the 3D graphics while the app is open, no message of ours appears. Not tested. | Show a message with a Reload button, after S01 keeps the part. | Low | S |
| E02 | Leaving by mistake | A swipe back or tab close leaves with no question. | Warn only if there is unsaved work. Not needed once S01 is done. | Low | S |
| E03 | Problem report | When something goes wrong after loading, there is nothing the user can send. | A "Copy details" button with version and browser name. | Low | S |

## Already there, so not listed

Undo and redo for cuts, a collision guard with Back Off, sound on/off, movable, lockable and resizable widgets, top view zoom, a ghost of the new blank, a target outline and score in challenges, project save and load, STL file naming, G-code autosave, live error checking, toolpath preview, single block and dry run, recommended spindle speed, and a loading screen with a retry button.
