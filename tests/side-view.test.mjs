// The side view's transform, zoom, pinch, snap and ortho lock: pure math, no DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitView, geoFor, zoomAt, panBy, pinchView, snapPoint, lockAxis, spreadPoints, gridStep, SNAP_PX } from '../js/modules/side-view.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('the fit view puts the part inside the pad and centres it', () => {
  const v = fitView(360, 640, 100, 40, 26);
  const g = geoFor(v, 100);
  assert.ok(g.x(100) >= 26 - 1e-9 && g.x(0) <= 360 - 26 + 1e-9, 'x range inside the pad');
  assert.ok(g.y(20) >= 26 - 1e-9 && g.y(-20) <= 640 - 26 + 1e-9, 'y range inside the pad');
  near(g.cy, 320);
});

test('toDesign is the inverse of the drawing functions', () => {
  const g = geoFor({ s: 7.3, tx: 41, ty: 300 }, 80);
  for (const [z, r] of [[0, 0], [12.5, 10], [80, 2.75]]) {
    const back = g.toDesign(g.x(z), g.y(r));
    near(back.z, z); near(back.r, r);
  }
});

test('zoom keeps the point under the cursor fixed', () => {
  const base = { s: 5, tx: 100, ty: 300 };
  const c = { x: 140, y: 220 };
  const before = geoFor(base, 60).toDesign(c.x, c.y);
  const v = zoomAt(base, base, c, 2.5);
  const after = geoFor(v, 60).toDesign(c.x, c.y);
  near(before.z, after.z); near(before.r, after.r);
  near(v.s, 12.5);
});

test('zoom is limited against the fit scale', () => {
  const base = { s: 5, tx: 0, ty: 0 };
  near(zoomAt(base, base, { x: 0, y: 0 }, 1000).s, 150);
  near(zoomAt(base, base, { x: 0, y: 0 }, 0.001).s, 2.5);
});

test('pan moves the view by the finger move', () => {
  assert.deepEqual(panBy({ s: 3, tx: 10, ty: 20 }, 5, -4), { s: 3, tx: 15, ty: 16 });
});

test('a pinch keeps the first middle under the first middle and follows the move', () => {
  const base = { s: 5, tx: 50, ty: 300 };
  const m0 = { x: 200, y: 300 };
  const m1 = { x: 230, y: 280 };
  const v = pinchView(base, base, m0, m1, 2);
  const p0 = geoFor(base, 60).toDesign(m0.x, m0.y);
  const moved = geoFor(v, 60).toDesign(m1.x, m1.y);
  near(moved.z, p0.z); near(moved.r, p0.r);
});

test('snap takes a vertex within SNAP_PX on screen, at any zoom', () => {
  const verts = [{ z: 10, r: 10 }];
  for (const s of [2, 8, 30]) {
    const inside = { z: 10 + (SNAP_PX - 1) / s, r: 10 };
    assert.deepEqual(snapPoint(inside, verts, s), { z: 10, r: 10 }, `s=${s}`);
    const outside = { z: 10 + (SNAP_PX + 1) / s, r: 10.15 };
    const r = snapPoint(outside, verts, s);
    assert.notEqual(r.z, 10, `s=${s} should not snap`);
  }
});

test('snap takes each axis to the 0.5 mm grid only within SNAP_PX', () => {
  near(snapPoint({ z: 3.02, r: 3.65 }, [], 30).z, 3);
  near(snapPoint({ z: 3.02, r: 3.65 }, [], 30).r, 3.75);   // 0.1 mm of radius is 3 px at 30 px/mm; the grid is 0.5 of diameter
  near(snapPoint({ z: 3.27, r: 3.65 }, [], 2).z, 3.5);     // at 2 px/mm every grid line is within reach
  near(snapPoint({ z: 3.27, r: 3.65 }, [], 100).z, 3.27); // 23 px from the grid line at 100 px/mm: free
});

test('the ortho lock picks the dominant axis once the finger has moved', () => {
  assert.equal(lockAxis(2, 3), null);
  assert.equal(lockAxis(10, 4), 'z');
  assert.equal(lockAxis(-4, 10), 'r');
  assert.equal(lockAxis(8, 8), 'z');
});

test('handles are drawn apart, and far ones stay put', () => {
  const pts = [{ x: 100, y: 50 }, { x: 103, y: 50 }, { x: 103, y: 50 }, { x: 300, y: 50 }];
  const out = spreadPoints(pts, 40);
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(Math.hypot(out[i].x - out[j].x, out[i].y - out[j].y) >= 39, `${i},${j}`);
  assert.deepEqual(out[3], { x: 300, y: 50 });
  assert.deepEqual(pts[1], { x: 103, y: 50 });
});

test('the drawn grid is 0.5 mm, coarser when its lines would be too close', () => {
  assert.equal(gridStep(20), 0.5);
  assert.equal(gridStep(5), 2);
  assert.equal(gridStep(0.1), 20);
});

test('spread handles stay inside the view', () => {
  const out = spreadPoints([{ x: 12, y: 50 }, { x: 14, y: 50 }, { x: 16, y: 50 }], 40, { x0: 10, x1: 350, y0: 10, y1: 200 });
  for (const p of out) assert.ok(p.x >= 10 && p.x <= 350 && p.y >= 10 && p.y <= 200);
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(Math.hypot(out[i].x - out[j].x, out[i].y - out[j].y) >= 30, `${i},${j}`);
});
