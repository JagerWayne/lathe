// Blueprint score: the worst too-much-removed and still-to-cut errors, in mm, next to the old values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBlueprints, score } from '../js/modules/blueprints.js';

// Target: outside radius 1 cm, bore 0 (solid), 10 cm long, tolerance 0.2 mm
const [bp] = createBlueprints({
  toleranceMm: 0.2,
  blueprints: [{ name: 'test', lengthCm: 10, stockDiaCm: 2, material: 'x', outer: [[0, 1], [10, 1]] }]
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const L = 10;

test('a part on the target has no overcut and no leftover', () => {
  const s = score([1, 1, 1], [0, 0, 0], L, bp);
  assert.equal(s.percentWithin, 100);
  assert.equal(s.overcutMm, 0);
  assert.equal(s.leftoverMm, 0);
});

test('outside cut too far counts as overcut, not leftover', () => {
  const s = score([0.9, 1, 1], [0, 0, 0], L, bp);
  near(s.overcutMm, 1);
  near(s.maxErrorMm, 1);
  assert.equal(s.leftoverMm, 0);
});

test('outside still too big counts as leftover, not overcut', () => {
  const s = score([1.05, 1, 1], [0, 0, 0], L, bp);
  near(s.leftoverMm, 0.5);
  near(s.maxErrorMm, 0.5);
  assert.equal(s.overcutMm, 0);
});

test('a bore opened too far counts as overcut', () => {
  const s = score([1, 1, 1], [0.1, 0, 0], L, bp);
  near(s.overcutMm, 1);
  assert.equal(s.leftoverMm, 0);
});

test('the worst of each is kept when both happen on different slices', () => {
  const s = score([0.95, 1.2, 1], [0, 0, 0], L, bp);
  near(s.overcutMm, 0.5);
  near(s.leftoverMm, 2);
  near(s.maxErrorMm, 2);
});
