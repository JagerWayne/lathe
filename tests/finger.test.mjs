import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopRadius, aimGap, aimPoint, aimDepth, keepAbove } from '../js/modules/finger.js';

test('the stop diameter in mm is a radius in cm; blank or invalid means no limit', () => {
  assert.equal(stopRadius(20), 1);
  for (const v of [0, -5, NaN, undefined, '20']) assert.equal(stopRadius(v), 0);
});

test('the gap is for touch only, off when switched off, and smaller in a small view', () => {
  assert.equal(aimGap('touch', true, 60), 60);
  assert.equal(aimGap('mouse', true, 60), 0);
  assert.equal(aimGap('pen', true, 60), 0);
  assert.equal(aimGap('touch', false, 60), 0);
  assert.equal(aimGap('touch', true, 60, 132), 33);
});

test('fine moves a quarter as far from where the stroke began', () => {
  const start = { x: 100, y: 200 };
  assert.deepEqual(aimPoint(start, 140, 240, false, 0), [140, 240]);
  assert.deepEqual(aimPoint(start, 140, 240, true, 50), [110, 160]);
});

test('straight keeps the first depth; the stop diameter holds the tool out', () => {
  assert.equal(aimDepth(0.4, null, 0), 0.4);
  assert.equal(aimDepth(0.4, 1.2, 0), 1.2);
  assert.equal(aimDepth(0.4, null, 20), 1);
  assert.equal(aimDepth(1.5, 0.4, 20), 1);
});

test('sanding stops at the floor and does not move work already under it', () => {
  assert.equal(keepAbove(0.9, 1.2, 1), 1);
  assert.equal(keepAbove(1.1, 1.2, 1), 1.1);
  assert.equal(keepAbove(0.7, 0.8, 1), 0.8);
  assert.equal(keepAbove(0.85, 0.8, 1), 0.85);
  assert.equal(keepAbove(-0.1, 0.2, 0), 0);
});
