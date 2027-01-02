// Part designer: the 3D view the user taps. See design-common.js for the format.
//
//   createView(container, { onSelect(selection), onInsert(sectionIndex, 'before'|'after'),
//                           onDim(key 'len'|'r1'|'r2'),
//                           onDrag(sectionIndex, 'start'|'end', {len, r}, done),
//                           onEdge(sectionIndex, 'start'|'end') })
//     -> { show(design, selection, { mode }), resetView(), dispose() }
// selection = null | { kind: 'section'|'bore'|'feature', index }
// opts.dims: draw the selection's dimension lines; opts.focus: the field whose line is highlighted.
// labels: { free, chuck } end tags.
// reveal: true turns Cutaway on (an end hole is inside); when it turns false again, the user's own setting returns.
// mode 'select' (default): + markers add a section before/after the selected one.
// mode 'edit': a handle at each end of the selected section instead. Dragging it along the axis sets len,
//   dragging it radially sets that end's size (0.5 mm steps of diameter). onDrag reports the whole pair {len, r}
//   (the one not dragged is unchanged) with done=false while dragging and done=true at release; the caller
//   applies it and calls show again. The view never edits the design. A tap near an end ring of any section
//   calls onEdge. The selected section's size labels (length, Start, End diameter) are tappable: onDim(key).
// The design's radii may get smaller towards the chuck (balls, necks): nothing here assumes they grow.
import * as THREE from 'three';
import { shapeAt, geometry as spans, profilePoints, lengthOf, dimLines, spanOf, isFace, faceReach } from './design-common.js';

const FOV = 30;
const BASE_ANGLES = 48;
const GEAR_ANGLES = 120;           // teeth need more angle samples; only a gear pays for them
const TAP_PX = 8;                  // moved further than this, it is an orbit, not a tap
const REACH = 28;                  // px: how near a tap must be to a handle or an end ring
const STEP = 0.5;                  // mm: edit drags snap to this
const ZOOM = [0.3, 6];
const EPS = 1e-6;
const COLOUR = { body: 0xc9a46a, bore: 0x9c7a52, thread: 0x4fc3b8, knurl: 0x9aa7b4, picked: 0xff5c8a };
const BACKGROUND = 0x1b212c;

const clamp = THREE.MathUtils.clamp;
const fmt = (v) => String(+v.toFixed(2));
const cm = (mm) => mm / 10;        // the scene is in cm, as the other tools

const CSS = `
.dv-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none;
-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
.dv-ui{position:absolute;inset:0;overflow:hidden;pointer-events:none;font:600 14px/1.2 system-ui,sans-serif}
.dv-ui [hidden]{display:none!important}
.dv-tools{position:absolute;top:8px;left:8px;display:flex;gap:6px;pointer-events:none}
.dv-ui button{pointer-events:auto;min-height:44px;min-width:44px;margin:0;font:inherit;color:#f4f6fa;
background:rgba(20,24,32,.85);border:1px solid #5b6577;border-radius:10px;padding:0 12px;cursor:pointer;
-webkit-tap-highlight-color:transparent}
.dv-ui button[aria-pressed="true"]{background:#2f6fd6;border-color:#9bc0ff}
.dv-ui .dv-add{position:absolute;width:52px;height:52px;min-width:0;min-height:0;padding:0;margin:0;border-radius:50%;
border:2px solid #fff;background:#2f6fd6;color:#fff;font-size:30px;line-height:1;transform:translate(-50%,-50%);
box-shadow:0 2px 8px rgba(0,0,0,.5)}
.dv-lines{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:#cbd5e1;stroke-width:1.5}
.dv-lines .on{stroke:#ffd166;stroke-width:3.5}
.dv-ui .dv-dim.on{border-color:#ffd166;color:#ffd166}
.dv-label{position:absolute;transform:translate(-50%,0);padding:2px 6px;border-radius:6px;background:rgba(20,24,32,.75);
color:#dfe5ef;font-size:14px;white-space:nowrap;pointer-events:none}
.dv-ui .dv-dim{position:absolute;min-width:0;min-height:34px;padding:0 8px;font-size:14px;background:rgba(20,24,32,.82);
transform:translate(-50%,-50%);white-space:nowrap}
.dv-handle{position:absolute;width:30px;height:30px;border-radius:50%;box-sizing:border-box;border:3px solid #ffd166;
background:rgba(47,111,214,.85);transform:translate(-50%,-50%);pointer-events:none;box-shadow:0 2px 6px rgba(0,0,0,.5)}
.dv-note{margin:1rem;font:14px system-ui,sans-serif}`;

let styled = false;
function addStyle() {
  if (styled) return;
  styled = true;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
}

// Distance range (mm from the free end) a feature covers, as shapeAt reads it.
const span = (f) => (isFace(f) ? [f.at, f.at + f.depth] : spanOf(f));

// Surface of the design: outer and inner walls and both end rings, sampled at every edge and at most every
// total/160 mm. Gears get more angles. Each vertex keeps its z, its wall and its base colour (threads are a band).
function sample(design) {
  const total = lengthOf(design.sections);
  const feats = design.features ?? [];
  // Face work: 96 has the hex and square corners on it; a slot's edges fall anywhere, so it takes more
  const M = feats.some((f) => f.type === 'screwSlot') ? 360 : feats.some((f) => f.type === 'gear') ? GEAR_ANGLES : feats.some(isFace) ? 96 : BASE_ANGLES;
  const cuts = [0, total];
  for (const g of [...spans(design.sections), ...spans(design.bore ?? [])]) cuts.push(g.s0, g.s1);
  for (const f of feats) cuts.push(...span(f));
  for (const f of feats) if (isFace(f)) cuts.push(f.at + f.depth + 0.01);   // its floor is a step
  for (let z = 0; z < total; z += Math.max(total / 160, 0.5)) cuts.push(z);
  const zs = [...new Set(cuts.filter((z) => z >= 0 && z <= total).map((z) => +z.toFixed(4)))].sort((a, b) => a - b);
  const rows = zs.length;
  const per = M + 1;
  const half = rows * per;                       // vertices per wall; the inner wall follows the outer
  const pos = new Float32Array(half * 2 * 3);
  const colour = new Float32Array(half * 2 * 3);
  const zOf = new Float32Array(half * 2);
  const inOf = new Uint8Array(half * 2);
  const body = new THREE.Color(COLOUR.body);
  const bore = new THREE.Color(COLOUR.bore);
  const thread = new THREE.Color(COLOUR.thread);
  const inThread = (z, wall) => feats.some((f) => f.type === 'thread' && (f.side === 'in') === wall
    && z >= f.at - EPS && z <= f.at + f.len + EPS);
  const knurl = new THREE.Color(COLOUR.knurl);
  const inKnurl = (z) => feats.some((f) => f.type === 'knurl' && z >= f.at - EPS && z <= f.at + f.len + EPS);
  const cache = {};
  for (let i = 0; i < rows; i++) {
    const z = zs[i];
    for (let j = 0; j <= M; j++) {
      const th = (2 * Math.PI * j) / M;
      const r = shapeAt(design, z, th, cache);
      for (let w = 0; w < 2; w++) {
        const k = w * half + i * per + j;
        const rad = cm(w ? r.inner : r.outer);
        pos.set([z / 10, rad * Math.cos(th), rad * Math.sin(th)], k * 3);
        zOf[k] = z;
        inOf[k] = w;
        const c = inThread(z, !!w) ? thread : !w && inKnurl(z) ? knurl : w ? bore : body;
        colour.set([c.r, c.g, c.b], k * 3);
      }
    }
  }
  const idx = [];
  for (let w = 0; w < 2; w++) {
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < M; j++) {
        const a = w * half + i * per + j;
        const c = a + per;
        idx.push(a, c, a + 1, a + 1, c, c + 1);
      }
    }
  }
  for (const i of [0, rows - 1]) {               // end rings: from the outer wall to the inner one
    for (let j = 0; j < M; j++) {
      const o = i * per + j;
      const n = half + i * per + j;
      idx.push(o, o + 1, n, o + 1, n + 1, n);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const colAttr = new THREE.BufferAttribute(colour, 3);
  geo.setAttribute('color', colAttr);
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const maxR = Math.max(...profilePoints({ sections: design.sections }).map((p) => p.r));
  return { geo, base: colour, colAttr, zOf, inOf, total, maxR };
}

// The z range and wall (0 outer, 1 inner) a selection covers, for the highlight.
function selectionSpan(design, sel) {
  if (!sel) return null;
  if (sel.kind === 'feature') {
    const f = design.features?.[sel.index];
    if (!f) return null;
    const [lo, hi] = span(f);
    if (f.type === 'holeCircle') return null;        // its own meshes show the pick
    if (isFace(f)) return { lo, hi, wall: 1 };
    return { lo, hi, wall: f.side === 'in' ? 1 : 0 };
  }
  const g = spans(sel.kind === 'bore' ? design.bore ?? [] : design.sections)[sel.index];
  return g ? { lo: g.s0, hi: g.s1, wall: sel.kind === 'bore' ? 1 : 0 } : null;
}

// What a tapped point is: a feature covering its z, else the bore if the point is on the bore wall, else a section.
function classify(design, z, r, theta) {
  const feature = (design.features ?? []).findIndex((f) => {
    const [a, b] = span(f);
    return z >= a - EPS && z <= b + EPS && (!isFace(f) || r <= faceReach(f) + 0.3);
  });
  if (feature >= 0) return { kind: 'feature', index: feature };
  const bi = spans(design.bore ?? []).findIndex((g) => z >= g.s0 - EPS && z <= g.s1 + EPS);
  if (bi >= 0) {
    const { outer, inner } = shapeAt(design, z, theta);
    if (inner > 0 && Math.abs(r - inner) < Math.abs(r - outer)) return { kind: 'bore', index: bi };
  }
  const secs = spans(design.sections);
  let si = secs.findIndex((g) => z <= g.s1 + EPS);
  if (si < 0) si = secs.length - 1;
  return { kind: 'section', index: si };
}

/** The 3D view inside `container` (give it a height). One WebGL context: call dispose() when the dialog closes. */
export function createView(container, {
  onSelect = () => {}, onInsert = () => {}, onDim = () => {}, onDrag = () => {}, onEdge = () => {},
  labels = { free: 'Open end', chuck: 'Held end (chuck)' }
} = {}) {
  addStyle();
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch (err) {
    console.warn('No 3D view', err);
    const note = document.createElement('p');
    note.className = 'dv-note';
    note.textContent = 'The 3D view needs WebGL, which this device does not give.';
    container.append(note);
    return { show() {}, resetView() {}, dispose() { note.remove(); } };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.localClippingEnabled = true;
  const canvas = renderer.domElement;
  canvas.className = 'dv-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '3D view of the part. Tap a section, bore or feature to select it.');

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUND);
  const light = new THREE.DirectionalLight('#ffffff', 1.6);
  scene.add(new THREE.HemisphereLight('#dbeafe', '#30343c', 1.1), light);
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1000);
  const target = new THREE.Vector3();
  const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);   // cutaway removes z > 0, the side facing the camera
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const PICK = new THREE.Color(COLOUR.picked);
  const pickRGB = [PICK.r, PICK.g, PICK.b];

  // Controls and markers, all inside the container
  const ui = document.createElement('div');
  ui.className = 'dv-ui';
  const tools = document.createElement('div');
  tools.className = 'dv-tools';
  const button = (text) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    return b;
  };
  const resetBtn = button('Reset view');
  const cutBtn = button('Cutaway');
  cutBtn.setAttribute('aria-pressed', 'false');
  tools.append(resetBtn, cutBtn);
  const marker = (side, label) => {
    const b = button('+');
    b.className = 'dv-add';
    b.hidden = true;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => {
      if (selection?.kind === 'section') onInsert(selection.index, side);
    });
    return b;
  };
  const before = marker('before', 'Add a section before the selected one (open end side)');
  const after = marker('after', 'Add a section after the selected one (held end side)');
  const label = (text) => {
    const l = document.createElement('div');
    l.className = 'dv-label';
    l.textContent = text;
    return l;
  };
  const freeLabel = label(labels.free);
  const chuckLabel = label(labels.chuck);
  // The selected section's sizes: tappable, so the caller can ask for a number to type in
  const dim = (k) => {
    const b = button('');
    b.className = 'dv-dim';
    b.hidden = true;
    b.addEventListener('click', () => onDim(k));
    return b;
  };
  const dims = { len: dim('len'), r1: dim('r1'), r2: dim('r2') };
  const handleEl = {};
  for (const end of ['start', 'end']) {
    handleEl[end] = document.createElement('div');
    handleEl[end].className = 'dv-handle';
    handleEl[end].hidden = true;
    handleEl[end].setAttribute('aria-hidden', 'true');
  }
  const SVG = 'http://www.w3.org/2000/svg';
  const lines = document.createElementNS(SVG, 'svg');
  lines.setAttribute('class', 'dv-lines');
  lines.setAttribute('aria-hidden', 'true');
  ui.append(lines, tools, before, after, freeLabel, chuckLabel, dims.len, dims.r1, dims.r2, handleEl.start, handleEl.end);
  container.append(canvas, ui);

  let part = null;                 // {mesh, geo, base, colAttr, zOf, inOf, total, maxR}
  let design = null;
  let key = '';
  let selection = null;
  let mode = 'select';             // 'select' | 'edit'
  let showDims = false, focus = null;
  let drag = null;                 // an edit drag in progress: see onDown
  let cut = false;
  let revealed = false, cutBefore = false;
  let facing = false, yawBefore = 0;
  let pending = false;             // a new design waits for the next frame
  let yaw = 0.3, pitch = 0.3, zoom = 1;
  let dirty = false, frame = 0, disposed = false;
  let size = { w: 0, h: 0 };
  const pts = new Map();           // pointer id -> {x, y, sx, sy, moved}
  let multi = false, spread0 = 0, zoom0 = 1;

  const invalidate = () => {
    dirty = true;
    if (!frame && !disposed) frame = requestAnimationFrame(tick);
  };
  function tick() {
    frame = 0;
    if (disposed) return;
    if (pending) {
      pending = false;
      rebuild();
    }
    if (dirty) {
      dirty = false;
      draw();
    }
  }

  // The holes of a hole circle are gaps the two walls cannot show: a dark disc on the face, and the bore behind it
  function holeMeshes() {
    const group = new THREE.Group();
    (design.features ?? []).forEach((f, i) => {
      if (f.type !== 'holeCircle') return;
      const material = new THREE.MeshStandardMaterial({ color: 0x241c12, roughness: 0.8, side: THREE.DoubleSide, clippingPlanes: cut ? [cutPlane] : null });
      const r = cm(f.holeR), depth = cm(f.depth), point = r * 0.6;
      const side = [new THREE.Vector2(r, 0), new THREE.Vector2(r, depth), new THREE.Vector2(0, depth + point)];
      for (let k = 0; k < f.count; k++) {
        const a = (2 * Math.PI * k) / f.count;
        const tube = new THREE.Mesh(new THREE.LatheGeometry(side, 24).rotateZ(-Math.PI / 2), material);
        const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 24).rotateY(-Math.PI / 2), material);
        for (const mesh of [tube, disc]) {
          mesh.position.set(mesh === disc ? -0.003 : 0, cm(f.circleR) * Math.cos(a), cm(f.circleR) * Math.sin(a));
          mesh.userData.index = i;
          group.add(mesh);
        }
      }
    });
    return group;
  }

  function clearPart() {
    if (!part) return;
    scene.remove(part.mesh, part.holes);
    part.holes.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    part.geo.dispose();
    part.mesh.material.dispose();
    part = null;
  }

  function rebuild() {
    clearPart();
    if (!design?.sections?.length || lengthOf(design.sections) <= 0) return invalidate();
    part = sample(design);
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.55, side: THREE.DoubleSide, clippingPlanes: cut ? [cutPlane] : null,
      flatShading: design.features?.some(isFace) ?? false          // smoothed, a hex corner looks round
    });
    part.mesh = new THREE.Mesh(part.geo, material);
    part.holes = holeMeshes();
    scene.add(part.mesh, part.holes);
    target.set(part.total / 20, 0, 0);
    paint();
    invalidate();
  }

  // Colours the highlighted range; a colour rewrite only, no new geometry
  function paint() {
    if (!part) return;
    const hl = selectionSpan(design, selection);
    const arr = part.colAttr.array;
    const n = part.zOf.length;
    for (let k = 0; k < n; k++) {
      const on = hl && part.inOf[k] === hl.wall && part.zOf[k] >= hl.lo - EPS && part.zOf[k] <= hl.hi + EPS;
      for (let c = 0; c < 3; c++) arr[k * 3 + c] = on ? pickRGB[c] : part.base[k * 3 + c];
    }
    part.colAttr.needsUpdate = true;
    for (const o of part.holes.children) o.material.color.set(selection?.kind === 'feature' && selection.index === o.userData.index ? COLOUR.picked : 0x241c12);
  }

  function choose(sel) {
    selection = sel;
    paint();
    invalidate();
    onSelect(sel);
  }

  /** The design (and the selection) to show. A changed design is rebuilt once, on the next frame. */
  function show(next, sel = null, opts = {}) {
    if (disposed) return;
    const k = next ? JSON.stringify(next) : '';
    if (k !== key) {
      key = k;
      design = next ?? null;
      pending = true;
    }
    selection = sel ?? null;
    mode = opts.mode === 'edit' ? 'edit' : 'select';
    showDims = !!opts.dims;
    focus = opts.focus ?? null;
    if (!!opts.reveal !== revealed) {               // only on a change, so the button still works while the card is open
      revealed = !!opts.reveal;
      if (revealed) cutBefore = cut;
      setCut(revealed || cutBefore);
    }
    if (!!opts.face !== facing) {                   // turn to the open end for face work, and back
      facing = !!opts.face;
      if (facing) { yawBefore = yaw; yaw = -0.9; } else yaw = yawBefore;
    }
    if (!pending) paint();
    invalidate();
  }

  function resetView() {
    yaw = 0.3;
    pitch = 0.3;
    zoom = 1;
    invalidate();
  }

  // Screen position (CSS px, from the container's top left) of a scene point (cm)
  function project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return { x: ((v.x + 1) / 2) * container.clientWidth, y: ((1 - v.y) / 2) * container.clientHeight };
  }

  // The end ring of section index at one end: the centre's x (cm), the radius (cm) and the model radius (mm)
  function ringOf(index, end) {
    const g = spans(design.sections)[index];
    const sec = design.sections[index];
    const start = end === 'start';
    const mm = start ? sec.r1 : sec.r2;
    return { zc: (start ? g.s0 : g.s1) / 10, r: mm / 10, mm, len: sec.len, start };
  }

  // The handle of the selected section's end: on the top silhouette of its ring, 90 degrees round from the
  // camera. (A point facing the camera would put the axis and the radius on one screen line: no drag could
  // split them.) Returns its screen position and the screen steps per cm outward along the axis and across
  // the radius.
  function handleAt(index, end) {
    const { zc, r, mm, len } = ringOf(index, end);
    const off = camera.position.clone().sub(target);
    const base = Math.atan2(off.z, off.y);
    const top = (th) => project(zc, r * Math.cos(th), r * Math.sin(th));
    const th = top(base + Math.PI / 2).y <= top(base - Math.PI / 2).y ? base + Math.PI / 2 : base - Math.PI / 2;
    const uy = Math.cos(th), uz = Math.sin(th);
    const outward = end === 'start' ? -1 : 1;                 // along the axis: the start end's outside is the free end
    const p = project(zc, r * uy, r * uz);
    const pa = project(zc + outward * 0.1, r * uy, r * uz);
    const pr = project(zc, (r + 0.1) * uy, (r + 0.1) * uz);
    const sA = { x: (pa.x - p.x) / 0.1, y: (pa.y - p.y) / 0.1 };
    const sR = { x: (pr.x - p.x) / 0.1, y: (pr.y - p.y) / 0.1 };
    return { index, end, x: p.x, y: p.y, sA, sR, len0: len, r0: mm };
  }

  function handleHit(x, y) {
    if (mode !== 'edit' || !part || selection?.kind !== 'section' || !design.sections[selection.index]) return null;
    let best = null;
    for (const end of ['start', 'end']) {
      const h = handleAt(selection.index, end);
      const dd = Math.hypot(h.x - x, h.y - y);
      if (dd <= REACH && (!best || dd < best.dd)) best = { ...h, dd };
    }
    return best;
  }

  // The nearest end ring (any section) a tap is within reach of, sampled at 24 points
  function ringHit(x, y) {
    if (!part) return null;
    let best = null;
    design.sections.forEach((_, index) => {
      for (const end of ['start', 'end']) {
        const { zc, r } = ringOf(index, end);
        for (let i = 0; i < 24; i++) {
          const t = (2 * Math.PI * i) / 24;
          const p = project(zc, r * Math.cos(t), r * Math.sin(t));
          const dd = Math.hypot(p.x - x, p.y - y);
          if (dd <= REACH && (!best || dd < best.dd)) best = { index, end, dd };
        }
      }
    });
    return best;
  }

  // Length (mm) and radius (mm) after a drag: a and b are the cm moved outward (away from the section) along
  // the axis and radially. Outward at either end makes the section longer or wider.
  const snap = (v) => Math.max(STEP, Math.round(v / STEP) * STEP);
  function dragValues(dr, a, b) {
    return {
      len: dr.lock === 'len' ? snap(dr.len0 + a * 10) : dr.len0,
      r: dr.lock === 'r' ? snap(2 * dr.r0 + 2 * b * 10) / 2 : dr.r0          // snapped as a diameter
    };
  }

  // Splits a screen move (px) into cm along the axis (a) and across the radius (b) at the handle
  function splitMove(dr, dx, dy) {
    const det = dr.sA.x * dr.sR.y - dr.sR.x * dr.sA.y;
    if (Math.abs(det) < 1e-9) return { a: 0, b: 0 };
    return {
      a: (dx * dr.sR.y - dr.sR.x * dy) / det,
      b: (dr.sA.x * dy - dr.sA.y * dx) / det
    };
  }

  function pickAt(x, y) {
    if (!part) return null;
    const r = canvas.getBoundingClientRect();
    ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObject(part.mesh, false).find((h) => !cut || h.point.z <= EPS);
    if (!hit) return null;
    const { x: wx, y: wy, z: wz } = hit.point;
    return classify(design, Math.max(0, wx * 10), Math.hypot(wy, wz) * 10, Math.atan2(wz, wy));
  }

  // Drawn over the part in the x-y plane; a length line sits a few px above, a diameter line a few px inside its end
  function drawLines() {
    const at = (p) => project(p.z / 10, p.r / 10, 0);
    const list = showDims && part ? dimLines(design, selection) : [];
    lines.replaceChildren(...list.map((d) => {
      const a = at(d.from), b = at(d.to);
      if (d.from.r === d.to.r) { a.y -= 10; b.y -= 10; }
      else if (d.toward !== undefined) {
        const dx = Math.sign(project(d.toward / 10, 0, 0).x - project(d.from.z / 10, 0, 0).x) * 5;
        a.x += dx; b.x += dx;
      }
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const tx = (-(b.y - a.y) / len) * 6, ty = ((b.x - a.x) / len) * 6;   // the end ticks
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', `M${a.x} ${a.y}L${b.x} ${b.y}M${a.x - tx} ${a.y - ty}l${2 * tx} ${2 * ty}M${b.x - tx} ${b.y - ty}l${2 * tx} ${2 * ty}`);
      path.dataset.key = d.key;
      path.classList.toggle('on', d.key === focus);
      return path;
    }).sort((p, q) => p.classList.length - q.classList.length));   // the highlighted one on top
    for (const [k, b] of Object.entries(dims)) b.classList.toggle('on', showDims && k === focus);
  }

  function placeOverlay(w, h) {
    drawLines();
    const sec = selection?.kind === 'section' ? design?.sections?.[selection.index] : null;
    const g = sec ? spans(design.sections)[selection.index] : null;
    const edit = mode === 'edit' && !!g;
    const hideAll = () => {
      for (const el of [before, after, freeLabel, chuckLabel, dims.len, dims.r1, dims.r2, handleEl.start, handleEl.end]) {
        el.hidden = true;
      }
    };
    if (!part) return hideAll();
    const at = (x, y, z) => project(x, y, z);
    const place = (el, p) => {
      el.hidden = false;
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
    };
    // The end tags sit beyond the ends on the axis, clear of the sizes
    // side: the tag grows away from the part, so it stays off the end's diameter line
    const tag = (el, p, side) => {
      el.hidden = false;                              // shown first: a hidden tag has no width
      const half = el.offsetWidth / 2;
      place(el, { x: clamp(p.x + side * half, half + 4, w - half - 4), y: p.y });   // a long part runs to the edge of a phone
    };
    tag(freeLabel, at(-0.4, 0, 0), -1);
    tag(chuckLabel, at(part.total / 10 + 0.4, 0, 0), 1);
    // The selected section's length above it, its Start and End diameters below each end
    const GAP = 0.6;   // cm
    if (g) {
      place(dims.len, at((g.s0 + g.s1) / 20, Math.max(sec.r1, sec.r2) / 10 + GAP, 0));
      const p1 = at(g.s0 / 10, -sec.r1 / 10 - GAP, 0);
      const p2 = at(g.s1 / 10, -sec.r2 / 10 - GAP, 0);
      if (Math.abs(p1.x - p2.x) < 110 && Math.abs(p1.y - p2.y) < 40) p2.y = p1.y + 40;   // a short section: stagger them
      place(dims.r1, p1);
      place(dims.r2, p2);
      dims.len.textContent = `${fmt(sec.len)} mm`;
      dims.r1.textContent = `Start Ø ${fmt(2 * sec.r1)}`;
      dims.r2.textContent = `End Ø ${fmt(2 * sec.r2)}`;
    } else {
      dims.len.hidden = dims.r1.hidden = dims.r2.hidden = true;
    }
    for (const end of ['start', 'end']) {
      if (!edit) {
        handleEl[end].hidden = true;
        continue;
      }
      const hd = handleAt(selection.index, end);
      place(handleEl[end], hd);
    }
    if (g && !edit) {
      // Each marker sits beyond its end, pushed away from the section's middle, so the two stay apart on screen
      const b = at(g.s0 / 10, sec.r1 / 10, 0);
      const a = at(g.s1 / 10, sec.r2 / 10, 0);
      const m = at((g.s0 + g.s1) / 20, ((sec.r1 + sec.r2) / 2) / 10, 0);
      const push = (p) => {
        const dx = p.x - m.x;
        const dy = p.y - m.y;
        const len = Math.hypot(dx, dy) || 1;
        return { x: p.x + (dx / len) * 40, y: p.y + (dy / len) * 40 };
      };
      const inside = (p) => ({ x: clamp(p.x, 30, w - 30), y: clamp(p.y, 60, h - 30) });   // keep the big buttons on screen
      place(before, inside(push(b)));                           // the free-end side
      place(after, inside(push(a)));                            // the chuck side
    } else {
      before.hidden = true;
      after.hidden = true;
    }
  }

  function draw() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    tools.hidden = h < 200;   // a short view (Edit sheet open) is all part
    if (w < 2 || h < 2) return;
    if (w !== size.w || h !== size.h) {
      size = { w, h };
      renderer.setSize(w, h, false);
    }
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // Fit the part both ways: its length across the width (phones are narrow), its radius across the height
    const half = Math.tan((FOV / 2) * Math.PI / 180);
    const fitH = ((part?.maxR ?? 0) / 10) * 1.5 + 0.5;
    const fitW = (((part?.total ?? 0) / 20) * 1.15 + 0.5) / camera.aspect;
    const d = (Math.max(fitH, fitW) / half) / zoom;
    camera.position.set(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw))
      .multiplyScalar(d).add(target);
    camera.lookAt(target);
    light.position.copy(camera.position).sub(target);
    renderer.render(scene, camera);
    placeOverlay(w, h);
  }

  // Touch and mouse: one finger orbits, two fingers zoom, a tap under TAP_PX picks
  const spread = () => {
    const [a, b] = [...pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  // A drag that has moved reports its last values as done; a drag that did not move was a tap on a handle
  function endDrag(done) {
    const dr = drag;
    drag = null;
    if (dr?.moved) onDrag(dr.index, dr.end, dr.v, done);
    return dr;
  }
  function onDown(e) {
    const r = canvas.getBoundingClientRect();
    canvas.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false });
    if (pts.size > 1) {
      endDrag(true);
      multi = true;
      spread0 = spread();
      zoom0 = zoom;
      return;
    }
    const h = handleHit(e.clientX - r.left, e.clientY - r.top);
    if (h) drag = { ...h, id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, lock: null, v: null };
  }
  function onMove(e) {
    const p = pts.get(e.pointerId);
    if (!p) return;
    if (drag && drag.id === e.pointerId && pts.size === 1) {
      const dx = e.clientX - drag.x0;
      const dy = e.clientY - drag.y0;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < TAP_PX) return;
        drag.moved = true;
      }
      const { a, b } = splitMove(drag, dx, dy);
      if (!drag.lock) drag.lock = Math.abs(a) * Math.hypot(drag.sA.x, drag.sA.y) >= Math.abs(b) * Math.hypot(drag.sR.x, drag.sR.y) ? 'len' : 'r';
      const v = dragValues(drag, a, b);
      const sent = drag.v;
      drag.v = v;
      if (!sent || sent.len !== v.len || sent.r !== v.r) onDrag(drag.index, drag.end, v, false);
      return;
    }
    if (pts.size > 1) {
      p.x = e.clientX;
      p.y = e.clientY;
      if (spread0 > 10) {
        zoom = clamp((zoom0 * spread()) / spread0, ZOOM[0], ZOOM[1]);
        invalidate();
      }
      return;
    }
    yaw -= (e.clientX - p.x) * 0.012;
    pitch = clamp(pitch + (e.clientY - p.y) * 0.012, -1.45, 1.45);
    p.x = e.clientX;
    p.y = e.clientY;
    if (Math.hypot(p.x - p.sx, p.y - p.sy) >= TAP_PX) p.moved = true;
    invalidate();
  }
  function onUp(e) {
    const p = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    if (drag && drag.id === e.pointerId) {
      const dr = endDrag(true);
      if (!dr.moved) onEdge(dr.index, dr.end);
      if (pts.size === 0) multi = false;
      return;
    }
    if (!p) return;
    const tap = pts.size === 0 && !multi && !p.moved;
    if (pts.size === 0) multi = false;
    if (!tap) return;
    const r = canvas.getBoundingClientRect();
    const hit = mode === 'edit' ? ringHit(e.clientX - r.left, e.clientY - r.top) : null;
    if (hit) onEdge(hit.index, hit.end);
    else choose(pickAt(e.clientX, e.clientY));
  }
  function onCancel(e) {
    pts.delete(e.pointerId);
    if (drag && drag.id === e.pointerId) endDrag(true);
    if (pts.size === 0) multi = false;
  }
  function onWheel(e) {
    e.preventDefault();
    zoom = clamp(zoom * Math.exp(-clamp(e.deltaY, -200, 200) * 0.002), ZOOM[0], ZOOM[1]);
    invalidate();
  }
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  resetBtn.addEventListener('click', resetView);
  cutBtn.addEventListener('click', () => setCut(!cut));
  function setCut(on) {
    cut = on;
    cutBtn.setAttribute('aria-pressed', String(cut));
    if (part) {
      part.mesh.material.clippingPlanes = cut ? [cutPlane] : null;
      part.mesh.material.needsUpdate = true;
      part.holes.traverse((o) => { if (o.material) { o.material.clippingPlanes = cut ? [cutPlane] : null; o.material.needsUpdate = true; } });
    }
    invalidate();
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(invalidate) : null;
  ro?.observe(container);
  window.addEventListener('resize', invalidate);

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    ro?.disconnect();
    window.removeEventListener('resize', invalidate);
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onCancel);
    canvas.removeEventListener('wheel', onWheel);
    clearPart();
    renderer.dispose();
    renderer.forceContextLoss();
    ui.remove();
    canvas.remove();
  }

  invalidate();
  return { show, resetView, dispose };
}
