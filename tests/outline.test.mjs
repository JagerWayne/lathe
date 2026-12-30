// Profile corners for the caliper snap and the part drawing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { profileCorners, allCorners } from '../js/modules/outline.js';

const MIN = 0.01;                                   // cm, as config/ui.json measure.edgeBendCm
const make = (n, f) => Float32Array.from({ length: n }, (_, i) => f(i));
const N = 101, LAST = N - 1;

test('a plain bar has only its two ends', () => {
  assert.deepEqual(profileCorners(make(N, () => 1), LAST, MIN), [0, LAST]);
});

test('a step gives one corner at the step', () => {
  const r = make(N, (i) => (i < 40 ? 1.5 : 1.0));
  const c = profileCorners(r, LAST, MIN);
  assert.equal(c.length, 3);
  assert.ok(Math.abs(c[1] - 40) <= 1, `corner at ${c[1]}`);
});

test('a straight taper has no corner between its ends', () => {
  const r = make(N, (i) => 1.5 - 0.005 * i);
  assert.deepEqual(profileCorners(r, LAST, MIN), [0, LAST]);
});

test('a taper that starts after a plain run gives a corner where it begins', () => {
  const r = make(N, (i) => (i < 30 ? 1.5 : 1.5 - 0.02 * (i - 30)));
  const c = profileCorners(r, LAST, MIN);
  assert.equal(c.length, 3);
  assert.ok(Math.abs(c[1] - 30) <= 1, `corner at ${c[1]}`);
});

test('a groove gives two corners', () => {
  const r = make(N, (i) => (i >= 40 && i < 60 ? 1.0 : 1.5));
  const c = profileCorners(r, LAST, MIN);
  assert.equal(c.length, 4);
  assert.ok(Math.abs(c[1] - 40) <= 1 && Math.abs(c[2] - 59) <= 1, `corners ${c}`);
});

test('a bore step adds corners to the outer profile corners', () => {
  const outer = make(N, () => 1.5);
  const inner = make(N, (i) => (i < 70 ? 0.5 : 0));
  const c = allCorners(outer, inner, LAST, MIN);
  assert.deepEqual(c.filter((i) => i !== 0 && i !== LAST).length, 1);
  assert.ok(Math.abs(c[1] - 70) <= 1);
});
