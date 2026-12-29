# 3D Benchtop Mini-Lathe Simulator — Visual & Programmatic Audit

Your prototype already has a strong foundation: a clean single-file Three.js architecture, mobile-friendly bottom-sheet UI, real-time 250-slice lathe mesh deformation, an instanced particle system, and a dual-viewport Top-Down Precision PiP. Below is a full programmatic and visual breakdown of existing bugs, missing machining physics, and concrete upgrades to make the simulator far more realistic, versatile, and functional.

---

## 1. Critical Programmatic Bugs & Math Fixes

Before adding new features, fixing these six underlying issues will immediately improve visual accuracy and mechanical reliability:

### 1.1 Workpiece Mesh Has Inverted Triangle Winding (Inside-Out Rendering)
* **Where:** `buildWorkpieceMesh()` (Side quads and Left/Right end caps).
* **The Bug:** In `syncWorkpieceGeometry()`, `pos` places vertices along $+X$ with $y = r \cos(\theta)$ and $z = r \sin(\theta)$. With `indices.push(a, b, d, b, c, d)`, the cross product $(b - a) \times (d - a)$ points **inward** toward the spindle centerline. The left and right end-cap triangles also wind inward. Because `MeshStandardMaterial` uses `FrontSide` culling by default, you are currently viewing the **far inner wall** of the workpiece through an invisible front surface, which breaks shading, shadows, and depth perception.
* **Fix:** Reverse the winding order for the side quads to `(a, d, b, b, d, c)` and swap the last two indices on both end caps.

### 1.2 Shared Vertices on End Caps Cause Muddy Shading
* **Where:** `buildWorkpieceMesh()` & `syncWorkpieceGeometry()`.
* **The Bug:** The end caps reuse the outer ring vertices of the cylindrical body, so `geom.computeVertexNormals()` averages the flat cap normals with the cylindrical side normals. Sharp machined shoulders (like parting cuts or steps) also blur because smooth normals average across $90^\circ$ corners.
* **Fix:** Allocate dedicated vertices for the left and right caps with planar UV coordinates (so end-grain or face-turned swirl patterns render cleanly). For sharp shoulders along the profile, either compute custom analytical/crease-angle normals or split normals when adjacent slice slopes exceed a threshold (e.g., $> 45^\circ$).

### 1.3 Fast Movement Skips Material ("Tool Teleportation")
* **Where:** `applyCutting()` inside `updateMachineTransforms()`.
* **The Bug:** Cutting is evaluated only at the tool's current frame position (`toolX`). Dragging the carriage slider quickly or swiping rapidly in Manual Carving mode jumps over intermediate slices, leaving uncut ridges instead of a smooth cut.
* **Fix:** Store `prevToolX` and `prevToolZ` each frame and interpolate along the swept segment between `(prevToolX, prevToolZ)` and `(toolX, toolZ)` using sub-steps spaced no wider than one slice width ($\Delta x \le \frac{L}{\text{SLICES}}$).

### 1.4 Collision Detection Gaps & Blind Spots
* **Where:** `checkMountedCollisions()` and slider event listeners.
* **The Bugs:**
  1. **Tailstock / Quill Blind Spot:** `checkMountedCollisions()` is never called when adjusting `rngTsX` or `rngQuill`. You can drive the tailstock and live center straight through the workpiece and toolpost.
  2. **3-Jaw Chuck Overhang Mismatch:** The 3-jaw chuck jaws sit at world $X = -14 + 4.8 \pm 0.9 = [-10.1, -8.3]\text{ cm}$, protruding $1.2\text{ cm}$ past `CHUCK_FACE_X` ($-9.5\text{ cm}$). Currently, the jaws clip into the stock and the collision check (`toolX < CHUCK_FACE_X + 0.35`) allows the tool to pass straight through spinning jaws.
  3. **Unreachable Headstock Collision:** `carriageX` has `min="0"`, meaning `toolX` is always $\ge -9.5$, so `if (toolX < -10.2)` can never trigger—even though the $7.2\text{ cm}$ saddle extends $3.6\text{ cm}$ to the left of `toolX`.
  4. **Spindle Coast-Down Contact:** If you turn off power while the tool is touching the stock, no warning occurs when RPM drops below safe cutting speed during engagement.
* **Fix:** Run unified AABB/cylindrical collision checks every frame (not just on `input` events), dynamically offset stock start position when using the 3-jaw chuck (or clamp jaw depth accurately), and account for full saddle/toolpost bounding boxes.

### 1.5 Handwheel & Leadscrew Rotation Axis Wobble
* **Where:** `updateMachineTransforms()` (`bedLeadscrew`, `crossLeadscrew`, `crossWheel`).
* **The Bug:** These cylinders are pre-rotated in Euler `XYZ` space (`Math.PI / 2`), and then animated by mutating `rotation.x`, `rotation.y`, or `rotation.z`. In Three.js's default Euler order, mutating those axes causes the parts to wobble/tilt off-axis rather than spin cleanly around their shafts.
* **Fix:** Bake the orientation directly into the geometry (`geo.rotateZ(Math.PI / 2)` or `geo.rotateX(Math.PI / 2)`) during setup, then spin the mesh cleanly around its aligned world axis (`rotation.x` for bed leadscrew, `rotation.z` for cross-slide screw and handwheel).

### 1.6 Inverted Lathe Axis Convention (X vs. Z)
* **Where:** Controls tab, HUD readouts, and `state`.
* **The Bug:** Real manual and CNC lathes define **Z** as the **longitudinal axis** (along the bed/spindle) and **X** as the **cross-slide/radial axis**. Your UI currently labels longitudinal as `X` and radial as `Z` to mirror Three.js world axes.
* **Fix:** Keep Three.js world coordinates internally if preferred, but map the user-facing DRO and Controls to industry-standard lathe coordinates: **Z (Longitudinal)** and **X (Cross-Slide, with Diameter $\varnothing$ / Radius toggle and Zero-Set buttons)**.

---

## 2. Visual & Graphical Realism Upgrades

### 2.1 Add a PBR Environment Map (Instant Visual Leap)
* **Current Issue:** Your steel, brass, carbide, and metal stock materials use high `metalness` ($0.82$ to $0.92$), yet `scene.environment` is unset. Without an environment map, PBR metals look flat and dull grey.
* **Upgrade:** Import `RoomEnvironment` from `three/addons/environments/RoomEnvironment.js` and generate a PMREM cubemap with `THREE.PMREMGenerator`. Set `scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture`. Every steel rail, chuck jaw, and turned aluminum/brass surface will immediately reflect realistic workshop highlights.

### 2.2 Authentic Machine Details & Missing Hardware
* **Manual Woodturning Tool Rest (Banjo):** Currently, in Manual Carving mode, the handheld chisel floats in mid-air. Add a sliding **banjo and cast-iron tool rest bar** that automatically replaces (or locks alongside) the cross-slide in Manual mode, acting as the physical fulcrum pivot for the chisel!
* **Flip-Down Polycarbonate Chuck Guard:** Mini-lathes feature a clear hinged safety shield over the chuck/faceplate with a safety interlock switch (optional toggle).
* **Headstock Control Panel & Tachometer:** Add a physical die-cast front faceplate on the headstock with an illuminated digital RPM display (canvas texture), green/red pushbuttons, speed potentiometer knob, and high/low gear range lever.
* **Carriage Apron Handwheel & Compound Rest Protractor:** Add a longitudinal carriage handwheel with a folding handle on the apron, graduated micrometer collars on all handwheels, and an adjustable **compound rest swivel angle** ($-45^\circ$ to $+45^\circ$) for cutting tapers and $60^\circ$ threads.
* **Flexible Coolant Nozzle:** Add a segmented blue/orange Loc-Line coolant hose mounted to the carriage that sprays mist/flood coolant when machining metals.

### 2.3 Procedural 3D Stock Shading & Surface Finish
* **3D Wood Growth Rings:** Currently, wood uses a 2D cylinder-wrapped texture, so turning deeper into the blank doesn't reveal inner cathedral grain patterns. Use a custom `onBeforeCompile` fragment shader (or 3D noise lookup using local `(x, y, z)`) so cutting deeper reveals realistic concentric growth rings and authentic end-grain.
* **Machined Metal Feed Marks & Roughness:** Track the feed rate / tool nose radius per slice (`sliceRoughness[i]`) and pass it via vertex attributes to simulate realistic **surface finish ($R_a$)**—roughing passes leave dull matte grooves, carbide finishing passes leave mirror-like bands, and sandpaper polishes wood/metal to a glossy sheen.

### 2.4 Realistic Swarf, Chips & Chip-Tray Accumulation
* **Current Issue:** `particleMesh` swaps a single shared material between wood and sparks, meaning switching materials alters mid-air particles, and metal turning produces only sparks (which rarely occur on a properly run metal lathe).
* **Upgrade:** Separate chip pools by material behavior:
  * **Wood:** Curly ribbons/shavings + fine sawdust cloud when sanding.
  * **Aluminum / Mild Steel:** Helical silver/blue-tinted curling chips ("bird's nests" or broken C-chips depending on chipbreaker).
  * **Brass / Cast Iron:** Fine granular golden/grey spray chips.
  * **Sparks & Heat Glow:** Trigger orange sparks and localized red heat glow on the tool tip only when surface speed ($V_c$) or depth of cut (DOC) exceeds safe limits for steel/titanium.
* **Chip Tray Accumulation:** Allow fallen chips to rest briefly on the recessed chip pan ($y = 2.4\text{ cm}$) before fading, rather than disappearing at $y = 0.1$.

---

## 3. Expanded Stock & Material Library

Replace the binary `Wood` / `Metal` toggle with a rich **Material Library** where each material drives visual shaders, hardness, cutting resistance, chip geometry, sound signature, and optimal surface speed ($V_c$):

| Category | Material Options | Optimal Surface Speed ($V_c$) | Visual & Cutting Behavior |
| :--- | :--- | :--- | :--- |
| **Hardwoods** | Hard Maple, Black Walnut, White Oak, Cherry, African Ebony | $300\text{--}600\text{ m/min}$ | Distinct grain density, color tone, and tear-out sensitivity if RPM is too low. |
| **Softwoods / Specialty** | Pine, Cedar, Stabilized Burl, Resin-Wood Hybrid | $250\text{--}500\text{ m/min}$ | Hybrid blanks show translucent colored epoxy pockets mixed with burl wood. |
| **Non-Ferrous Metals** | 6061 Aluminum, C360 Free-Machining Brass, C110 Copper | $90\text{--}250\text{ m/min}$ | High sheen; brass throws crisp gold micro-chips; aluminum requires moderate DOC to avoid galling. |
| **Ferrous & Exotic Metals** | 1018 Mild Steel, 304 Stainless Steel, 12L14 Steel, Grade 5 Titanium | $25\text{--}90\text{ m/min}$ | High cutting force; over-speeding causes blue heat-tinted chips, tool chatter, and sparks. |
| **Plastics & Polymers** | Delrin (Acetal), Cast Acrylic, Nylon, HDPE | $100\text{--}200\text{ m/min}$ | Long continuous ribbon strings; acrylic turns frosted when cut and clears when sanded/polished. |

### Starting Stock Blank Shapes
Real lathe work rarely begins with a perfectly round bar:
* **Round Bar** (standard cylinder).
* **Square Turning Blank** (ideal for woodturning—lets users experience "turning to round" with rhythmic interrupted cuts).
* **Hexagonal Bar Stock** (classic for machining brass/steel bolts, nuts, and fittings).
* **Hollow Pipe / Tube** (pre-bored inner diameter for sleeves, rings, and bushings).
* **Live-Edge Log** (irregular organic outer bark profile).

*(Programmatic Note: Square/hex blanks can be simulated cleanly by storing a `radialProfile` per slice alongside an initial `blankShape` mask—until `profileRadii[i]` drops below the inscribed circle radius, each vertex radius is clamped to $\min(r_{\text{cut}}, r_{\text{polygon}}(\theta))$!)*

---

## 4. Expanded Tooling & Workholding Options

### 4.1 Mounted Lathe Tools (Quick-Change Tool Post)
Add a **Quick-Change Tool Post (QCTP)** with a 4-way turret or swappable holders and realistic tip geometry:
1. **RH / LH Turning Tools (CNMG / CCMT Carbide & Ground HSS):** Dedicated right-hand (cuts right-to-left) and left-hand (cuts left-to-right) geometries with distinct lead angles.
2. **Facing Tool:** Engineered for squaring off the end of the stock to reduce total workpiece length cleanly.
3. **Parting & Grooving Blade:** Allow full cutoff down to $r = 0$, detaching the right-hand finished part so it drops into a parts catcher!
4. **Internal Boring Bar:** Enters from the right end into a drilled hole to enlarge internal diameters, cut internal grooves, or hollow out bowls/cups.
5. **Form Tools (Radius / Round-Nose / Bullnose):** For smooth fillets, concave coves, and ball-end handles.
6. **External & Internal $60^\circ$ Threading Tools:** Paired with spindle-synchronized leadscrew feeding.
7. **Scissor / Bump Knurling Tool:** Stamps realistic diamond or straight knurl grip textures (via procedural normal/bump map update) onto cylindrical diameters without removing bulk material.
8. **Tailstock Tooling Swap:** Allow swapping the tailstock **Live Center** for a **Jacobs Drill Chuck** equipped with **Center Drills**, **Twist Drills** ($3\text{ mm}$ to $16\text{ mm}$), or a **Forstner Bit** (for wood) so users can drill axial holes using the quill handwheel!

### 4.2 Manual Woodturning Chisels (Expanded)
* Keep Skew Chisel, Spindle Gouge, Bowl Gouge, and Sandpaper (add selectable grits: **80 / 180 / 400 / 1200 + Wax Polish**).
* Add **Roughing Gouge** (wide U-profile for fast stock rounding), **Spindle Detail Gouge** (fine beads/coves), **Round-Nose Scraper**, **Diamond Parting Tool**, and **Texturing / Spiraling Wheel**.
* Visualize the exact cross-sectional blade shape for every chisel in both 3D and the 2D PiP.

### 4.3 Workholding Options
* **Faceplate** (existing) + visible mounting screws.
* **3-Jaw Self-Centering Scroll Chuck** (existing, with corrected jaw kinematics and inner/outer step jaws).
* **4-Jaw Independent Chuck** (for square stock and off-center eccentric turning).
* **ER32 Collet Chuck** (high-precision slim profile for small-diameter metal rods).
* **Spur Drive Center** (4-prong woodturning drive for spindle turning between centers).
* **Steady Rest / Follow Rest** (optional bed-mounted 3-roller support for long, thin shafts to prevent chatter/deflection).

---

## 5. Functional & Physics Realism Features

### 5.1 Dual-Profile Workpiece Mesh (Outer + Inner Radius)
* **Why:** Right now `profileRadii` is a 1D array of outer radii, making drilling, boring, hollowing bowls, and tube stock impossible.
* **How:** Add a parallel `innerRadii = new Float32Array(SLICES)` (defaulting to `0`). When the tailstock drill or boring bar enters from the right end, `innerRadii[i]` increases up to `profileRadii[i] - wallThickness`. Generate an inner bore wall and annular right-end ring mesh connecting `innerRadii` and `profileRadii`.

### 5.2 True Parting-Off & Facing Mechanics
* **Facing:** When a tool cuts the rightmost slice (`i = SLICES - 1`) past the centerline, trim the active `stockLen` cleanly so users can bring stock to exact length.
* **Cutoff:** When any slice reaches `profileRadii[i] <= 0.05` (or `<= innerRadii[i]`), sever the workpiece! Spawn the detached right-hand piece as a falling physics object (spinning and tumbling onto the bed/catcher) while keeping the left stub mounted in the chuck.

### 5.3 Realistic Cutting Physics (SFM, Load, Chatter & Motor Stall)
* Compute real surface cutting speed:
  $$V_c = \frac{\pi \cdot D_{\text{mm}} \cdot \text{RPM}}{1000} \quad (\text{m/min})$$
* Compute instantaneous Material Removal Rate (MRR) and cutting torque load:
  * **Motor Load Gauge:** Display spindle load ($0\text{--}100\%$) in the top HUD. Excessive DOC or feeding too fast in hard steel bogs down the RPM and trips an overload stall if pushed past $100\%$.
  * **Chatter Vibration:** Long unsupported overhangs (when tailstock live center is retracted far from stock end) or excessive RPM on large diameters induce slight harmonic vibration, leaving wavy chatter marks on the surface and vibrating the sound pitch.

### 5.4 Power Feed, Auto-Passes & Threading Half-Nut
* **Power Feed:** Add a toggleable **Longitudinal Auto-Feed** (`Left` / `Stop` / `Right`) with selectable feed rates ($0.05$ to $0.40\text{ mm/rev}$) and configurable **Auto-Stop X/Z Limits**. This makes smooth cylindrical turning effortless on both mobile and desktop.
* **Threading Mode:** Lock the carriage leadscrew to spindle rotation at standard metric/imperial pitches ($0.5, 1.0, 1.5, 2.0\text{ mm}$) and apply a helical groove normal/displacement map for real screw threads.

### 5.5 Procedural Web Audio Engine
Use the Web Audio API (zero external asset dependencies) to synthesize:
* **Motor & Belt Hum:** Multi-oscillator hum + filtered pink noise whose fundamental frequency and harmonic richness scale smoothly with `currentRPM`.
* **Material-Specific Cutting Sound:** Bandpass-filtered noise bursts modulated by `lastDOC` and material hardness (crisp scraping for wood, high metallic shear hiss for steel, rhythmic tapping when turning square stock to round).
* **Chatter Squeal & Collision Clank:** High-Q resonant feedback when overloaded, plus a sharp metallic impact transient on collisions.

### 5.6 Workflow, Undo/Redo, Blueprint Mode & Export
* **Undo / Redo Stack:** Snapshot `profileRadii` (only `1 KB` per 250-slice snapshot!) before each continuous cutting stroke so users can undo slips effortlessly.
* **Blueprint / Project Challenge Mode:** Overlay a translucent cyan target silhouette in both 3D and the Top-Down PiP (e.g., *Chess Pawn*, *Stepped Motor Shaft*, *Brass Nozzle*, *Goblet*, *Pulley Sheave*) and score dimensional accuracy within $\pm 0.2\text{ mm}$.
* **3D Export (STL / OBJ) & Save/Load:** Allow users to download their finished turned workpiece as a watertight `.stl` file for 3D printing or CAD!

---

## 6. UI, Controls & Performance Polish

1. **Dynamic PiP Tool Silhouette & Auto-Framing:** Draw the actual shape and scaled millimeter width of the active tool (`parting`, `vtool`, `carbide`, `boring bar`, `chisel`) in `pip-hud`. Dynamically center `pipCam`'s `focusZ` so the tool tip never clips off the bottom of the PiP on large $15\text{ cm}$ stock.
2. **Digital Caliper / Micrometer Inspection Tool:** Let users tap any point along the workpiece (in 3D or PiP) to measure exact local diameter ($\varnothing$), wall thickness, and distance from the right face or chuck face.
3. **Desktop Keyboard & Interactive Handwheels:** Add keyboard bindings (`Arrow Keys` / `WASD` for carriage/cross-slide jog, `Shift` for $0.05\text{ mm}$ micro-step, `Space` for E-Stop) and allow dragging directly on the 3D handwheels or virtual dual-thumbwheel dials on mobile.
4. **Particle & Geometry Performance:**
   * Track `activeParticleCount` in `updateParticles()` so the GPU `instanceMatrix` upload is skipped completely when no particles are flying.
   * Debounce `rngDia` and `rngLen` visual feedback by rendering a translucent wireframe ghost preview of the new blank dimensions before the user taps **Reset Stock Blank**.

---

## 7. Prioritized Implementation Roadmap

If you want to upgrade this iteratively without overwhelming the single-file codebase, here is the recommended build order:

* **Phase 1 — Core Fixes & Visual Leap (Highest ROI):**
  1. Fix inverted workpiece triangle winding + separate end-cap vertices/normals.
  2. Add `RoomEnvironment` PBR reflections.
  3. Implement swept-path cutting interpolation (`prevToolX/Z` $\rightarrow$ `toolX/Z`).
  4. Fix tailstock/3-jaw collisions, leadscrew/handwheel spin axes, and standard Z/X lathe axis labeling + DRO Zero-Set.
* **Phase 2 — Materials, Blank Shapes & Expanded Tooling:**
  1. Add the multi-material library (Maple, Walnut, Aluminum, Brass, Steel, Acrylic) with 3D procedural grain/sheen and square/hex starting blanks.
  2. Add Power Feed (`mm/rev`), Auto-Stop, Undo/Redo, and real Parting-Off detachment.
  3. Expand mounted tools (RH/LH turning, facing, round-nose, knurling) and add the manual turning banjo/tool rest.
* **Phase 3 — Hollowing, Drilling, Audio & Export:**
  1. Upgrade workpiece mesh to dual-profile (`outerRadii` + `innerRadii`) with tailstock drill chuck and internal boring bar.
  2. Add SFM/load physics, chatter, motor stall, and Web Audio sound synthesis.
  3. Add Blueprint Challenge mode and `.STL` export.