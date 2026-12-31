// Part designer: the 3D view the user taps. See design-common.js for the format.
//
//   createView(container, { onSelect(selection), onInsert(sectionIndex, 'before'|'after') })
//     -> { show(design, selection), resetView(), dispose() }
// selection = null | { kind: 'section'|'bore'|'feature', index }
import * as THREE from 'three';
import { shapeAt, geometry as spans, profilePoints, lengthOf } from './design-common.js';

const FOV = 30;
const BASE_ANGLES = 48;
const GEAR_ANGLES = 120;           // teeth need more angle samples; only a gear pays for them
const TAP_PX = 8;                  // moved further than this, it is an orbit, not a tap
const ZOOM = [0.3, 6];
const EPS = 1e-6;
const COLOUR = { body: 0xc9a46a, bore: 0x9c7a52, thread: 0x4fc3b8, picked: 0xff5c8a };
const BACKGROUND = 0x1b212c;

const clamp = THREE.MathUtils.clamp;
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
.dv-label{position:absolute;transform:translate(-50%,0);padding:2px 6px;border-radius:6px;background:rgba(20,24,32,.75);
color:#dfe5ef;font-size:12px;white-space:nowrap;pointer-events:none}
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
const span = (f) => (f.type === 'crossHole' ? [f.at - f.dia / 2, f.at + f.dia / 2] : [f.at, f.at + (f.len ?? f.width ?? 0)]);

// Surface of the design: outer and inner walls and both end rings, sampled at every edge and at most every
// total/160 mm. Gears get more angles. Each vertex keeps its z, its wall and its base colour (threads are a band).
function sample(design) {
  const total = lengthOf(design.sections);
  const feats = design.features ?? [];
  const M = feats.some((f) => f.type === 'gear') ? GEAR_ANGLES : BASE_ANGLES;
  const cuts = [0, total];
  for (const g of [...spans(design.sections), ...spans(design.bore ?? [])]) cuts.push(g.s0, g.s1);
  for (const f of feats) cuts.push(...span(f));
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
        const c = inThread(z, !!w) ? thread : w ? bore : body;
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
  const maxR = Math.max(...profilePoints({ sections: design.sections }).map((p) => p.d)) / 2;
  return { geo, base: colour, colAttr, zOf, inOf, total, maxR };
}

// The z range and wall (0 outer, 1 inner) a selection covers, for the highlight.
function selectionSpan(design, sel) {
  if (!sel) return null;
  if (sel.kind === 'feature') {
    const f = design.features?.[sel.index];
    if (!f) return null;
    const [lo, hi] = span(f);
    return { lo, hi, wall: f.side === 'in' ? 1 : 0 };
  }
  const g = spans(sel.kind === 'bore' ? design.bore ?? [] : design.sections)[sel.index];
  return g ? { lo: g.s0, hi: g.s1, wall: sel.kind === 'bore' ? 1 : 0 } : null;
}

// What a tapped point is: a feature covering its z, else the bore if the point is on the bore wall, else a section.
function classify(design, z, r, theta) {
  const feature = (design.features ?? []).findIndex((f) => {
    const [a, b] = span(f);
    return z >= a - EPS && z <= b + EPS;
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
export function createView(container, { onSelect = () => {}, onInsert = () => {} } = {}) {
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
  const before = marker('before', 'Add a section before the selected one (free end side)');
  const after = marker('after', 'Add a section after the selected one (chuck side)');
  const label = (text) => {
    const l = document.createElement('div');
    l.className = 'dv-label';
    l.textContent = text;
    return l;
  };
  const freeLabel = label('Free end');
  const chuckLabel = label('Chuck');
  ui.append(tools, before, after, freeLabel, chuckLabel);
  container.append(canvas, ui);

  let part = null;                 // {mesh, geo, base, colAttr, zOf, inOf, total, maxR}
  let design = null;
  let key = '';
  let selection = null;
  let cut = false;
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

  function clearPart() {
    if (!part) return;
    scene.remove(part.mesh);
    part.geo.dispose();
    part.mesh.material.dispose();
    part = null;
  }

  function rebuild() {
    clearPart();
    if (!design?.sections?.length || lengthOf(design.sections) <= 0) return invalidate();
    part = sample(design);
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.55, side: THREE.DoubleSide, clippingPlanes: cut ? [cutPlane] : null
    });
    part.mesh = new THREE.Mesh(part.geo, material);
    scene.add(part.mesh);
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
  }

  function choose(sel) {
    selection = sel;
    paint();
    invalidate();
    onSelect(sel);
  }

  /** The design (and the selection) to show. A changed design is rebuilt once, on the next frame. */
  function show(next, sel = null) {
    if (disposed) return;
    const k = next ? JSON.stringify(next) : '';
    if (k !== key) {
      key = k;
      design = next ?? null;
      pending = true;
    }
    selection = sel ?? null;
    if (!pending) paint();
    invalidate();
  }

  function resetView() {
    yaw = 0.3;
    pitch = 0.3;
    zoom = 1;
    invalidate();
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
    return classify(design, wx * 10, Math.hypot(wy, wz) * 10, Math.atan2(wz, wy));
  }

  function placeOverlay(w, h) {
    const sec = selection?.kind === 'section' ? design?.sections?.[selection.index] : null;
    const g = sec ? spans(design.sections)[selection.index] : null;
    if (!part) {
      for (const el of [before, after, freeLabel, chuckLabel]) el.hidden = true;
      return;
    }
    const at = (x, y, z) => {
      const v = new THREE.Vector3(x, y, z).project(camera);
      return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
    };
    const place = (el, p) => {
      el.hidden = false;
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
    };
    const below = -(part.maxR / 10) - 0.8;
    place(freeLabel, at(0, below, 0));
    place(chuckLabel, at(part.total / 10, below, 0));
    if (g) {
      // Each marker sits beyond its end, pushed away from the section's middle, so the two stay apart on screen
      const b = at(g.s0 / 10, sec.d1 / 20, 0);
      const a = at(g.s1 / 10, sec.d2 / 20, 0);
      const m = at((g.s0 + g.s1) / 20, ((sec.d1 + sec.d2) / 4) / 10, 0);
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
  function onDown(e) {
    canvas.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false });
    if (pts.size > 1) {
      multi = true;
      spread0 = spread();
      zoom0 = zoom;
    }
  }
  function onMove(e) {
    const p = pts.get(e.pointerId);
    if (!p) return;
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
    if (!p) return;
    const tap = pts.size === 0 && !multi && !p.moved;
    if (pts.size === 0) multi = false;
    if (tap) choose(pickAt(e.clientX, e.clientY));
  }
  function onCancel(e) {
    pts.delete(e.pointerId);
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
  cutBtn.addEventListener('click', () => {
    cut = !cut;
    cutBtn.setAttribute('aria-pressed', String(cut));
    if (part) {
      part.mesh.material.clippingPlanes = cut ? [cutPlane] : null;
      part.mesh.material.needsUpdate = true;
    }
    invalidate();
  });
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
