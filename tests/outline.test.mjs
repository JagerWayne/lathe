// Profile corners for the caliper snap and the part drawing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { profileCorners, allCorners } from '../js/modules/outline.js';

const MIN = 0.05;                                   // slope change (tan of angle), as config/ui.json measure.edgeSlope
const SPACING = 0.03;                               // cm per slice
const make = (n, f) => Float32Array.from({ length: n }, (_, i) => f(i));
const N = 101, LAST = N - 1;
const corners = (r) => profileCorners(r, LAST, MIN, SPACING);

test('a plain bar has only its two ends', () => {
  assert.deepEqual(corners(make(N, () => 1)), [0, LAST]);
});

test('a step gives one corner at the step', () => {
  const c = corners(make(N, (i) => (i < 40 ? 1.5 : 1.0)));
  assert.equal(c.length, 3);
  assert.ok(Math.abs(c[1] - 40) <= 1, `corner at ${c[1]}`);
});

test('a straight taper of 10 degrees has a corner where it begins and where it ends', () => {
  const slope = Math.tan(10 * Math.PI / 180) * SPACING;   // radius change per slice
  const c = corners(make(N, (i) => (i < 20 ? 1.5 : i < 80 ? 1.5 - slope * (i - 20) : 1.5 - slope * 60)));
  assert.equal(c.length, 4, `corners ${c}`);
  assert.ok(Math.abs(c[1] - 20) <= 1 && Math.abs(c[2] - 80) <= 1, `corners ${c}`);
});

test('a straight taper of 2 degrees is too shallow to count', () => {
  const slope = Math.tan(2 * Math.PI / 180) * SPACING;
  assert.deepEqual(corners(make(N, (i) => 1.5 - slope * i)), [0, LAST]);
});

test('a groove gives two corners', () => {
  const c = corners(make(N, (i) => (i >= 40 && i < 60 ? 1.0 : 1.5)));
  assert.equal(c.length, 4);
  assert.ok(Math.abs(c[1] - 40) <= 1 && Math.abs(c[2] - 59) <= 1, `corners ${c}`);
});

test('a bore step adds a corner to the combined list', () => {
  const outer = make(N, () => 1.5);
  const inner = make(N, (i) => (i < 70 ? 0.5 : 0));
  const c = allCorners(outer, inner, LAST, MIN, SPACING);
  assert.equal(c.length, 3);
  assert.ok(Math.abs(c[1] - 70) <= 1);
});
