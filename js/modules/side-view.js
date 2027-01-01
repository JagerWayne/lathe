// The part designer's side view: one view transform (mm to screen px) and the pure math for zoom, pan,
// pinch, snapping and the ortho lock. No DOM, so tests/side-view.test.mjs covers it.
// Model: x = total - z (mm, 0 at the right end), y = -r (mm, so the top of the profile is negative).
// Screen: sx = tx + s * x, sy = ty + s * y. s is px per mm.

export const SNAP_PX = 12;              // a corner snaps to a vertex or a grid line this close on screen
export const LOCK_PX = 6;               // a corner drag picks its axis once the finger has moved this far
export const GRID = 0.5;                // mm, of length and of diameter
const ZOOM = [0.5, 30];                 // zoom limits, times the fit scale

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The transform that fits a part of length `total` and diameter `top` in a W x H view, with `pad` px round it. */
export function fitView(W, H, total, top, pad) {
  const s = Math.min((W - 2 * pad) / Math.max(total, 1), (H - 2 * pad) / Math.max(top, 1));
  return { s, tx: (W - total * s) / 2, ty: H / 2 };
}

/** Drawing helpers for a view: x(z), y(r), the centre line cy, and toDesign(sx, sy) -> { z, r } (the inverse). */
export function geoFor(view, total) {
  const { s, tx, ty } = view;
  return {
    s,
    total,
    cy: ty,
    x: (z) => tx + (total - z) * s,
    y: (r) => ty - r * s,
    toDesign: (sx, sy) => ({ z: total - (sx - tx) / s, r: -(sy - ty) / s })
  };
}

/** Zoom by factor f about the screen point c: the model point under c stays under c. base is the fit view. */
export function zoomAt(view, base, c, f) {
  const s = clamp(view.s * f, base.s * ZOOM[0], base.s * ZOOM[1]);
  const k = s / view.s;
  return { s, tx: c.x + (view.tx - c.x) * k, ty: c.y + (view.ty - c.y) * k };
}

export const panBy = (view, dx, dy) => ({ ...view, tx: view.tx + dx, ty: view.ty + dy });

/** A pinch: the start view zoomed by f about the first middle m0, then carried by the middle's move to m1. */
export function pinchView(start, base, m0, m1, f) {
  return panBy(zoomAt(start, base, m0, f), m1.x - m0.x, m1.y - m0.y);
}

/** A corner target in mm ({ z, r }): the nearest vertex within SNAP_PX on screen, else each axis to the grid within SNAP_PX
    (the radial grid is GRID of diameter). */
export function snapPoint(p, vertices, s) {
  let best = null;
  let bestPx = SNAP_PX;
  for (const v of vertices) {
    const px = Math.hypot((p.z - v.z) * s, (p.r - v.r) * s);
    if (px <= bestPx) { best = v; bestPx = px; }
  }
  if (best) return { z: best.z, r: best.r };
  const grid = (v) => Math.round(v / GRID) * GRID;
  const z = Math.abs(p.z - grid(p.z)) * s <= SNAP_PX ? grid(p.z) : p.z;
  const onGrid = grid(2 * p.r) / 2;
  const r = Math.abs(p.r - onGrid) * s <= SNAP_PX ? onGrid : p.r;
  return { z, r };
}

/** The axis a corner drag is locked to: the dominant one of the finger's move, once it passed LOCK_PX; null before. */
export function lockAxis(dx, dy) {
  if (Math.hypot(dx, dy) < LOCK_PX) return null;
  return Math.abs(dx) >= Math.abs(dy) ? 'z' : 'r';
}
