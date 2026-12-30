// Zoom and pan of the picture-in-picture views: pinch, drag, wheel and buttons.
// A view is {k, u, v}: zoom factor, and pan as fractions of the frame, both measured
// from the tool, which therefore stays put when the zoom changes. Kept in localStorage.
import { state } from '../state.js';
import { pipFrame } from '../input/carve.js';
import { flushManualSweep } from '../sim/cutting.js';

const STORE = 'latheSim.pipZoom';
const MIN = 0.5;
const MAX = 8;
const STEP = 1.4;
const SLOP = 8;                                // px before a press counts as a drag
const HOLD_MS = 90;                            // a touch waits this long for a second finger before carving

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fresh = () => ({ k: 1, u: 0, v: 0 });

function load() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORE)); } catch { /* storage blocked */ }
  const read = (s) => (s && [s.k, s.u, s.v].every(Number.isFinite)
    ? { k: clamp(s.k, MIN, MAX), u: clamp(s.u, -MAX, MAX), v: clamp(s.v, -MAX, MAX) }
    : fresh());
  return { top: read(saved?.top), end: read(saved?.end) };
}
const views = load();

let timer = 0;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try { localStorage.setItem(STORE, JSON.stringify(views)); } catch { /* not kept after a reload */ }
  }, 250);
}

let kind = 'top';
const anchor = { x: 0, y: 0, w: 1, h: 1 };     // the tool in the unzoomed view, frame px

/**
 * Called by the renderer for the view being drawn, with the unzoomed place of the tool.
 * Returns {k, x, y}: an unzoomed point q is shown at k * q + (x, y).
 */
export function zoomView(name, qx, qy, w, h) {
  kind = name;
  Object.assign(anchor, { x: qx, y: qy, w, h });
  const { k, u, v } = views[name];
  return { k, x: qx + u * w - k * qx, y: qy + v * h - k * qy };
}

/** Scales by `factor` keeping the frame point (ax, ay) still, then pans by (dx, dy). */
function change(factor, ax, ay, dx = 0, dy = 0) {
  const view = views[kind];
  const { x, y, w, h } = anchor;
  const k = clamp(view.k * factor, MIN, MAX);
  const r = k / view.k;
  const px = ax - x - r * (ax - x - view.u * w) + dx;
  const py = ay - y - r * (ay - y - view.v * h) + dy;
  view.k = k;
  view.u = clamp(px / w, -k, k);
  view.v = clamp(py / h, -k, k);
  save();
}
/** Zoom for the buttons: the tool stays put, or the nearest edge if it is out of view. */
const zoomAtTool = (factor) => change(factor,
  clamp(anchor.x + views[kind].u * anchor.w, 0, anchor.w), clamp(anchor.y + views[kind].v * anchor.h, 0, anchor.h));

// ---- Buttons -------------------------------------------------------------------
const bar = document.createElement('div');
bar.className = 'pip-zoom';
for (const [text, label, act] of [
  ['+', 'Zoom in', () => zoomAtTool(STEP)],
  ['−', 'Zoom out', () => zoomAtTool(1 / STEP)],
  ['⟲', 'Reset zoom', () => { Object.assign(views[kind], fresh()); save(); }]
]) {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.title = label;
  const face = document.createElement('span');
  face.textContent = text;
  button.append(face);
  button.addEventListener('click', act);
  bar.append(button);
}
pipFrame.append(bar);

// ---- Gestures ------------------------------------------------------------------
// Capture listeners on the document run before the carving and caliper listeners on the
// frame, so a pinch or a drag can be kept from them.
const pointers = new Map();
let gesture = false;                           // these fingers are zooming or panning
let pending = null;                            // a touch not yet passed on to the chisel

const carving = () => state.carvingMode === 'manual' && !state.measuring;
const local = (e) => {
  const rect = pipFrame.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
};

/** Passes the held-back press on to the frame's own listeners. */
function replay() {
  if (!pending) return;
  const { event } = pending;
  clearTimeout(pending.timer);
  pending = null;
  pipFrame.dispatchEvent(new PointerEvent('pointerdown', event));
}
function drop() {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending = null;
}
function startGesture() {
  gesture = true;
  drop();
  if (state.isManualDragging) {
    state.isManualDragging = false;
    flushManualSweep();
  }
  for (const id of pointers.keys()) {
    try { pipFrame.setPointerCapture(id); } catch { /* already lifted */ }
  }
}

document.addEventListener('pointerdown', (e) => {
  if (!e.isTrusted || !pipFrame.contains(e.target)) return;
  if (bar.contains(e.target)) return e.stopPropagation();
  if (e.target.id === 'btn-pip-cycle' || e.button > 0) return;
  if (e.isPrimary) { pointers.clear(); gesture = false; drop(); }   // forget lost pointers
  const at = local(e);
  pointers.set(e.pointerId, { ...at, x0: at.x, y0: at.y });
  if (pointers.size > 1) {
    startGesture();
    e.stopPropagation();
  } else if (carving() && e.pointerType === 'touch') {
    const { bubbles, cancelable, pointerId, pointerType, isPrimary, clientX, clientY, button, buttons } = e;
    pending = {
      event: { bubbles, cancelable, pointerId, pointerType, isPrimary, clientX, clientY, button, buttons },
      timer: setTimeout(replay, HOLD_MS)
    };
    e.stopPropagation();
  }
}, true);

document.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const at = local(e);
  if (pointers.size > 1) {
    const [a, b] = [...pointers.values()];
    const was = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    Object.assign(p, at);
    const now = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    if (was.d > 10 && now.d > 10) change(now.d / was.d, was.x, was.y, now.x - was.x, now.y - was.y);
    return e.stopPropagation();
  }
  const moved = Math.hypot(at.x - p.x0, at.y - p.y0);
  if (carving() && !gesture) {
    if (moved > SLOP) replay();
    if (pending) e.stopPropagation();
  } else {
    if (!gesture && moved > SLOP) startGesture();
    if (gesture) {
      change(1, 0, 0, at.x - p.x, at.y - p.y);
      e.stopPropagation();
    }
  }
  Object.assign(p, at);
}, true);

function lift(e) {
  if (bar.contains(e.target)) return e.stopPropagation();
  if (!pointers.delete(e.pointerId)) return;
  if (gesture) e.stopPropagation();
  else replay();                               // a quick tap still carves
  if (!pointers.size) gesture = false;
}
document.addEventListener('pointerup', lift, true);
document.addEventListener('pointercancel', lift, true);

pipFrame.addEventListener('wheel', (e) => {
  e.preventDefault();
  const at = local(e);
  const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
  change(Math.exp(-clamp(dy, -200, 200) * 0.002), at.x, at.y);
}, { passive: false });
